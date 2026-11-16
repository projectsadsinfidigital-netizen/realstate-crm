/**
 * Customer account statement (all bookings of one customer).
 *
 * Uses the same money rules as everywhere else (finance/ledger.ts): only verified payments count,
 * refunds are subtracted, installments are paid oldest-first from the net amount received.
 * Pending payments are shown but never reduce the balance; failed / reversed attempts are left out.
 */
import type { CustomerStatementDto } from '@rems/shared-types';
import type { Tx } from '../../shared/db.js';
import { day } from '../../shared/counters.js';
import { notFound } from '../../shared/errors.js';
import { allocate, ledgersFor, summaryDto, ZERO, dec } from '../finance/ledger.js';
import { toTransactionDto, transactionInclude } from '../bookings/mappers.js';

const SHOWN_STATUSES = ['SUCCESS', 'REFUNDED', 'PENDING'] as const;

export async function customerStatement(tx: Tx, companyId: string, customerId: string): Promise<CustomerStatementDto> {
  const [company, customer] = await Promise.all([
    tx.company.findUniqueOrThrow({ where: { id: companyId } }),
    tx.customer.findFirst({ where: { id: customerId, companyId } }),
  ]);
  if (!customer) throw notFound('Customer');

  const bookings = await tx.booking.findMany({
    where: { companyId, customerId },
    orderBy: { bookingDate: 'asc' },
    include: { property: { select: { propertyCode: true, project: { select: { projectName: true } } } } },
  });
  const ids = bookings.map((b) => b.id);
  const [ledgers, installments, transactions] = await Promise.all([
    ledgersFor(tx, companyId, ids),
    tx.installment.findMany({ where: { companyId, bookingId: { in: ids }, cancelledAt: null } }),
    tx.transaction.findMany({
      where: { companyId, bookingId: { in: ids }, status: { in: [...SHOWN_STATUSES] } },
      include: transactionInclude,
      orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);

  let payable = ZERO;
  let netCollected = ZERO;
  let refunded = ZERO;
  let pending = ZERO;
  let outstanding = ZERO;
  let overdue = ZERO;

  const rows = bookings.map((b) => {
    const l = ledgers.get(b.id)!;
    const cancelled = b.status === 'CANCELLED';
    const schedule = cancelled ? [] : allocate(installments.filter((i) => i.bookingId === b.id), l.netCollected);
    if (!cancelled) payable = payable.add(l.payable);
    netCollected = netCollected.add(l.netCollected);
    refunded = refunded.add(l.refunded);
    pending = pending.add(l.pending);
    outstanding = outstanding.add(l.outstanding);
    for (const i of schedule) if (i.status === 'OVERDUE') overdue = overdue.add(dec(i.outstanding));
    return {
      id: b.id,
      bookingNumber: b.bookingNumber,
      bookingDate: day(b.bookingDate)!,
      status: b.status,
      paymentStatus: b.paymentStatus,
      projectName: b.property.project.projectName,
      propertyCode: b.property.propertyCode,
      summary: summaryDto(l),
      installments: schedule,
    };
  });

  return {
    company: {
      name: company.name,
      legalName: company.legalName,
      address: [company.address, company.city, company.state, company.pincode].filter(Boolean).join(', ') || null,
      gstin: company.gstin,
      phone: company.phone,
    },
    customer: {
      id: customer.id,
      customerCode: customer.customerCode,
      fullName: customer.fullName,
      mobile: customer.mobile,
      email: customer.email,
      address: [customer.address, customer.city, customer.state, customer.pincode].filter(Boolean).join(', ') || null,
    },
    generatedAt: new Date().toISOString(),
    totals: {
      bookings: bookings.length,
      payable: payable.toFixed(2),
      netCollected: netCollected.toFixed(2),
      refunded: refunded.toFixed(2),
      pendingVerification: pending.toFixed(2),
      outstanding: outstanding.toFixed(2),
      overdue: overdue.toFixed(2),
    },
    bookings: rows,
    transactions: transactions.map(toTransactionDto),
  };
}

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection and quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const line = (...v: unknown[]) => v.map(cell).join(',');
const words = (s: string) => (s === 'UPI' ? s : s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' '));

/** Spreadsheet version: summary, installment schedule and payments, as three blocks. */
export function statementCsv(s: CustomerStatementDto): string {
  const out: string[] = [
    line('Customer statement', s.company.legalName || s.company.name),
    line('Customer', `${s.customer.fullName} (${s.customer.customerCode})`),
    line('Mobile', s.customer.mobile),
    line('Generated', s.generatedAt.slice(0, 10)),
    '',
    line('Total payable', 'Received (verified)', 'Refunded', 'Pending verification', 'Outstanding', 'Overdue'),
    line(s.totals.payable, s.totals.netCollected, s.totals.refunded, s.totals.pendingVerification, s.totals.outstanding, s.totals.overdue),
    '',
    line('Booking', 'Booking date', 'Project', 'Property', 'Status', 'Payable', 'Received', 'Outstanding'),
    ...s.bookings.map((b) =>
      line(b.bookingNumber, b.bookingDate, b.projectName, b.propertyCode, words(b.status), b.summary.payable, b.summary.netCollected, b.summary.outstanding),
    ),
    '',
    line('Installment schedule'),
    line('Booking', '#', 'Due date', 'Description', 'Due amount', 'Paid', 'Balance', 'Status'),
    ...s.bookings.flatMap((b) =>
      b.installments.map((i) => line(b.bookingNumber, i.installmentNumber, i.dueDate, i.description, i.dueAmount, i.amountPaid, i.outstanding, words(i.status))),
    ),
    '',
    line('Payments and refunds'),
    line('Date', 'Transaction', 'Booking', 'Type', 'For', 'Method', 'Reference', 'Receipt', 'Status', 'Amount'),
    ...s.transactions.map((t) =>
      line(
        t.paymentDate,
        t.transactionNumber,
        t.bookingNumber,
        words(t.type),
        words(t.category),
        words(t.paymentMethod),
        t.transactionReference,
        t.receiptNumber,
        words(t.status),
        t.type === 'REFUND' ? `-${t.amount}` : t.amount,
      ),
    ),
  ];
  return out.join('\r\n');
}

export const statementFileName = (s: CustomerStatementDto, ext: 'csv' | 'pdf') =>
  `Statement_${s.customer.customerCode}_${s.generatedAt.slice(0, 10)}.${ext}`;
