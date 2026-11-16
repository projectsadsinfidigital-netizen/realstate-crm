/**
 * Payments, verification, reversals, refunds and receipts.
 *
 *  record   → PENDING (staff enters it; the client never sets the status)
 *  verify   → SUCCESS (receipt issued, commission + promotions evaluated) or FAILED
 *  reverse  → a SUCCESS payment that bounced → REVERSED (commission from it reversed)
 *  refund   → Refund (PENDING) → paid out as a REFUND transaction (SUCCESS); commission clawed back
 *
 * Rules: amount > 0; a payment may not exceed what is still outstanding (minus payments already
 * awaiting verification); duplicate references are rejected (DB unique index). Amounts are immutable.
 */
import type { Request } from 'express';
import type { z } from 'zod';
import type {
  Paginated,
  ReceiptDto,
  RecordPaymentInput,
  RefundDto,
  TransactionDto,
  payRefundSchema,
  transactionListQuerySchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { iso, nextCounter, pad, toDate } from '../../shared/counters.js';
import { notifyUsers } from '../../shared/notify.js';
import { brokerScope } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { processBooking, reverseForPayment, reverseForRefund } from '../commissions/engine.js';
import { evaluateChain } from '../promotions/promotion-engine.js';
import { ledgerFor, lockBooking, syncPaymentStatus } from '../finance/ledger.js';
import { toTransactionDto, transactionInclude } from '../bookings/mappers.js';

async function guardDuplicate<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict('A payment with this reference has already been recorded.', 'DUPLICATE_REFERENCE');
    }
    throw err;
  }
}

async function partiesOf(tx: Tx, bookingId: string) {
  const b = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
    select: { bookingNumber: true, brokerId: true, broker: { select: { userId: true } }, customer: { select: { userId: true, fullName: true } } },
  });
  return { bookingNumber: b.bookingNumber, brokerId: b.brokerId, brokerUser: b.broker?.userId ?? null, customerUser: b.customer.userId, customerName: b.customer.fullName };
}

export async function getTransaction(req: Request, companyId: string, id: string): Promise<TransactionDto> {
  return db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const t = await tx.transaction.findFirst({
      where: { id, companyId, ...(scope ? { booking: { brokerId: scope } } : {}) },
      include: transactionInclude,
    });
    if (!t) throw notFound('Transaction');
    return toTransactionDto(t);
  });
}

export async function listTransactions(req: Request, companyId: string, q: z.infer<typeof transactionListQuerySchema>): Promise<Paginated<TransactionDto>> {
  return db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const where: Prisma.TransactionWhereInput = {
      companyId,
      ...(scope ? { booking: { brokerId: scope } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.bookingId ? { bookingId: q.bookingId } : {}),
      ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
      ...(q.from || q.to ? { paymentDate: { ...(q.from ? { gte: toDate(q.from)! } : {}), ...(q.to ? { lte: toDate(q.to)! } : {}) } } : {}),
      ...(q.search
        ? {
            OR: [
              { transactionNumber: { contains: q.search, mode: 'insensitive' } },
              { transactionReference: { contains: q.search, mode: 'insensitive' } },
              { booking: { bookingNumber: { contains: q.search, mode: 'insensitive' } } },
              { booking: { customer: { fullName: { contains: q.search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      tx.transaction.findMany({ where, include: transactionInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.transaction.count({ where }),
    ]);
    return { data: rows.map(toTransactionDto), page: q.page, pageSize: q.pageSize, total };
  });
}

export async function recordPayment(req: Request, companyId: string, input: RecordPaymentInput) {
  const id = await guardDuplicate(() =>
    db.tenant(companyId, async (tx) => {
      if (!(await lockBooking(tx, companyId, input.bookingId))) throw notFound('Booking');
      const b = await tx.booking.findUniqueOrThrow({ where: { id: input.bookingId } });
      if (b.status === 'CANCELLED') throw new AppError(409, 'INVALID_STATUS', 'Payments cannot be recorded on a cancelled booking.');
      const ledger = await ledgerFor(tx, companyId, b.id);
      const room = ledger.outstanding.sub(ledger.pending);
      const amount = new Prisma.Decimal(input.amount);
      if (amount.gt(room)) {
        throw new AppError(
          422,
          'OVERPAYMENT',
          `The amount exceeds what is still due (₹${Prisma.Decimal.max(0, room).toFixed(2)}, after ₹${ledger.pending.toFixed(2)} awaiting verification).`,
        );
      }
      const n = await nextCounter(tx, companyId, 'transaction');
      const t = await tx.transaction.create({
        data: {
          companyId,
          transactionNumber: `TXN-${pad(n, 6)}`,
          bookingId: b.id,
          customerId: b.customerId,
          type: 'PAYMENT',
          category: input.category,
          amount,
          paymentMethod: input.paymentMethod,
          transactionReference: input.transactionReference,
          paymentDate: toDate(input.paymentDate)!,
          notes: input.notes,
          createdById: req.actor!.userId,
        },
      });
      await writeAudit(tx, req, {
        companyId,
        action: 'PAYMENT_RECORDED',
        entityType: 'Transaction',
        entityId: t.id,
        metadata: { bookingId: b.id, amount: input.amount, method: input.paymentMethod, reference: input.transactionReference },
      });
      return t.id;
    }),
  );
  return getTransaction(req, companyId, id);
}

/** SUCCESS or FAILED. Only SUCCESS ever counts as money received. */
export async function verifyPayment(req: Request, companyId: string, id: string, outcome: 'SUCCESS' | 'FAILED', reason: string | null) {
  await db.tenant(companyId, async (tx) => {
    const t0 = await tx.transaction.findFirst({ where: { id, companyId } });
    if (!t0) throw notFound('Transaction');
    await lockBooking(tx, companyId, t0.bookingId);
    const t = await tx.transaction.findUniqueOrThrow({ where: { id } });
    if (t.type !== 'PAYMENT' || t.status !== 'PENDING') throw new AppError(409, 'INVALID_STATUS', `This ${t.type.toLowerCase()} is already ${t.status.toLowerCase()}.`);
    const now = new Date();

    if (outcome === 'FAILED') {
      await tx.transaction.update({ where: { id }, data: { status: 'FAILED', statusReason: reason ?? 'Payment failed', verifiedById: req.actor!.userId, verifiedAt: now } });
      await writeAudit(tx, req, { companyId, action: 'PAYMENT_FAILED', entityType: 'Transaction', entityId: id, metadata: { reason } });
      return;
    }

    await tx.transaction.update({ where: { id }, data: { status: 'SUCCESS', verifiedById: req.actor!.userId, verifiedAt: now } });
    const n = await nextCounter(tx, companyId, 'receipt');
    const receipt = await tx.receipt.create({
      data: { companyId, transactionId: id, receiptNumber: `RCT-${pad(n, 6)}`, issuedById: req.actor!.userId },
    });
    await syncPaymentStatus(tx, companyId, t.bookingId);
    await writeAudit(tx, req, {
      companyId,
      action: 'PAYMENT_VERIFIED',
      entityType: 'Transaction',
      entityId: id,
      metadata: { amount: t.amount.toFixed(2), receiptNumber: receipt.receiptNumber },
    });
    await processBooking(tx, companyId, t.bookingId);
    const p = await partiesOf(tx, t.bookingId);
    if (p.brokerId) await evaluateChain(tx, companyId, p.brokerId);
    await notifyUsers(tx, companyId, [p.customerUser, p.brokerUser], {
      type: 'PAYMENT_RECEIVED',
      title: 'Payment received',
      message: `₹${t.amount.toFixed(2)} received for ${p.bookingNumber}. Receipt ${receipt.receiptNumber}.`,
      link: `/bookings/${t.bookingId}`,
    });
  });
  return getTransaction(req, companyId, id);
}

/** A verified payment that later bounced / was charged back. */
export async function reversePayment(req: Request, companyId: string, id: string, reason: string) {
  await db.tenant(companyId, async (tx) => {
    const t0 = await tx.transaction.findFirst({ where: { id, companyId } });
    if (!t0) throw notFound('Transaction');
    await lockBooking(tx, companyId, t0.bookingId);
    const t = await tx.transaction.findUniqueOrThrow({ where: { id } });
    if (t.type !== 'PAYMENT' || t.status !== 'SUCCESS') throw new AppError(409, 'INVALID_STATUS', 'Only a successful payment can be reversed.');
    const refunded = await tx.refund.count({ where: { companyId, transactionId: id, status: { not: 'CANCELLED' } } });
    if (refunded) throw new AppError(409, 'HAS_REFUNDS', 'This payment has refunds recorded against it.');
    await tx.transaction.update({ where: { id }, data: { status: 'REVERSED', statusReason: reason, verifiedById: req.actor!.userId, verifiedAt: new Date() } });
    await syncPaymentStatus(tx, companyId, t.bookingId);
    await reverseForPayment(tx, companyId, id, `Payment ${t.transactionNumber} reversed: ${reason}`, req.actor!.userId);
    await writeAudit(tx, req, { companyId, action: 'PAYMENT_REVERSED', entityType: 'Transaction', entityId: id, metadata: { reason, amount: t.amount.toFixed(2) } });
  });
  return getTransaction(req, companyId, id);
}

// ------------------------------------------------------------------ refunds

const toRefundDto = (r: Prisma.RefundGetPayload<object>): RefundDto => ({
  id: r.id,
  refundNumber: r.refundNumber,
  bookingId: r.bookingId,
  amount: r.amount.toFixed(2),
  reason: r.reason,
  status: r.status,
  paidAt: iso(r.paidAt),
  createdAt: r.createdAt.toISOString(),
});

/** POST /transactions/:id/refund – records a refund liability for (part of) one payment. */
export async function createPaymentRefund(req: Request, companyId: string, transactionId: string, amount: string, reason: string) {
  return db.tenant(companyId, async (tx) => {
    const t0 = await tx.transaction.findFirst({ where: { id: transactionId, companyId } });
    if (!t0) throw notFound('Transaction');
    await lockBooking(tx, companyId, t0.bookingId);
    const t = await tx.transaction.findUniqueOrThrow({ where: { id: transactionId } });
    if (t.type !== 'PAYMENT' || t.status !== 'SUCCESS') throw new AppError(409, 'INVALID_STATUS', 'Only a successful payment can be refunded.');
    const already = await tx.refund.aggregate({ where: { companyId, transactionId, status: { not: 'CANCELLED' } }, _sum: { amount: true } });
    const left = t.amount.sub(already._sum.amount ?? 0);
    if (new Prisma.Decimal(amount).gt(left)) throw badRequest(`At most ₹${left.toFixed(2)} of this payment can still be refunded.`);
    const n = await nextCounter(tx, companyId, 'refund');
    const r = await tx.refund.create({
      data: {
        companyId,
        refundNumber: `REF-${pad(n, 5)}`,
        bookingId: t.bookingId,
        transactionId,
        amount: new Prisma.Decimal(amount),
        reason,
        createdById: req.actor!.userId,
      },
    });
    await writeAudit(tx, req, { companyId, action: 'REFUND_CREATED', entityType: 'Refund', entityId: r.id, metadata: { transactionId, amount, reason } });
    return toRefundDto(r);
  });
}

export async function listRefunds(companyId: string, status?: string) {
  return db.tenant(companyId, async (tx) => {
    const rows = await tx.refund.findMany({
      where: { companyId, ...(status ? { status: status as 'PENDING' | 'PAID' | 'CANCELLED' } : {}) },
      include: { booking: { select: { bookingNumber: true, customer: { select: { fullName: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => ({ ...toRefundDto(r), bookingNumber: r.booking.bookingNumber, customerName: r.booking.customer.fullName }));
  });
}

/** Pays out a refund: creates the REFUND transaction, claws back commission, notifies the customer. */
export async function payRefund(req: Request, companyId: string, refundId: string, input: z.infer<typeof payRefundSchema>) {
  return guardDuplicate(() =>
    db.tenant(companyId, async (tx) => {
      const r0 = await tx.refund.findFirst({ where: { id: refundId, companyId } });
      if (!r0) throw notFound('Refund');
      await lockBooking(tx, companyId, r0.bookingId);
      const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
      if (r.status !== 'PENDING') throw new AppError(409, 'INVALID_STATUS', `This refund is already ${r.status.toLowerCase()}.`);
      const ledger = await ledgerFor(tx, companyId, r.bookingId);
      if (r.amount.gt(ledger.netCollected)) throw badRequest('The refund exceeds the money currently held for this booking.');
      const booking = await tx.booking.findUniqueOrThrow({ where: { id: r.bookingId } });
      const now = new Date();
      const n = await nextCounter(tx, companyId, 'transaction');
      const refundTx = await tx.transaction.create({
        data: {
          companyId,
          transactionNumber: `TXN-${pad(n, 6)}`,
          bookingId: r.bookingId,
          customerId: booking.customerId,
          type: 'REFUND',
          category: 'REFUND',
          amount: r.amount,
          paymentMethod: input.paymentMethod,
          transactionReference: input.transactionReference,
          paymentDate: toDate(input.paymentDate)!,
          status: 'SUCCESS',
          notes: r.reason,
          refundId: r.id,
          createdById: req.actor!.userId,
          verifiedById: req.actor!.userId,
          verifiedAt: now,
        },
      });
      await tx.refund.update({ where: { id: r.id }, data: { status: 'PAID', paidAt: now, paidById: req.actor!.userId } });
      if (r.transactionId) {
        const original = await tx.transaction.findUniqueOrThrow({ where: { id: r.transactionId } });
        const refundedSoFar = await tx.refund.aggregate({ where: { companyId, transactionId: r.transactionId, status: 'PAID' }, _sum: { amount: true } });
        if (new Prisma.Decimal(refundedSoFar._sum.amount ?? 0).gte(original.amount)) {
          await tx.transaction.update({ where: { id: original.id }, data: { status: 'REFUNDED', statusReason: `Refunded via ${r.refundNumber}` } });
        }
      }
      await syncPaymentStatus(tx, companyId, r.bookingId);
      await reverseForRefund(tx, companyId, r.bookingId, refundTx.id, r.amount);
      await writeAudit(tx, req, {
        companyId,
        action: 'REFUND_PAID',
        entityType: 'Refund',
        entityId: r.id,
        metadata: { amount: r.amount.toFixed(2), transactionNumber: refundTx.transactionNumber, method: input.paymentMethod },
      });
      const p = await partiesOf(tx, r.bookingId);
      await notifyUsers(tx, companyId, [p.customerUser], {
        type: 'REFUND_PROCESSED',
        title: 'Refund processed',
        message: `₹${r.amount.toFixed(2)} has been refunded for ${p.bookingNumber}.`,
        link: '/portal',
      });
      return toRefundDto(await tx.refund.findUniqueOrThrow({ where: { id: r.id } }));
    }),
  );
}

// ------------------------------------------------------------------ receipts

export async function receiptFor(req: Request, companyId: string, transactionId: string, restrictCustomerId?: string): Promise<ReceiptDto> {
  return db.tenant(companyId, async (tx) => {
    const scope = restrictCustomerId ? null : await brokerScope(tx, req);
    const t = await tx.transaction.findFirst({
      where: {
        id: transactionId,
        companyId,
        ...(scope ? { booking: { brokerId: scope } } : {}),
        ...(restrictCustomerId ? { customerId: restrictCustomerId } : {}),
      },
      include: {
        ...transactionInclude,
        booking: {
          select: {
            bookingNumber: true,
            agreedPrice: true,
            property: { select: { propertyCode: true, project: { select: { projectName: true } } } },
            customer: { select: { fullName: true, customerCode: true, mobile: true, address: true, city: true, state: true, pincode: true } },
          },
        },
      },
    });
    if (!t || !t.receipt) throw notFound('Receipt');
    const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
    const ledger = await ledgerFor(tx, companyId, t.bookingId);
    const c = t.booking.customer;
    return {
      receiptNumber: t.receipt.receiptNumber,
      issuedAt: (t.verifiedAt ?? t.createdAt).toISOString(),
      transaction: toTransactionDto({ ...t, booking: { bookingNumber: t.booking.bookingNumber, customer: { fullName: c.fullName } } }),
      booking: { bookingNumber: t.booking.bookingNumber, agreedPrice: t.booking.agreedPrice.toFixed(2), outstandingAfter: ledger.outstanding.toFixed(2) },
      property: { propertyCode: t.booking.property.propertyCode, projectName: t.booking.property.project.projectName },
      customer: {
        fullName: c.fullName,
        customerCode: c.customerCode,
        mobile: c.mobile,
        address: [c.address, c.city, c.state, c.pincode].filter(Boolean).join(', ') || null,
      },
      company: {
        name: company.name,
        legalName: company.legalName,
        address: [company.address, company.city, company.state, company.pincode].filter(Boolean).join(', ') || null,
        gstin: company.gstin,
        phone: company.phone,
      },
    };
  });
}
