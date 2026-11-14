import { transactionSchema, transactionVerifySchema } from '@estatepro/shared';
import { z } from 'zod';
import { formatINR, toPaise } from '@/lib/money';
import { ApiError, audit, mutate, nextCode, notify, now, read, uid } from '../db';
import { bookingReceipts, evaluateChain, generateCommissions, reverseForRefund, syncPlotStatus } from '../engine';
import { ctx, requirePerm } from '../session';
import type { Transaction } from '../types';
import { inRange, lookups, matches, notFound, paginate, validate } from './common';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().optional(),
  status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
  type: z.string().optional(),
  projectId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

function scoped(txs: Transaction[], c: ReturnType<typeof ctx>, bookingBroker: (bookingId: string) => string | undefined) {
  if (c.isAdmin) return txs;
  if (c.customer) return txs.filter((t) => t.customerId === c.customer!.id);
  if (c.broker) return txs.filter((t) => bookingBroker(t.bookingId) === c.broker!.id);
  return [];
}

export function listTransactions(query: unknown = {}) {
  const c = ctx();
  if (!c.customer) requirePerm(c, 'transactions:read');
  const q = validate(listQuery, query);
  const d = read();
  const L = lookups(d);
  const rows = scoped(d.transactions, c, (id) => L.booking.get(id)?.brokerId)
    .filter((t) => (!q.status || t.verificationStatus === q.status) && (!q.type || t.type === q.type) && (!q.projectId || t.projectId === q.projectId))
    .filter((t) => inRange(t.transactionDate, q.from, q.to))
    .map((t) => ({
      ...t,
      customerName: L.customer.get(t.customerId)?.fullName ?? '—',
      plotNumber: L.plot.get(t.plotId)?.plotNumber ?? '—',
      projectName: L.project.get(t.projectId)?.name ?? '—',
      bookingCode: L.booking.get(t.bookingId)?.code,
    }))
    .filter((t) => matches(q.search, t.code, t.customerName, t.plotNumber, t.paymentReference, t.receiptNo))
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate) || b.recordedAt.localeCompare(a.recordedAt));
  const sum = (f: (t: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((s, t) => s + (t.type === 'REFUND' ? -t.amountPaise : t.amountPaise), 0);
  return {
    ...paginate(rows, q.page, q.pageSize),
    totals: {
      verified: sum((t) => t.verificationStatus === 'VERIFIED'),
      pending: sum((t) => t.verificationStatus === 'PENDING'),
      pendingCount: rows.filter((t) => t.verificationStatus === 'PENDING').length,
      refunds: rows.filter((t) => t.type === 'REFUND' && t.verificationStatus === 'VERIFIED').reduce((s, t) => s + t.amountPaise, 0),
    },
  };
}

export function getTransaction(id: string) {
  const c = ctx();
  const d = read();
  const L = lookups(d);
  const t = d.transactions.find((x) => x.id === id) ?? notFound('Transaction');
  const booking = L.booking.get(t.bookingId)!;
  const allowed = c.isAdmin || (c.customer && c.customer.id === t.customerId) || (c.broker && booking.brokerId === c.broker.id);
  if (!allowed) throw new ApiError(403, 'You are not authorised to view this transaction.');
  return {
    transaction: t,
    booking,
    customer: L.customer.get(t.customerId)!,
    plot: L.plot.get(t.plotId)!,
    project: L.project.get(t.projectId)!,
    broker: L.broker.get(booking.brokerId)!,
    receipts: bookingReceipts(d, booking.id),
    paymentHistory: d.transactions.filter((x) => x.bookingId === booking.id).sort((a, b) => a.transactionDate.localeCompare(b.transactionDate)),
    commissions: c.customer
      ? []
      : d.commissions
          .filter((x) => x.transactionId === id && (c.isAdmin || x.beneficiaryBrokerId === c.broker?.id))
          .map((x) => ({ ...x, beneficiaryName: L.broker.get(x.beneficiaryBrokerId)?.fullName })),
    audit: c.isAdmin ? d.auditLogs.filter((a) => a.entityId === id) : [],
    documents: d.documents.filter((x) => x.entityType === 'TRANSACTION' && x.entityId === id),
    settings: d.settings,
  };
}

/** Payments are recorded manually and stay PENDING until an admin verifies them. */
export function recordTransaction(input: unknown) {
  const c = ctx();
  requirePerm(c, 'transactions:write');
  const v = validate(transactionSchema, input);
  return mutate((d) => {
    const booking = d.bookings.find((b) => b.id === v.bookingId) ?? notFound('Booking');
    const amount = toPaise(v.amount);
    const r = bookingReceipts(d, booking.id);
    if (d.transactions.some((t) => t.paymentReference.toLowerCase() === v.paymentReference.toLowerCase() && t.verificationStatus !== 'REJECTED'))
      throw new ApiError(409, 'A transaction with this payment reference already exists.', { paymentReference: 'Duplicate payment reference' });
    if (v.type === 'REFUND') {
      const pendingRefunds = d.transactions
        .filter((t) => t.bookingId === booking.id && t.type === 'REFUND' && t.verificationStatus === 'PENDING')
        .reduce((s, t) => s + t.amountPaise, 0);
      if (amount > r.net - pendingRefunds)
        throw new ApiError(422, `Refund cannot exceed the verified amount received (${formatINR(r.net - pendingRefunds)}).`, { amount: 'Exceeds refundable amount' });
    } else {
      if (booking.status !== 'PENDING' && booking.status !== 'APPROVED')
        throw new ApiError(409, `Payments cannot be recorded against a ${booking.status.toLowerCase()} booking.`);
      const remaining = booking.plotPricePaise - r.net - r.pendingVerification;
      if (amount > remaining)
        throw new ApiError(422, `Amount exceeds the balance due (${formatINR(Math.max(remaining, 0))}, incl. payments awaiting verification).`, { amount: 'Exceeds balance due' });
      if (v.type === 'FULL_PAYMENT' && amount !== remaining)
        throw new ApiError(422, `A full payment must settle the remaining balance of ${formatINR(remaining)}.`, { amount: `Must equal ${formatINR(remaining)}` });
    }
    const t: Transaction = {
      id: uid(),
      code: nextCode(d, 'TXN', 6),
      bookingId: booking.id,
      customerId: booking.customerId,
      plotId: booking.plotId,
      projectId: booking.projectId,
      type: v.type,
      amountPaise: amount,
      paymentMethod: v.paymentMethod,
      paymentReference: v.paymentReference,
      transactionDate: v.transactionDate.toISOString(),
      verificationStatus: 'PENDING',
      remarks: v.remarks,
      recordedBy: c.actor.name,
      recordedAt: now(),
    };
    d.transactions.push(t);
    audit(d, c.actor, 'TRANSACTION_RECORDED', 'Transaction', t.id, `Recorded ${t.type.toLowerCase().replace(/_/g, ' ')} ${formatINR(amount, { exact: true })} (${t.code}) for ${booking.code}.`, true);
    return t;
  });
}

export function verifyTransaction(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'transactions:verify');
  const v = validate(transactionVerifySchema, input);
  return mutate((d) => {
    const t = d.transactions.find((x) => x.id === id) ?? notFound('Transaction');
    if (t.verificationStatus !== 'PENDING') throw new ApiError(409, `Transaction is already ${t.verificationStatus.toLowerCase()}.`);
    const booking = d.bookings.find((b) => b.id === t.bookingId)!;
    t.verificationStatus = v.decision;
    t.verifiedBy = c.actor.name;
    t.verifiedAt = now();
    if (v.remarks) t.remarks = [t.remarks, `Verification: ${v.remarks}`].filter(Boolean).join(' · ');
    let commissionsCreated = 0;
    if (v.decision === 'VERIFIED') {
      t.receiptNo = nextCode(d, d.settings.receiptPrefix, 6);
      if (t.type === 'REFUND') reverseForRefund(d, t, c.actor);
      else commissionsCreated = generateCommissions(d, t, c.actor).length;
      syncPlotStatus(d, booking);
      evaluateChain(d, booking.brokerId, c.actor);
      const cu = d.users.find((u) => u.customerId === t.customerId);
      if (cu) notify(d, cu.id, 'Payment verified', `${formatINR(t.amountPaise, { exact: true })} (${t.code}) verified. Receipt ${t.receiptNo} is available.`, `/transactions/${t.id}`);
    } else {
      t.commissionState = 'NONE';
      t.commissionNote = 'Payment rejected – no commission.';
    }
    audit(d, c.actor, v.decision === 'VERIFIED' ? 'TRANSACTION_VERIFIED' : 'TRANSACTION_REJECTED', 'Transaction', t.id, `${t.code} ${v.decision.toLowerCase()} (${formatINR(t.amountPaise, { exact: true })}).`, true);
    return { transaction: t, commissionsCreated };
  });
}

/** Bookings that can receive a payment (picker in the record-payment form). */
export function payableBookings() {
  const c = ctx();
  requirePerm(c, 'transactions:write');
  const d = read();
  const L = lookups(d);
  return d.bookings
    .filter((b) => b.status !== 'REJECTED')
    .map((b) => {
      const r = bookingReceipts(d, b.id);
      return {
        id: b.id,
        status: b.status,
        label: `${b.code} · ${L.customer.get(b.customerId)?.fullName} · Plot ${L.plot.get(b.plotId)?.plotNumber}`,
        plotPricePaise: b.plotPricePaise,
        ...r,
      };
    })
    .filter((b) => b.status !== 'CANCELLED' || b.net > 0);
}
