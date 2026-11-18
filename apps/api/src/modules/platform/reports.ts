/**
 * Platform reports for the Super Admin: revenue, growth, plan mix and top companies.
 *  - revenue = SUCCESS subscription payments by payment date (amount before GST, GST, total)
 *  - new companies = registrations by creation date (archived companies included – they did register)
 *  - expired = SUBSCRIPTION_EXPIRED events (lifecycle job), cancelled = subscriptions with cancelledAt
 *  - plan mix / MRR = latest subscription of every non-archived company (same MRR rule as the dashboard)
 */
import { fromPaise, toPaise, type PlatformReportsDto } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => d.toISOString().slice(0, 7);

function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  const d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  while (month(d) <= to.slice(0, 7) && out.length < 120) {
    out.push(month(d));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

export async function platformReports(tx: Tx, q: { from?: string; to?: string }, now = new Date()): Promise<PlatformReportsDto> {
  const to = q.to ?? iso(now);
  const from = q.from ?? iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)));
  const range = { gte: new Date(`${from}T00:00:00Z`), lt: new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000) };
  const months = monthsBetween(from, to);

  const [payments, failed, companies, expiredEvents, cancelled, latest, plans] = await Promise.all([
    tx.subscriptionPayment.findMany({
      where: { status: 'SUCCESS', paidAt: range },
      select: { amount: true, taxAmount: true, totalAmount: true, paidAt: true, companyId: true },
    }),
    tx.subscriptionPayment.count({ where: { status: 'FAILED', createdAt: range } }),
    tx.company.findMany({ where: { createdAt: range }, select: { createdAt: true } }),
    tx.auditLog.findMany({ where: { action: 'SUBSCRIPTION_EXPIRED', createdAt: range }, select: { createdAt: true } }),
    tx.subscription.findMany({ where: { cancelledAt: range }, select: { cancelledAt: true } }),
    tx.subscription.findMany({
      where: { company: { status: { not: 'ARCHIVED' } } },
      distinct: ['companyId'],
      orderBy: [{ companyId: 'asc' }, { createdAt: 'desc' }],
      select: { status: true, billingCycle: true, priceSnapshot: true, planId: true },
    }),
    tx.plan.findMany({ select: { id: true, code: true, name: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } }),
  ]);

  // Revenue
  const rev = new Map(months.map((m) => [m, { amount: ZERO, tax: ZERO, total: ZERO, payments: 0 }]));
  const byCompany = new Map<string, { revenue: Prisma.Decimal; payments: number }>();
  let amount = ZERO;
  let tax = ZERO;
  let total = ZERO;
  for (const p of payments) {
    amount = amount.add(p.amount);
    tax = tax.add(p.taxAmount);
    total = total.add(p.totalAmount);
    const r = rev.get(month(p.paidAt!));
    if (r) {
      r.amount = r.amount.add(p.amount);
      r.tax = r.tax.add(p.taxAmount);
      r.total = r.total.add(p.totalAmount);
      r.payments += 1;
    }
    const c = byCompany.get(p.companyId) ?? { revenue: ZERO, payments: 0 };
    byCompany.set(p.companyId, { revenue: c.revenue.add(p.totalAmount), payments: c.payments + 1 });
  }

  // Growth
  const growth = new Map(months.map((m) => [m, { newCompanies: 0, expired: 0, cancelled: 0 }]));
  for (const c of companies) {
    const g = growth.get(month(c.createdAt));
    if (g) g.newCompanies += 1;
  }
  for (const e of expiredEvents) {
    const g = growth.get(month(e.createdAt));
    if (g) g.expired += 1;
  }
  for (const s of cancelled) {
    const g = growth.get(month(s.cancelledAt!));
    if (g) g.cancelled += 1;
  }

  // Plan mix + MRR (monthly equivalent of ACTIVE / PAST_DUE subscriptions)
  const monthly = (s: (typeof latest)[number]) => {
    const p = toPaise(s.priceSnapshot.toFixed(2));
    return s.billingCycle === 'ANNUAL' ? (p + 6n) / 12n : p;
  };
  let mrr = 0n;
  const byPlan = plans
    .map((plan) => {
      const subs = latest.filter((s) => s.planId === plan.id);
      let planMrr = 0n;
      for (const s of subs) if (s.status === 'ACTIVE' || s.status === 'PAST_DUE') planMrr += monthly(s);
      mrr += planMrr;
      const n = (st: string) => subs.filter((s) => s.status === st).length;
      return {
        planCode: plan.code,
        planName: plan.name,
        trial: n('TRIAL'),
        active: n('ACTIVE'),
        pastDue: n('PAST_DUE'),
        expired: n('EXPIRED'),
        other: subs.filter((s) => !['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED'].includes(s.status)).length,
        mrr: fromPaise(planMrr),
      };
    })
    .filter((p) => p.trial + p.active + p.pastDue + p.expired + p.other > 0);

  // Top companies by revenue in the range
  const topIds = [...byCompany].sort((a, b) => Number(b[1].revenue.sub(a[1].revenue))).slice(0, 10).map(([id]) => id);
  const names = new Map((await tx.company.findMany({ where: { id: { in: topIds } }, select: { id: true, name: true, slug: true } })).map((c) => [c.id, c]));

  return {
    range: { from, to },
    totals: {
      revenue: amount.toFixed(2),
      tax: tax.toFixed(2),
      collected: total.toFixed(2),
      payments: payments.length,
      failedPayments: failed,
      newCompanies: companies.length,
      mrr: fromPaise(mrr),
    },
    revenueByMonth: [...rev].map(([m, r]) => ({ month: m, amount: r.amount.toFixed(2), tax: r.tax.toFixed(2), total: r.total.toFixed(2), payments: r.payments })),
    growthByMonth: [...growth].map(([m, g]) => ({ month: m, ...g })),
    byPlan,
    topCompanies: topIds.map((id) => ({
      companyId: id,
      companyName: names.get(id)?.name ?? '—',
      slug: names.get(id)?.slug ?? '',
      revenue: byCompany.get(id)!.revenue.toFixed(2),
      payments: byCompany.get(id)!.payments,
    })),
  };
}
