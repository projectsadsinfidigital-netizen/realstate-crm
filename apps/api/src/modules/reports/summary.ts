/**
 * Reports page: sales, inventory, brokers (operational – reports:read) and collections, dues,
 * expenses, project cash (financial – reports:financial). Sections the user may not see are null.
 *
 * Money rules are the same as everywhere else:
 *  - collected = successful payments (SUCCESS or later REFUNDED; refunds counted separately)
 *  - refunded  = successful refund transactions
 *  - dues      = installments with verified money applied oldest-first (as of today, not the date range)
 *  - expenses  = RECORDED entries only (voided ones are excluded)
 *  - commission "approved" = all commission rows except PENDING / REJECTED (reversals are negative rows)
 */
import type { ReportQuery, ReportsDto } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { toDate } from '../../shared/counters.js';
import { allocate, ledgersFor } from '../finance/ledger.js';

const ZERO = new Prisma.Decimal(0);
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => d.toISOString().slice(0, 7);

/** Default range: the last 12 months including the current one. */
export function reportRange(q: ReportQuery, now = new Date()) {
  const to = q.to ?? iso(now);
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const from = q.from ?? iso(start);
  return { from, to };
}

function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  const d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  const end = to.slice(0, 7);
  while (month(d) <= end && out.length < 120) {
    out.push(month(d));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const add = (m: Map<string, Prisma.Decimal>, k: string, v: Prisma.Decimal) => m.set(k, (m.get(k) ?? ZERO).add(v));
const sorted = <T extends { amount: string }>(xs: T[]) => xs.sort((a, b) => Number(b.amount) - Number(a.amount));

export async function reportsSummary(companyId: string, q: ReportQuery, perms: { operational: boolean; financial: boolean; expenses: boolean }, now = new Date()): Promise<ReportsDto> {
  const { from, to } = reportRange(q, now);
  const range = { gte: toDate(from)!, lte: toDate(to)! };
  const projectWhere = q.projectId ? { projectId: q.projectId } : {};
  const months = monthsBetween(from, to);
  const t = <T>(fn: (tx: Tx) => Promise<T>) => db.tenant(companyId, fn);

  const projects = await t((tx) => tx.project.findMany({ where: { companyId, ...(q.projectId ? { id: q.projectId } : {}) }, select: { id: true, projectName: true } }));
  const projectName = new Map(projects.map((p) => [p.id, p.projectName]));

  // ---------------------------------------------------------------- operational
  const operational = perms.operational
    ? t(async (tx) => {
        const [bookings, cancelled, inventory, commissions] = await Promise.all([
          tx.booking.findMany({
            where: { companyId, ...projectWhere, bookingDate: range, status: { not: 'CANCELLED' } },
            select: { projectId: true, bookingDate: true, agreedPrice: true, brokerId: true },
          }),
          tx.booking.count({ where: { companyId, ...projectWhere, bookingDate: range, status: 'CANCELLED' } }),
          tx.property.groupBy({ by: ['projectId', 'status'], where: { companyId, ...projectWhere }, _count: { _all: true }, _sum: { totalPrice: true } }),
          tx.commission.findMany({
            where: { companyId, createdAt: { gte: range.gte, lt: new Date(range.lte.getTime() + DAY) }, ...(q.projectId ? { booking: { projectId: q.projectId } } : {}) },
            select: { brokerId: true, amount: true, status: true },
          }),
        ]);

        const byMonth = new Map(months.map((m) => [m, { bookings: 0, value: ZERO }]));
        const byProject = new Map<string, { bookings: number; value: Prisma.Decimal }>();
        const byBroker = new Map<string, { bookings: number; value: Prisma.Decimal }>();
        let value = ZERO;
        for (const b of bookings) {
          value = value.add(b.agreedPrice);
          const m = byMonth.get(month(b.bookingDate));
          if (m) {
            m.bookings += 1;
            m.value = m.value.add(b.agreedPrice);
          }
          const p = byProject.get(b.projectId) ?? { bookings: 0, value: ZERO };
          byProject.set(b.projectId, { bookings: p.bookings + 1, value: p.value.add(b.agreedPrice) });
          if (b.brokerId) {
            const r = byBroker.get(b.brokerId) ?? { bookings: 0, value: ZERO };
            byBroker.set(b.brokerId, { bookings: r.bookings + 1, value: r.value.add(b.agreedPrice) });
          }
        }

        const earned = new Map<string, Prisma.Decimal>();
        const paid = new Map<string, Prisma.Decimal>();
        for (const c of commissions) {
          if (c.status !== 'PENDING' && c.status !== 'REJECTED') add(earned, c.brokerId, c.amount);
          if (c.status === 'PAID') add(paid, c.brokerId, c.amount);
        }
        const brokerIds = [...new Set([...byBroker.keys(), ...earned.keys()])];
        const brokerNames = new Map(
          (await tx.brokerProfile.findMany({ where: { companyId, id: { in: brokerIds } }, select: { id: true, brokerCode: true, user: { select: { fullName: true } } } })).map((b) => [
            b.id,
            `${b.user.fullName} (${b.brokerCode})`,
          ]),
        );

        const inv = new Map<string, NonNullable<ReportsDto['inventory']>[number]>();
        for (const g of inventory) {
          const row = inv.get(g.projectId) ?? {
            projectId: g.projectId,
            projectName: projectName.get(g.projectId) ?? '—',
            total: 0,
            available: 0,
            reserved: 0,
            booked: 0,
            sold: 0,
            blocked: 0,
            availableValue: '0.00',
          };
          const n = g._count._all;
          if (g.status !== 'CANCELLED') row.total += n;
          if (g.status === 'AVAILABLE') {
            row.available += n;
            row.availableValue = new Prisma.Decimal(row.availableValue).add(g._sum.totalPrice ?? 0).toFixed(2);
          } else if (g.status === 'RESERVED') row.reserved += n;
          else if (g.status === 'BOOKED') row.booked += n;
          else if (g.status === 'SOLD') row.sold += n;
          else if (g.status === 'BLOCKED') row.blocked += n;
          inv.set(g.projectId, row);
        }

        return {
          sales: {
            bookings: bookings.length,
            value: value.toFixed(2),
            cancelled,
            byMonth: [...byMonth].map(([m, v]) => ({ month: m, bookings: v.bookings, value: v.value.toFixed(2) })),
            byProject: [...byProject]
              .map(([id, v]) => ({ projectId: id, projectName: projectName.get(id) ?? '—', bookings: v.bookings, value: v.value.toFixed(2) }))
              .sort((a, b) => Number(b.value) - Number(a.value)),
          },
          inventory: [...inv.values()].sort((a, b) => a.projectName.localeCompare(b.projectName)),
          brokers: brokerIds
            .map((id) => ({
              brokerId: id,
              name: brokerNames.get(id) ?? '—',
              bookings: byBroker.get(id)?.bookings ?? 0,
              salesValue: (byBroker.get(id)?.value ?? ZERO).toFixed(2),
              commissionEarned: (earned.get(id) ?? ZERO).toFixed(2),
              commissionPaid: (paid.get(id) ?? ZERO).toFixed(2),
            }))
            .sort((a, b) => Number(b.salesValue) - Number(a.salesValue)),
        };
      })
    : Promise.resolve(null);
  operational.catch(() => {});

  // ---------------------------------------------------------------- financial
  const financial = perms.financial
    ? t(async (tx) => {
        const [txns, installments] = await Promise.all([
          tx.transaction.findMany({
            where: {
              companyId,
              paymentDate: range,
              OR: [
                { type: 'PAYMENT', status: { in: ['SUCCESS', 'REFUNDED'] } },
                { type: 'REFUND', status: 'SUCCESS' },
              ],
              ...(q.projectId ? { booking: { projectId: q.projectId } } : {}),
            },
            select: { type: true, amount: true, paymentDate: true, paymentMethod: true, booking: { select: { projectId: true } } },
          }),
          tx.installment.findMany({
            where: { companyId, cancelledAt: null, booking: { status: { in: ['PENDING', 'CONFIRMED'] }, ...projectWhere } },
            select: { id: true, bookingId: true, installmentNumber: true, dueDate: true, dueAmount: true, description: true },
          }),
        ]);

        let collected = ZERO;
        let refunded = ZERO;
        const byMonth = new Map(months.map((m) => [m, { collected: ZERO, refunded: ZERO }]));
        const byMethod = new Map<string, Prisma.Decimal>();
        const projCollected = new Map<string, Prisma.Decimal>();
        for (const x of txns) {
          const m = byMonth.get(month(x.paymentDate));
          if (x.type === 'PAYMENT') {
            collected = collected.add(x.amount);
            if (m) m.collected = m.collected.add(x.amount);
            add(byMethod, x.paymentMethod, x.amount);
            add(projCollected, x.booking.projectId, x.amount);
          } else {
            refunded = refunded.add(x.amount);
            if (m) m.refunded = m.refunded.add(x.amount);
            add(projCollected, x.booking.projectId, x.amount.neg());
          }
        }

        // Dues as of today, oldest-first allocation per booking.
        const bookingIds = [...new Set(installments.map((i) => i.bookingId))];
        const ledgers = await ledgersFor(tx, companyId, bookingIds);
        const today = iso(now);
        const buckets = [
          { bucket: 'Not yet due', min: -Infinity, max: 0 },
          { bucket: '1–30 days overdue', min: 1, max: 30 },
          { bucket: '31–60 days overdue', min: 31, max: 60 },
          { bucket: '61–90 days overdue', min: 61, max: 90 },
          { bucket: 'Over 90 days overdue', min: 91, max: Infinity },
        ].map((b) => ({ ...b, count: 0, amount: ZERO }));
        let outstanding = ZERO;
        let overdue = ZERO;
        for (const bookingId of bookingIds) {
          for (const i of allocate(installments.filter((r) => r.bookingId === bookingId), ledgers.get(bookingId)!.netCollected, now)) {
            const owed = new Prisma.Decimal(i.outstanding);
            if (owed.lte(0)) continue;
            outstanding = outstanding.add(owed);
            const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${i.dueDate}T00:00:00Z`)) / DAY);
            if (days > 0) overdue = overdue.add(owed);
            const b = buckets.find((x) => days >= x.min && days <= x.max)!;
            b.count += 1;
            b.amount = b.amount.add(owed);
          }
        }

        return {
          collections: {
            collected: collected.toFixed(2),
            refunded: refunded.toFixed(2),
            net: collected.sub(refunded).toFixed(2),
            byMonth: [...byMonth].map(([m, v]) => ({ month: m, collected: v.collected.toFixed(2), refunded: v.refunded.toFixed(2) })),
            byMethod: sorted([...byMethod].map(([method, v]) => ({ method, amount: v.toFixed(2) }))),
            byProject: [...projCollected]
              .map(([id, v]) => ({ projectId: id, projectName: projectName.get(id) ?? '—', collected: v.toFixed(2) }))
              .sort((a, b) => Number(b.collected) - Number(a.collected)),
          },
          dues: {
            outstanding: outstanding.toFixed(2),
            overdue: overdue.toFixed(2),
            aging: buckets.map((b) => ({ bucket: b.bucket, count: b.count, amount: b.amount.toFixed(2) })),
          },
          projCollected,
        };
      })
    : Promise.resolve(null);
  financial.catch(() => {});

  const expensesP =
    perms.financial && perms.expenses
      ? t((tx) =>
          tx.expense.findMany({
            where: { companyId, status: 'RECORDED', expenseDate: range, ...(q.projectId ? { projectId: q.projectId } : {}) },
            select: { projectId: true, category: true, amount: true, expenseDate: true },
          }),
        )
      : Promise.resolve(null);
  expensesP.catch(() => {});

  const [op, fin, exp] = await Promise.all([operational, financial, expensesP]);

  let expenses: ReportsDto['expenses'] = null;
  const projSpent = new Map<string | null, Prisma.Decimal>();
  if (exp) {
    let total = ZERO;
    const byCategory = new Map<string, Prisma.Decimal>();
    const byMonth = new Map(months.map((m) => [m, ZERO]));
    for (const e of exp) {
      total = total.add(e.amount);
      add(byCategory, e.category, e.amount);
      const m = month(e.expenseDate);
      if (byMonth.has(m)) byMonth.set(m, byMonth.get(m)!.add(e.amount));
      projSpent.set(e.projectId, (projSpent.get(e.projectId) ?? ZERO).add(e.amount));
    }
    expenses = {
      total: total.toFixed(2),
      byCategory: sorted([...byCategory].map(([category, v]) => ({ category, amount: v.toFixed(2) }))),
      byMonth: [...byMonth].map(([m, v]) => ({ month: m, amount: v.toFixed(2) })),
      byProject: sorted([...projSpent].map(([id, v]) => ({ projectId: id, projectName: id ? (projectName.get(id) ?? '—') : 'Company (no project)', amount: v.toFixed(2) }))),
    };
  }

  let projectCash: ReportsDto['projectCash'] = null;
  if (fin) {
    const ids = new Set<string | null>([...fin.projCollected.keys(), ...projSpent.keys()]);
    projectCash = [...ids]
      .map((id) => {
        const inflow = id ? (fin.projCollected.get(id) ?? ZERO) : ZERO;
        const outflow = projSpent.get(id) ?? ZERO;
        return {
          projectId: id,
          projectName: id ? (projectName.get(id) ?? '—') : 'Company (no project)',
          collected: inflow.toFixed(2),
          expenses: outflow.toFixed(2),
          net: inflow.sub(outflow).toFixed(2),
        };
      })
      .sort((a, b) => (a.projectId === null ? 1 : b.projectId === null ? -1 : a.projectName.localeCompare(b.projectName)));
  }

  return {
    range: { from, to },
    projectId: q.projectId ?? null,
    sales: op?.sales ?? null,
    inventory: op?.inventory ?? null,
    brokers: op?.brokers ?? null,
    collections: fin?.collections ?? null,
    dues: fin?.dues ?? null,
    expenses,
    projectCash,
  };
}
