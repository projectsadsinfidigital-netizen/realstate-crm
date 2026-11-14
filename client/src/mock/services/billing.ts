/**
 * SaaS subscription: plan, usage limits, feature gates, invoices.
 * PROTOTYPE: payments are simulated. The real backend would create the order with a
 * payment gateway (e.g. Razorpay / Stripe), confirm it through a webhook and only then
 * activate the plan and mark the invoice paid.
 */
import {
  changePlanSchema,
  GST_PCT,
  LIMIT_LABELS,
  planById,
  planFor,
  planHas,
  planPrice,
  PLANS,
  type Feature,
  type LimitKey,
} from '@estatepro/shared';
import { applyPct, toPctUnits } from '@/lib/money';
import { ApiError, audit, currentTenantId, mutate, nextCode, notify, now, read, uid } from '../db';
import { registry, tenantRecord, updateRegistry } from '../platform-store';
import { ctx, requirePerm } from '../session';
import type { Database, Invoice, Subscription } from '../types';
import { validate } from './common';

// ---------------------------------------------------------------- helpers used by other services
export function usage(d: Database): Record<LimitKey, number> {
  return {
    projects: d.projects.filter((p) => p.status !== 'ARCHIVED').length,
    users: d.users.filter((u) => u.role !== 'CUSTOMER' && u.isActive).length,
    leads: d.leads.length,
  };
}

/** Throws 402 when the current plan does not include a feature. */
export function requireFeature(d: Database, f: Feature) {
  if (!planHas(d.subscription.plan, f))
    throw new ApiError(402, `This feature is available on the ${planFor(f).name} plan and above. Upgrade from Billing & Plan to use it.`);
}

/** Throws 402 when adding one more item would exceed the plan limit. */
export function enforceLimit(d: Database, key: LimitKey) {
  const limit = planById(d.subscription.plan).limits[key];
  if (limit === null) return;
  if (usage(d)[key] >= limit)
    throw new ApiError(402, `Your ${planById(d.subscription.plan).name} plan allows ${limit} ${LIMIT_LABELS[key].toLowerCase()}. Upgrade your plan to add more.`);
}

const addPeriod = (from: Date, cycle: Subscription['cycle']) => {
  const d = new Date(from);
  if (cycle === 'YEARLY') d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d;
};

function issueInvoice(d: Database, sub: Subscription, description: string, amountPaise: number, periodStart: string, periodEnd: string, paid: boolean): Invoice {
  const gst = applyPct(amountPaise, toPctUnits(String(GST_PCT)));
  const inv: Invoice = {
    id: uid(),
    number: nextCode(d, 'INV', 5),
    plan: sub.plan,
    cycle: sub.cycle,
    description,
    periodStart,
    periodEnd,
    amountPaise,
    gstPaise: gst,
    totalPaise: amountPaise + gst,
    issuedAt: now(),
    status: paid ? 'PAID' : 'DUE',
    paidAt: paid ? now() : undefined,
    paymentReference: paid ? `PAY_${Math.random().toString(36).slice(2, 12).toUpperCase()}` : undefined,
  };
  d.invoices.unshift(inv);
  return inv;
}

/** Auto-renews (simulated auto-debit) or ends the subscription once the period is over. */
function roll(d: Database) {
  const sub = d.subscription;
  let guard = 0;
  while (sub.status !== 'CANCELLED' && new Date(sub.currentPeriodEnd).getTime() <= Date.now() && guard++ < 36) {
    if (sub.cancelAtPeriodEnd) {
      sub.status = 'CANCELLED';
      break;
    }
    if (sub.status === 'TRIAL') sub.status = 'ACTIVE';
    const start = sub.currentPeriodEnd;
    const end = addPeriod(new Date(start), sub.cycle).toISOString();
    issueInvoice(d, sub, `${planById(sub.plan).name} plan · ${sub.cycle.toLowerCase()} renewal`, planPrice(sub.plan, sub.cycle), start, end, true);
    sub.currentPeriodStart = start;
    sub.currentPeriodEnd = end;
  }
}

// ---------------------------------------------------------------- API
export function getSubscription() {
  ctx();
  if (new Date(read().subscription.currentPeriodEnd).getTime() <= Date.now() && read().subscription.status !== 'CANCELLED') mutate(roll);
  const d = read();
  const plan = planById(d.subscription.plan);
  return { subscription: d.subscription, plan, usage: usage(d), features: plan.features };
}

export function listInvoices() {
  const c = ctx();
  requirePerm(c, 'billing:manage');
  return read().invoices;
}

/**
 * Upgrades take effect immediately; the unused part of the current period is credited
 * against the new invoice. Downgrades also apply immediately in the prototype – usage above
 * the new limits is kept, but nothing new can be added until it is back under the limit.
 */
export function changePlan(input: unknown) {
  const c = ctx();
  requirePerm(c, 'billing:manage');
  const v = validate(changePlanSchema, input);
  return mutate((d) => {
    const sub = d.subscription;
    if (sub.plan === v.plan && sub.cycle === v.cycle && sub.status !== 'CANCELLED') throw new ApiError(409, 'You are already on this plan.');
    const fromPlan = planById(sub.plan);
    const toPlan = planById(v.plan);
    const t = Date.now();
    const start = new Date(sub.currentPeriodStart).getTime();
    const end = new Date(sub.currentPeriodEnd).getTime();
    const remaining = sub.status === 'ACTIVE' && end > t ? (end - t) / (end - start) : 0;
    const credit = Math.round(planPrice(sub.plan, sub.cycle) * remaining);
    const price = planPrice(v.plan, v.cycle);
    const charge = Math.max(0, price - credit);
    const periodStart = new Date(t).toISOString();
    const periodEnd = addPeriod(new Date(t), v.cycle).toISOString();
    const isUpgrade = PLANS.indexOf(toPlan) > PLANS.indexOf(fromPlan);
    Object.assign(sub, { plan: v.plan, cycle: v.cycle, status: 'ACTIVE', currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, cancelAtPeriodEnd: false, trialEndsAt: undefined });
    const invoice = issueInvoice(
      d,
      sub,
      `${toPlan.name} plan · ${v.cycle.toLowerCase()}${credit > 0 ? ` (less ₹${Math.round(credit / 100).toLocaleString('en-IN')} credit for unused ${fromPlan.name} period)` : ''}`,
      charge,
      periodStart,
      periodEnd,
      true,
    );
    const u = usage(d);
    const overLimit = (Object.keys(u) as LimitKey[]).filter((k) => toPlan.limits[k] !== null && u[k] > toPlan.limits[k]!).map((k) => `${LIMIT_LABELS[k]}: using ${u[k]} of ${toPlan.limits[k]}`);
    audit(d, c.actor, 'PLAN_CHANGED', 'Subscription', undefined, `Plan changed from ${fromPlan.name} to ${toPlan.name} (${v.cycle.toLowerCase()}). Invoice ${invoice.number}.`, true);
    notify(d, 'ADMINS', isUpgrade ? `Upgraded to ${toPlan.name}` : `Plan changed to ${toPlan.name}`, `Invoice ${invoice.number} paid.`, '/billing');
    return { subscription: sub, invoice, overLimit, isUpgrade };
  });
}

/**
 * Plans are sold and activated by EstatePro (the owner console), so a company admin
 * requests a change; it appears as an enquiry for the owner to action.
 */
export function requestPlanChange(input: unknown) {
  const c = ctx();
  requirePerm(c, 'billing:manage');
  const v = validate(changePlanSchema, input);
  const d = read();
  if (d.subscription.plan === v.plan && d.subscription.cycle === v.cycle && d.subscription.status === 'ACTIVE') throw new ApiError(409, 'You are already on this plan.');
  const tenant = tenantRecord(currentTenantId());
  const pending = registry().enquiries.find((e) => e.tenantId === currentTenantId() && e.status === 'NEW');
  if (pending) throw new ApiError(409, `You already have a pending request for the ${planById(pending.plan).name} plan. Our team will contact you shortly.`);
  updateRegistry((r) => {
    r.enquiries.unshift({
      id: uid(),
      name: c.user.name,
      companyName: d.settings.companyName,
      email: c.user.email,
      mobile: tenant?.ownerMobile ?? d.settings.companyPhone?.replace(/\D/g, '').slice(-10) ?? '',
      city: tenant?.city,
      plan: v.plan,
      cycle: v.cycle,
      message: `Existing customer – change from ${planById(d.subscription.plan).name} (${d.subscription.cycle.toLowerCase()}) to ${planById(v.plan).name} (${v.cycle.toLowerCase()}).`,
      status: 'NEW',
      createdAt: new Date().toISOString(),
      tenantId: currentTenantId(),
    });
  });
  mutate((x) => audit(x, c.actor, 'PLAN_CHANGE_REQUESTED', 'Subscription', undefined, `Requested ${planById(v.plan).name} (${v.cycle.toLowerCase()}).`));
  return { requested: v.plan };
}

export function pendingPlanRequest() {
  ctx();
  const e = registry().enquiries.find((x) => x.tenantId === currentTenantId() && x.status === 'NEW');
  return e ? { plan: e.plan, cycle: e.cycle, createdAt: e.createdAt } : null;
}

export function cancelSubscription() {
  const c = ctx();
  requirePerm(c, 'billing:manage');
  return mutate((d) => {
    if (d.subscription.status === 'CANCELLED') throw new ApiError(409, 'The subscription is already cancelled.');
    d.subscription.cancelAtPeriodEnd = true;
    audit(d, c.actor, 'SUBSCRIPTION_CANCELLED', 'Subscription', undefined, `Subscription set to end on ${d.subscription.currentPeriodEnd.slice(0, 10)}.`);
    return d.subscription;
  });
}

export function resumeSubscription() {
  const c = ctx();
  requirePerm(c, 'billing:manage');
  return mutate((d) => {
    const sub = d.subscription;
    if (sub.status === 'CANCELLED') {
      const t = new Date(now());
      Object.assign(sub, { status: 'ACTIVE', cancelAtPeriodEnd: false, currentPeriodStart: t.toISOString(), currentPeriodEnd: addPeriod(t, sub.cycle).toISOString() });
      issueInvoice(d, sub, `${planById(sub.plan).name} plan · reactivation`, planPrice(sub.plan, sub.cycle), sub.currentPeriodStart, sub.currentPeriodEnd, true);
    } else sub.cancelAtPeriodEnd = false;
    audit(d, c.actor, 'SUBSCRIPTION_RESUMED', 'Subscription', undefined, 'Subscription auto-renewal turned back on.');
    return sub;
  });
}

export function payInvoice(id: string) {
  const c = ctx();
  requirePerm(c, 'billing:manage');
  return mutate((d) => {
    const inv = d.invoices.find((i) => i.id === id);
    if (!inv) throw new ApiError(404, 'Invoice not found.');
    if (inv.status !== 'DUE') throw new ApiError(409, 'This invoice is not due.');
    Object.assign(inv, { status: 'PAID', paidAt: now(), paymentReference: `PAY_${Math.random().toString(36).slice(2, 12).toUpperCase()}` });
    if (d.subscription.status === 'PAST_DUE') d.subscription.status = 'ACTIVE';
    audit(d, c.actor, 'INVOICE_PAID', 'Invoice', inv.id, `Invoice ${inv.number} paid.`, true);
    return inv;
  });
}
