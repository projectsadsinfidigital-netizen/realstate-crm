/**
 * Booking money maths – one place, used by every module.
 *
 *   payable      = agreed price + approved adjustments
 *   collected    = successful payments (SUCCESS, or later fully REFUNDED – the refund is counted separately)
 *   refunded     = successful refund transactions
 *   netCollected = collected − refunded
 *   outstanding  = max(0, payable − netCollected)   (0 for cancelled bookings)
 *
 * PENDING, FAILED and REVERSED payments are never counted as money received.
 * Installment "amount paid" is derived by allocating netCollected to installments in due-date order.
 */
import type { BookingSummary, InstallmentDto } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';
import { day } from '../../shared/counters.js';

const D = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const ZERO = D(0);

export interface Ledger {
  agreedPrice: Prisma.Decimal;
  approvedAdjustments: Prisma.Decimal;
  payable: Prisma.Decimal;
  collected: Prisma.Decimal;
  refunded: Prisma.Decimal;
  netCollected: Prisma.Decimal;
  pending: Prisma.Decimal;
  outstanding: Prisma.Decimal;
}

const COUNTED = ['SUCCESS', 'REFUNDED'] as const;

/** Ledgers for many bookings in 2 queries. */
export async function ledgersFor(tx: Tx, companyId: string, bookingIds: string[]): Promise<Map<string, Ledger>> {
  const result = new Map<string, Ledger>();
  if (!bookingIds.length) return result;
  const [bookings, txGroups, adjGroups] = await Promise.all([
    tx.booking.findMany({ where: { companyId, id: { in: bookingIds } }, select: { id: true, agreedPrice: true, status: true } }),
    tx.transaction.groupBy({
      by: ['bookingId', 'type', 'status'],
      where: { companyId, bookingId: { in: bookingIds } },
      _sum: { amount: true },
    }),
    tx.bookingAdjustment.groupBy({
      by: ['bookingId'],
      where: { companyId, bookingId: { in: bookingIds }, status: 'APPROVED' },
      _sum: { amount: true },
    }),
  ]);
  for (const b of bookings) {
    const rows = txGroups.filter((g) => g.bookingId === b.id);
    const sum = (pred: (g: (typeof rows)[number]) => boolean) =>
      rows.filter(pred).reduce((acc, g) => acc.add(g._sum.amount ?? 0), ZERO);
    const collected = sum((g) => g.type === 'PAYMENT' && (COUNTED as readonly string[]).includes(g.status));
    const refunded = sum((g) => g.type === 'REFUND' && g.status === 'SUCCESS');
    const pending = sum((g) => g.type === 'PAYMENT' && g.status === 'PENDING');
    const adj = adjGroups.find((a) => a.bookingId === b.id)?._sum.amount ?? ZERO;
    const payable = b.agreedPrice.add(adj);
    const netCollected = collected.sub(refunded);
    const outstanding = b.status === 'CANCELLED' ? ZERO : Prisma.Decimal.max(ZERO, payable.sub(netCollected));
    result.set(b.id, {
      agreedPrice: b.agreedPrice,
      approvedAdjustments: D(adj),
      payable,
      collected,
      refunded,
      netCollected,
      pending,
      outstanding,
    });
  }
  return result;
}

export async function ledgerFor(tx: Tx, companyId: string, bookingId: string): Promise<Ledger> {
  return (await ledgersFor(tx, companyId, [bookingId])).get(bookingId)!;
}

export function summaryDto(l: Ledger): BookingSummary {
  return {
    agreedPrice: l.agreedPrice.toFixed(2),
    approvedAdjustments: l.approvedAdjustments.toFixed(2),
    payable: l.payable.toFixed(2),
    collected: l.collected.toFixed(2),
    refunded: l.refunded.toFixed(2),
    netCollected: l.netCollected.toFixed(2),
    pendingVerification: l.pending.toFixed(2),
    outstanding: l.outstanding.toFixed(2),
  };
}

export function paymentStatusFor(l: Ledger): 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' {
  if (l.netCollected.lte(0)) return 'UNPAID';
  if (l.netCollected.gte(l.payable)) return 'PAID';
  return 'PARTIALLY_PAID';
}

/** Keeps the stored booking.payment_status in sync after any money change. */
export async function syncPaymentStatus(tx: Tx, companyId: string, bookingId: string) {
  const l = await ledgerFor(tx, companyId, bookingId);
  await tx.booking.update({ where: { id: bookingId }, data: { paymentStatus: paymentStatusFor(l) } });
  return l;
}

type InstallmentRow = { id: string; bookingId: string; installmentNumber: number; dueDate: Date; dueAmount: Prisma.Decimal; description: string | null };

/** Allocates net collected money to installments oldest-first and derives each installment's status. */
export function allocate(installments: InstallmentRow[], netCollected: Prisma.Decimal, today = new Date()): InstallmentDto[] {
  const sorted = [...installments].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.installmentNumber - b.installmentNumber);
  let remaining = Prisma.Decimal.max(ZERO, netCollected);
  const todayStr = today.toISOString().slice(0, 10);
  return sorted.map((i) => {
    const paid = Prisma.Decimal.min(i.dueAmount, remaining);
    remaining = remaining.sub(paid);
    const outstanding = i.dueAmount.sub(paid);
    const due = day(i.dueDate)!;
    const status: InstallmentDto['status'] = outstanding.lte(0)
      ? 'PAID'
      : due < todayStr
        ? 'OVERDUE'
        : paid.gt(0)
          ? 'PARTIALLY_PAID'
          : 'PENDING';
    return {
      id: i.id,
      bookingId: i.bookingId,
      installmentNumber: i.installmentNumber,
      dueDate: due,
      dueAmount: i.dueAmount.toFixed(2),
      amountPaid: paid.toFixed(2),
      outstanding: outstanding.toFixed(2),
      status,
      description: i.description,
    };
  });
}

/** Locks the booking row – serialises every money change on one booking. */
export async function lockBooking(tx: Tx, companyId: string, bookingId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM bookings WHERE id = ${bookingId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  return rows.length > 0;
}

export { D as dec, ZERO };
