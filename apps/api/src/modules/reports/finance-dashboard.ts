/** Bookings, collections, outstanding, commission and broker performance – real data only. */
import type { FinanceDashboardDto } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { allocate, ledgersFor } from '../finance/ledger.js';
import { bookingInclude, toBookingDto, toTransactionDto, transactionInclude } from '../bookings/mappers.js';

const ZERO = new Prisma.Decimal(0);
const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/**
 * Read-only, so independent query groups run in parallel transactions (separate connections):
 * with a remote database this is several times faster than running them one after another.
 */
export async function financeDashboard(companyId: string): Promise<FinanceDashboardDto> {
  const since = new Date();
  since.setUTCDate(1);
  since.setUTCMonth(since.getUTCMonth() - 11);
  since.setUTCHours(0, 0, 0, 0);
  const t = <T>(fn: (tx: Tx) => Promise<T>) => db.tenant(companyId, fn);

  const [bookings, payments, [refundsPending, commissionSums, brokerCounts], recentPaymentRows, installments, recentBookingRows] = await Promise.all([
    t((tx) => tx.booking.findMany({ where: { companyId }, select: { id: true, status: true, agreedPrice: true, bookingDate: true, brokerId: true } })),
    t((tx) =>
      tx.transaction.findMany({
        where: { companyId, paymentDate: { gte: since }, status: { in: ['SUCCESS', 'REFUNDED'] } },
        select: { type: true, amount: true, paymentDate: true },
      }),
    ),
    t(async (tx) => [
      await tx.refund.aggregate({ where: { companyId, status: 'PENDING' }, _sum: { amount: true } }),
      await tx.commission.groupBy({ by: ['status'], where: { companyId }, _sum: { amount: true } }),
      await tx.brokerProfile.groupBy({ by: ['status'], where: { companyId }, _count: true }),
    ] as const),
    t((tx) => tx.transaction.findMany({ where: { companyId, type: 'PAYMENT' }, include: transactionInclude, orderBy: { createdAt: 'desc' }, take: 6 })),
    t((tx) =>
      tx.installment.findMany({
        where: { companyId, cancelledAt: null, booking: { status: { in: ['PENDING', 'CONFIRMED'] } } },
        include: { booking: { select: { bookingNumber: true, status: true, customer: { select: { id: true, fullName: true } } } } },
      }),
    ),
    t((tx) => tx.booking.findMany({ where: { companyId }, include: bookingInclude, orderBy: { createdAt: 'desc' }, take: 6 })),
  ]);
  const [pendingPayments, remindersWeek] = await Promise.all([
    t((tx) => tx.transaction.aggregate({ where: { companyId, type: 'PAYMENT', status: 'PENDING' }, _sum: { amount: true }, _count: true })),
    t((tx) =>
      tx.installmentReminder.count({
        where: { companyId, channel: 'EMAIL', status: { in: ['SENT', 'LOGGED'] }, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      }),
    ),
  ]);

  const live = bookings.filter((b) => b.status !== 'CANCELLED');
  const brokerIds = [...new Set(live.filter((b) => b.brokerId && b.status !== 'PENDING').map((b) => b.brokerId!))];
  const [ledgers, brokerInfo] = await Promise.all([
    t((tx) => ledgersFor(tx, companyId, bookings.map((b) => b.id))),
    t((tx) =>
      tx.brokerProfile.findMany({
        where: { companyId, id: { in: brokerIds } },
        select: { id: true, brokerCode: true, user: { select: { fullName: true } } },
      }),
    ),
  ]);
  let collected = ZERO;
  let outstanding = ZERO;
  for (const b of bookings) {
    const l = ledgers.get(b.id)!;
    collected = collected.add(l.netCollected);
    if (b.status !== 'CANCELLED') outstanding = outstanding.add(l.outstanding);
  }

  // Monthly series (last 12 months).
  const months: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(since);
    d.setUTCMonth(since.getUTCMonth() + i);
    months.push(monthKey(d));
  }
  const monthly = months.map((m) => {
    const bs = live.filter((b) => monthKey(b.bookingDate) === m);
    const pay = payments.filter((p) => monthKey(p.paymentDate) === m);
    const net = pay.reduce((s, p) => (p.type === 'PAYMENT' ? s.add(p.amount) : s.sub(p.amount)), ZERO);
    return { month: m, bookings: bs.length, bookingValue: bs.reduce((s, b) => s.add(b.agreedPrice), ZERO).toFixed(2), collected: net.toFixed(2) };
  });

  // Upcoming installments (next 30 days, not paid).
  const byBooking = new Map<string, typeof installments>();
  for (const i of installments) byBooking.set(i.bookingId, [...(byBooking.get(i.bookingId) ?? []), i]);
  const today = new Date().toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const unpaid = [...byBooking.entries()]
    .flatMap(([bid, list]) =>
      allocate(list, ledgers.get(bid)?.netCollected ?? ZERO).map((i) => ({
        ...i,
        bookingNumber: list[0]!.booking.bookingNumber,
        bookingStatus: list[0]!.booking.status,
        customerId: list[0]!.booking.customer.id,
        customerName: list[0]!.booking.customer.fullName,
      })),
    )
    .filter((i) => i.status !== 'PAID');
  const overdueRows = unpaid.filter((i) => i.dueDate < today);
  const overdue = {
    amount: overdueRows.reduce((s, i) => s.add(i.outstanding), ZERO).toFixed(2),
    installments: overdueRows.length,
    customers: new Set(overdueRows.map((i) => i.customerId)).size,
  };
  const upcoming = unpaid
    .filter((i) => i.dueDate <= in30)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 10)
    .map((i) => ({ ...i, status: i.dueDate < today && i.status !== 'PAID' ? ('OVERDUE' as const) : i.status }));

  // Top brokers by collected money.
  const perBroker = new Map<string, { bookings: number; collected: Prisma.Decimal }>();
  for (const b of live) {
    if (!b.brokerId || b.status === 'PENDING') continue;
    const x = perBroker.get(b.brokerId) ?? { bookings: 0, collected: ZERO };
    x.bookings++;
    x.collected = x.collected.add(ledgers.get(b.id)!.netCollected);
    perBroker.set(b.brokerId, x);
  }
  const topBrokers = brokerInfo
    .filter((b) => perBroker.has(b.id))
    .map((b) => ({ id: b.id, fullName: b.user.fullName, brokerCode: b.brokerCode, bookings: perBroker.get(b.id)!.bookings, collected: perBroker.get(b.id)!.collected }))
    .sort((a, b) => b.collected.comparedTo(a.collected))
    .slice(0, 5)
    .map((b) => ({ ...b, collected: b.collected.toFixed(2) }));

  const sum = (s: string) => (commissionSums.find((c) => c.status === s)?._sum.amount ?? ZERO).toFixed(2);
  const count = (s: string) => bookings.filter((b) => b.status === s).length;

  return {
    bookings: {
      total: bookings.length,
      pending: count('PENDING'),
      confirmed: count('CONFIRMED'),
      completed: count('COMPLETED'),
      cancelled: count('CANCELLED'),
      confirmedValue: bookings
        .filter((b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED')
        .reduce((s, b) => s.add(b.agreedPrice), ZERO)
        .toFixed(2),
    },
    collected: collected.toFixed(2),
    outstanding: outstanding.toFixed(2),
    refundsPending: (refundsPending._sum.amount ?? ZERO).toFixed(2),
    commission: { pending: sum('PENDING'), approved: sum('APPROVED'), payable: sum('PAYABLE'), paid: sum('PAID'), reversed: sum('REVERSED') },
    brokers: {
      total: brokerCounts.reduce((s, b) => s + b._count, 0),
      active: brokerCounts.find((b) => b.status === 'ACTIVE')?._count ?? 0,
    },
    monthly,
    recentBookings: recentBookingRows.map((b) => toBookingDto(b, ledgers.get(b.id)!)),
    recentPayments: recentPaymentRows.map(toTransactionDto),
    upcomingInstallments: upcoming,
    overdue,
    pendingVerification: { count: pendingPayments._count, amount: (pendingPayments._sum.amount ?? ZERO).toFixed(2) },
    remindersLast7Days: remindersWeek,
    topBrokers,
  };
}
