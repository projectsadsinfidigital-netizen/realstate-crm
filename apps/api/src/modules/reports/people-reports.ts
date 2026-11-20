/**
 * Customer and broker reports (admin, date-wise, Excel export).
 *
 * "In period" columns count what happened between From and To (inclusive):
 *   - bookings by booking date, cancellations by cancellation date
 *   - money received / refunded by payment date (successful transactions only)
 *   - commission earned by creation date (all rows except PENDING / REJECTED, reversals negative),
 *     commission paid by paid date
 * Balance columns (total received, outstanding, overdue, next due, payable commission) are as of today.
 * Money rules match the booking screen and the Reports page (ledger + oldest-first allocation).
 */
import type { BrokerReportDto, BrokerReportRow, CustomerReportDto, CustomerReportRow, PeopleReportQuery } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { allocate, ledgersFor } from '../finance/ledger.js';
import { reportRange } from './summary.js';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal) => v.toFixed(2);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const PEOPLE_REPORT_LIMIT = 10_000;

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join('; ') : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');

function period(q: PeopleReportQuery, now: Date) {
  const { from, to } = reportRange({ from: q.from, to: q.to }, now);
  return { from, to, inRange: (d: string | null) => d !== null && d >= from && d <= to };
}

const contains = (search: string) => ({ contains: search, mode: 'insensitive' as const });

/** Bookings, ledgers, schedules and successful money movements for the given booking filter. */
async function loadBookings(tx: Tx, companyId: string, where: Prisma.BookingWhereInput) {
  const bookings = await tx.booking.findMany({
    where: { companyId, ...where },
    orderBy: { bookingDate: 'asc' },
    take: PEOPLE_REPORT_LIMIT * 5,
    select: {
      id: true,
      customerId: true,
      brokerId: true,
      bookingDate: true,
      agreedPrice: true,
      status: true,
      cancelledAt: true,
      property: { select: { propertyCode: true, project: { select: { projectName: true } } } },
      customer: { select: { fullName: true } },
      broker: { select: { brokerCode: true, user: { select: { fullName: true } } } },
    },
  });
  const ids = bookings.map((b) => b.id);
  const [ledgers, installments, txns] = await Promise.all([
    ledgersFor(tx, companyId, ids),
    tx.installment.findMany({
      where: { companyId, bookingId: { in: ids }, cancelledAt: null, booking: { status: { in: ['PENDING', 'CONFIRMED'] } } },
      select: { id: true, bookingId: true, installmentNumber: true, dueDate: true, dueAmount: true, description: true },
    }),
    tx.transaction.findMany({
      where: {
        companyId,
        bookingId: { in: ids },
        OR: [
          { type: 'PAYMENT', status: { in: ['SUCCESS', 'REFUNDED'] } },
          { type: 'REFUND', status: 'SUCCESS' },
        ],
      },
      select: { bookingId: true, type: true, amount: true, paymentDate: true },
      orderBy: { paymentDate: 'asc' },
    }),
  ]);
  return { bookings, ledgers, installments, txns };
}

type Loaded = Awaited<ReturnType<typeof loadBookings>>;
const groupBy = <T, K>(xs: T[], key: (x: T) => K) => {
  const m = new Map<K, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};
const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** Per-booking derived figures, shared by both reports. */
function bookingFigures(data: Loaded, inRange: (d: string | null) => boolean, now: Date) {
  const inst = groupBy(data.installments, (i) => i.bookingId);
  const txns = groupBy(data.txns, (t) => t.bookingId);
  return new Map(
    data.bookings.map((b) => {
      const l = data.ledgers.get(b.id)!;
      const schedule = allocate(inst.get(b.id) ?? [], l.netCollected, now);
      let receivedInPeriod = ZERO;
      let refundedInPeriod = ZERO;
      let lastPayment: { date: string; amount: Prisma.Decimal } | null = null;
      for (const t of txns.get(b.id) ?? []) {
        const d = day(t.paymentDate);
        if (t.type === 'PAYMENT') {
          if (inRange(d)) receivedInPeriod = receivedInPeriod.add(t.amount);
          if (!lastPayment || d! >= lastPayment.date) lastPayment = { date: d!, amount: t.amount };
        } else if (inRange(d)) refundedInPeriod = refundedInPeriod.add(t.amount);
      }
      const overdue = schedule.filter((i) => i.status === 'OVERDUE').reduce((s, i) => s.add(i.outstanding), ZERO);
      const next = schedule.find((i) => i.status !== 'PAID') ?? null;
      return [b.id, { ledger: l, receivedInPeriod, refundedInPeriod, lastPayment, overdue, next }] as const;
    }),
  );
}

// ---------------------------------------------------------------- customers

export async function customerReport(companyId: string, q: PeopleReportQuery, now = new Date()): Promise<CustomerReportDto> {
  const { from, to, inRange } = period(q, now);
  const bookingFilter: Prisma.BookingWhereInput = {
    ...(q.projectId ? { projectId: q.projectId } : {}),
    ...(q.brokerId ? { brokerId: q.brokerId } : {}),
  };
  const searchWhere: Prisma.CustomerWhereInput = q.search
    ? { OR: [{ fullName: contains(q.search) }, { customerCode: contains(q.search) }, { mobile: contains(q.search) }, { email: contains(q.search) }] }
    : {};
  const customerWhere: Prisma.CustomerWhereInput = {
    companyId,
    ...searchWhere,
    ...(q.projectId || q.brokerId ? { bookings: { some: bookingFilter } } : {}),
  };

  const { customers, data } = await db.tenant(
    companyId,
    async (tx) => {
      const customers = await tx.customer.findMany({ where: customerWhere, orderBy: { fullName: 'asc' }, take: PEOPLE_REPORT_LIMIT });
      const data = await loadBookings(tx, companyId, { ...bookingFilter, customerId: { in: customers.map((c) => c.id) } });
      return { customers, data };
    },
    { timeoutMs: 60_000 },
  );

  const figures = bookingFigures(data, inRange, now);
  const byCustomer = groupBy(data.bookings, (b) => b.customerId);
  const rows: CustomerReportRow[] = [];
  for (const c of customers) {
    const bookings = byCustomer.get(c.id) ?? [];
    const live = bookings.filter((b) => b.status !== 'CANCELLED');
    const f = bookings.map((b) => figures.get(b.id)!);
    const sum = (pick: (x: (typeof f)[number]) => Prisma.Decimal, list = f) => list.reduce((s, x) => s.add(pick(x)), ZERO);
    const liveF = live.map((b) => figures.get(b.id)!);
    const bookingsInPeriod = live.filter((b) => inRange(day(b.bookingDate))).length;
    const receivedInPeriod = sum((x) => x.receivedInPeriod);
    const refundedInPeriod = sum((x) => x.refundedInPeriod);
    const registeredOn = day(c.createdAt)!;

    if (q.scope === 'active' && !inRange(registeredOn) && bookingsInPeriod === 0 && receivedInPeriod.isZero() && refundedInPeriod.isZero()) continue;

    const next = f
      .map((x) => x.next)
      .filter((x) => x !== null)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    const last = f
      .map((x) => x.lastPayment)
      .filter((x) => x !== null)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    rows.push({
      id: c.id,
      customerCode: c.customerCode,
      fullName: c.fullName,
      mobile: c.mobile,
      alternateMobile: c.alternateMobile,
      email: c.email,
      address: c.address,
      city: c.city,
      state: c.state,
      pincode: c.pincode,
      kycStatus: c.kycStatus,
      status: c.status,
      registeredOn,
      brokers: uniq(bookings.map((b) => (b.broker ? `${b.broker.user.fullName} (${b.broker.brokerCode})` : 'Direct'))),
      projects: uniq(bookings.map((b) => b.property.project.projectName)),
      units: bookings.map((b) => (b.status === 'CANCELLED' ? `${b.property.propertyCode} (cancelled)` : b.property.propertyCode)),
      bookings: live.length,
      cancelledBookings: bookings.length - live.length,
      bookingsInPeriod,
      agreedValue: D(live.reduce((s, b) => s.add(b.agreedPrice), ZERO)),
      payable: D(sum((x) => x.ledger.payable, liveF)),
      receivedInPeriod: D(receivedInPeriod),
      refundedInPeriod: D(refundedInPeriod),
      totalReceived: D(sum((x) => x.ledger.netCollected)),
      outstanding: D(sum((x) => x.ledger.outstanding)),
      overdue: D(sum((x) => x.overdue)),
      nextDueDate: next?.dueDate ?? null,
      nextDueAmount: next?.outstanding ?? null,
      lastPaymentDate: last?.date ?? null,
      lastPaymentAmount: last ? D(last.amount) : null,
    });
  }

  const total = (k: 'receivedInPeriod' | 'totalReceived' | 'outstanding' | 'overdue') => D(rows.reduce((s, r) => s.add(r[k]), ZERO));
  return {
    from,
    to,
    rows,
    totals: {
      customers: rows.length,
      bookingsInPeriod: rows.reduce((n, r) => n + r.bookingsInPeriod, 0),
      receivedInPeriod: total('receivedInPeriod'),
      totalReceived: total('totalReceived'),
      outstanding: total('outstanding'),
      overdue: total('overdue'),
    },
  };
}

export async function customerReportCsv(companyId: string, q: PeopleReportQuery, now = new Date()) {
  const r = await customerReport(companyId, q, now);
  const header = [
    'Customer code', 'Customer name', 'Mobile', 'Alternate mobile', 'Email', 'Address', 'City', 'State', 'Pincode', 'KYC status', 'Status',
    'Registered on', 'Broker(s)', 'Project(s)', 'Unit(s)', 'Active bookings', 'Cancelled bookings', `Bookings ${r.from} to ${r.to}`,
    'Agreed value', 'Total payable', `Received ${r.from} to ${r.to}`, `Refunded ${r.from} to ${r.to}`, 'Total received (net)',
    'Outstanding', 'Overdue', 'Next due date', 'Next due amount', 'Last payment date', 'Last payment amount',
  ];
  return toCsv(
    header,
    r.rows.map((c) => [
      c.customerCode, c.fullName, c.mobile, c.alternateMobile, c.email, c.address, c.city, c.state, c.pincode, c.kycStatus, c.status,
      c.registeredOn, c.brokers, c.projects, c.units, c.bookings, c.cancelledBookings, c.bookingsInPeriod,
      c.agreedValue, c.payable, c.receivedInPeriod, c.refundedInPeriod, c.totalReceived,
      c.outstanding, c.overdue, c.nextDueDate, c.nextDueAmount, c.lastPaymentDate, c.lastPaymentAmount,
    ]),
  );
}

// ---------------------------------------------------------------- brokers

export async function brokerReport(companyId: string, q: PeopleReportQuery, now = new Date()): Promise<BrokerReportDto> {
  const { from, to, inRange } = period(q, now);
  const brokerWhere: Prisma.BrokerProfileWhereInput = {
    companyId,
    ...(q.brokerId ? { id: q.brokerId } : {}),
    ...(q.search
      ? {
          OR: [
            { brokerCode: contains(q.search) },
            { user: { fullName: contains(q.search) } },
            { user: { phone: contains(q.search) } },
            { user: { email: contains(q.search) } },
          ],
        }
      : {}),
  };

  const { brokers, data, commissions } = await db.tenant(
    companyId,
    async (tx) => {
      const brokers = await tx.brokerProfile.findMany({
        where: brokerWhere,
        take: PEOPLE_REPORT_LIMIT,
        include: {
          user: { select: { fullName: true, phone: true, email: true } },
          level: { select: { name: true, code: true } },
          upline: { select: { brokerCode: true, user: { select: { fullName: true } } } },
          projects: { select: { project: { select: { projectName: true } } } },
        },
      });
      const ids = brokers.map((b) => b.id);
      const data = await loadBookings(tx, companyId, { brokerId: { in: ids }, ...(q.projectId ? { projectId: q.projectId } : {}) });
      const commissions = await tx.commission.findMany({
        where: { companyId, brokerId: { in: ids }, ...(q.projectId ? { booking: { projectId: q.projectId } } : {}) },
        select: { brokerId: true, amount: true, status: true, createdAt: true, paidAt: true },
      });
      return { brokers, data, commissions };
    },
    { timeoutMs: 60_000 },
  );

  const figures = bookingFigures(data, inRange, now);
  const byBroker = groupBy(data.bookings, (b) => b.brokerId);
  const commByBroker = groupBy(commissions, (c) => c.brokerId);
  const rows: BrokerReportRow[] = [];
  for (const b of brokers) {
    const bookings = byBroker.get(b.id) ?? [];
    const live = bookings.filter((x) => x.status !== 'CANCELLED');
    const periodBookings = live.filter((x) => inRange(day(x.bookingDate)));
    const cancelledInPeriod = bookings.filter((x) => x.status === 'CANCELLED' && inRange(day(x.cancelledAt))).length;
    const collectedInPeriod = bookings.reduce((s, x) => {
      const f = figures.get(x.id)!;
      return s.add(f.receivedInPeriod).sub(f.refundedInPeriod);
    }, ZERO);
    let earned = ZERO;
    let paidInPeriod = ZERO;
    let pending = ZERO;
    let payable = ZERO;
    let paidTotal = ZERO;
    for (const c of commByBroker.get(b.id) ?? []) {
      if (c.status !== 'PENDING' && c.status !== 'REJECTED' && inRange(day(c.createdAt))) earned = earned.add(c.amount);
      if (c.status === 'PENDING') pending = pending.add(c.amount);
      if (c.status === 'APPROVED' || c.status === 'PAYABLE') payable = payable.add(c.amount);
      if (c.status === 'PAID') {
        paidTotal = paidTotal.add(c.amount);
        if (inRange(day(c.paidAt))) paidInPeriod = paidInPeriod.add(c.amount);
      }
    }
    const joiningDate = day(b.joiningDate)!;
    const active = inRange(joiningDate) || periodBookings.length > 0 || cancelledInPeriod > 0 || !collectedInPeriod.isZero() || !earned.isZero() || !paidInPeriod.isZero();
    if (q.scope === 'active' && !active) continue;

    rows.push({
      id: b.id,
      brokerCode: b.brokerCode,
      fullName: b.user.fullName,
      phone: b.user.phone,
      email: b.user.email,
      level: `${b.level.name} (${b.level.code})`,
      upline: b.upline ? `${b.upline.user.fullName} (${b.upline.brokerCode})` : null,
      status: b.status,
      joiningDate,
      projects: b.projects.map((p) => p.project.projectName).sort(),
      customers: uniq(live.map((x) => x.customerId)).length,
      customerNames: uniq(live.map((x) => x.customer.fullName)).sort(),
      bookingsInPeriod: periodBookings.length,
      salesInPeriod: D(periodBookings.reduce((s, x) => s.add(x.agreedPrice), ZERO)),
      cancelledInPeriod,
      totalBookings: live.length,
      totalSales: D(live.reduce((s, x) => s.add(x.agreedPrice), ZERO)),
      collectedInPeriod: D(collectedInPeriod),
      outstanding: D(live.reduce((s, x) => s.add(figures.get(x.id)!.ledger.outstanding), ZERO)),
      commissionEarnedInPeriod: D(earned),
      commissionPaidInPeriod: D(paidInPeriod),
      commissionPendingApproval: D(pending),
      commissionPayable: D(payable),
      commissionPaidTotal: D(paidTotal),
    });
  }
  rows.sort((a, b) => Number(b.salesInPeriod) - Number(a.salesInPeriod) || a.fullName.localeCompare(b.fullName));

  const total = (k: 'salesInPeriod' | 'collectedInPeriod' | 'commissionEarnedInPeriod' | 'commissionPayable') => D(rows.reduce((s, r) => s.add(r[k]), ZERO));
  return {
    from,
    to,
    rows,
    totals: {
      brokers: rows.length,
      bookingsInPeriod: rows.reduce((n, r) => n + r.bookingsInPeriod, 0),
      salesInPeriod: total('salesInPeriod'),
      collectedInPeriod: total('collectedInPeriod'),
      commissionEarnedInPeriod: total('commissionEarnedInPeriod'),
      commissionPayable: total('commissionPayable'),
    },
  };
}

export async function brokerReportCsv(companyId: string, q: PeopleReportQuery, now = new Date()) {
  const r = await brokerReport(companyId, q, now);
  const p = `${r.from} to ${r.to}`;
  const header = [
    'Broker code', 'Broker name', 'Phone', 'Email', 'Level', 'Upline', 'Status', 'Joining date', 'Assigned projects', 'Customers',
    'Customer names', `Bookings ${p}`, `Sales value ${p}`, `Cancelled ${p}`, 'Total active bookings', 'Total sales value',
    `Collected ${p}`, 'Outstanding on bookings', `Commission earned ${p}`, `Commission paid ${p}`, 'Commission pending approval',
    'Commission payable (unpaid)', 'Commission paid (total)',
  ];
  return toCsv(
    header,
    r.rows.map((b) => [
      b.brokerCode, b.fullName, b.phone, b.email, b.level, b.upline, b.status, b.joiningDate, b.projects, b.customers,
      b.customerNames, b.bookingsInPeriod, b.salesInPeriod, b.cancelledInPeriod, b.totalBookings, b.totalSales,
      b.collectedInPeriod, b.outstanding, b.commissionEarnedInPeriod, b.commissionPaidInPeriod, b.commissionPendingApproval,
      b.commissionPayable, b.commissionPaidTotal,
    ]),
  );
}
