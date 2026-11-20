/**
 * Subscription billing lifecycle.
 *
 *  checkout          → SubscriptionPayment (CREATED) with GST computed by the server
 *  provider event    → idempotent (payment_webhook_events unique per provider+event)
 *     SUCCESS        → NEW / PLAN_CHANGE: new subscription row starting now
 *                      RENEWAL (same plan + cycle, still ACTIVE/PAST_DUE): period extended
 *                      from the current period end (or now if that has passed)
 *     FAILED         → payment FAILED, subscription untouched
 *  cancel            → CANCELLED; access continues until the paid period ends
 *  lifecycle job     → TRIAL→EXPIRED, ACTIVE→PAST_DUE (grace), PAST_DUE→EXPIRED
 *
 * Monthly = 1 calendar month, annual = 12 calendar months.
 * Plan changes start a new full period immediately; unused time is NOT credited
 * (proration has not been decided – see docs/payment-workflow.md).
 * The client never supplies prices, tax or payment status.
 */
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { gstBreakdown, type BillingCycle } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { getSettings, readSettings } from '../../shared/platform-settings.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { paymentInclude, subInclude, toPaymentDto } from './mappers.js';
import { clearAuthCache } from '../../shared/auth-cache.js';

const DAY = 86_400_000;

export function addMonths(d: Date, months: number) {
  const x = new Date(d);
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + months);
  // Clamp (31 Jan + 1 month → 28/29 Feb).
  const lastDay = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, lastDay));
  return x;
}

export const cycleMonths = (c: BillingCycle) => (c === 'ANNUAL' ? 12 : 1);

export async function latestSubscription(tx: Tx, companyId: string) {
  return tx.subscription.findFirst({ where: { companyId }, orderBy: { createdAt: 'desc' }, include: subInclude });
}

// ------------------------------------------------------------------ checkout

export async function checkout(req: Request, companyId: string, planCode: string, billingCycle: BillingCycle) {
  const settings = await getSettings();
  return db.tenant(companyId, async (tx) => {
    const plan = await tx.plan.findUnique({ where: { code: planCode } });
    if (!plan || plan.status !== 'ACTIVE') throw badRequest('This plan is not available.');

    const price = (billingCycle === 'ANNUAL' ? plan.annualPrice : plan.monthlyPrice).toFixed(2);
    const rate = settings.gstEnabled ? settings.gstRatePercent : '0';
    const money = gstBreakdown(price, rate, settings.gstInclusive);

    const current = await latestSubscription(tx, companyId);
    const running = current && ['ACTIVE', 'PAST_DUE'].includes(current.status);
    const purpose =
      running && current.planId === plan.id && current.billingCycle === billingCycle
        ? 'RENEWAL'
        : running
          ? 'PLAN_CHANGE'
          : 'NEW';

    const payment = await tx.subscriptionPayment.create({
      data: {
        companyId,
        planId: plan.id,
        billingCycle,
        purpose,
        gstRate: new Prisma.Decimal(rate),
        gstInclusive: settings.gstInclusive,
        amount: new Prisma.Decimal(money.amount),
        taxAmount: new Prisma.Decimal(money.taxAmount),
        totalAmount: new Prisma.Decimal(money.totalAmount),
        status: 'CREATED',
        provider: 'MOCK',
        providerOrderId: `mock_order_${randomUUID()}`,
      },
      include: paymentInclude,
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'SUBSCRIPTION_CHECKOUT',
      entityType: 'SubscriptionPayment',
      entityId: payment.id,
      metadata: { planCode, billingCycle, purpose, total: money.totalAmount },
    });
    return toPaymentDto(payment);
  });
}

// ------------------------------------------------------------------ provider events

export interface ProviderEvent {
  provider: 'MOCK';
  eventId: string;
  eventType: 'payment.captured' | 'payment.failed';
  paymentId: string;
  providerPaymentId?: string;
  failureReason?: string;
  payload: Prisma.InputJsonValue;
}

/**
 * Applies a payment provider event exactly once. Returns { duplicate: true } for a replay.
 * Runs in system mode: provider callbacks are not user requests.
 */
export async function processProviderEvent(event: ProviderEvent, now = new Date()) {
  return db.system(async (tx) => {
    const inserted = await tx.paymentWebhookEvent.createMany({
      data: [
        {
          provider: event.provider,
          eventId: event.eventId,
          eventType: event.eventType,
          payload: event.payload,
          signatureValid: true,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return { duplicate: true as const, status: null };

    // Lock the payment row so two different events for it cannot race.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM subscription_payments WHERE id = ${event.paymentId}::uuid FOR UPDATE`;
    if (!locked.length) throw notFound('Payment');
    const payment = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: event.paymentId } });

    let status = payment.status;
    if (payment.status === 'CREATED' || payment.status === 'PENDING') {
      if (event.eventType === 'payment.failed') {
        await tx.subscriptionPayment.update({
          where: { id: payment.id },
          data: { status: 'FAILED', failureReason: event.failureReason ?? 'Payment failed' },
        });
        status = 'FAILED';
      } else {
        await activate(tx, payment, event.providerPaymentId ?? `mock_pay_${randomUUID()}`, now);
        status = 'SUCCESS';
      }
    }
    await tx.paymentWebhookEvent.updateMany({
      where: { provider: event.provider, eventId: event.eventId },
      data: { processedAt: now },
    });
    return { duplicate: false as const, status };
  });
}

async function activate(
  tx: Tx,
  payment: Prisma.SubscriptionPaymentGetPayload<object>,
  providerPaymentId: string,
  now: Date,
) {
  const months = cycleMonths(payment.billingCycle);
  const current = await tx.subscription.findFirst({
    where: { companyId: payment.companyId },
    orderBy: { createdAt: 'desc' },
  });

  const isRenewal =
    current &&
    ['ACTIVE', 'PAST_DUE'].includes(current.status) &&
    current.planId === payment.planId &&
    current.billingCycle === payment.billingCycle;

  let subscriptionId: string;
  let periodStart: Date;
  let periodEnd: Date;

  if (isRenewal) {
    periodStart = current.currentPeriodEnd > now ? current.currentPeriodEnd : now;
    periodEnd = addMonths(periodStart, months);
    await tx.subscription.update({
      where: { id: current.id },
      data: {
        status: 'ACTIVE',
        currentPeriodEnd: periodEnd,
        graceEndsAt: null,
        priceSnapshot: payment.amount,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      },
    });
    subscriptionId = current.id;
  } else {
    if (current && ['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(current.status)) {
      // Superseded by the new plan / paid subscription.
      await tx.subscription.update({ where: { id: current.id }, data: { status: 'CANCELLED', cancelledAt: now } });
    }
    periodStart = now;
    periodEnd = addMonths(now, months);
    const created = await tx.subscription.create({
      data: {
        companyId: payment.companyId,
        planId: payment.planId,
        status: 'ACTIVE',
        billingCycle: payment.billingCycle,
        priceSnapshot: payment.amount,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
      },
    });
    subscriptionId = created.id;
  }

  const seq = await tx.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('invoice_number_seq')`;
  const invoiceNumber = `INV-${now.getUTCFullYear()}-${String(seq[0]!.nextval).padStart(6, '0')}`;

  await tx.subscriptionPayment.update({
    where: { id: payment.id },
    data: { status: 'SUCCESS', paidAt: now, providerPaymentId, subscriptionId, invoiceNumber, periodStart, periodEnd },
  });
  await tx.auditLog.create({
    data: {
      companyId: payment.companyId,
      action: 'SUBSCRIPTION_ACTIVATED',
      entityType: 'Subscription',
      entityId: subscriptionId,
      metadata: { paymentId: payment.id, purpose: payment.purpose, periodEnd: periodEnd.toISOString(), invoiceNumber },
    },
  });
}

// ------------------------------------------------------------------ cancel

export async function cancelSubscription(req: Request, companyId: string, subscriptionId: string, now = new Date()) {
  return db.tenant(companyId, async (tx) => {
    const sub = await tx.subscription.findFirst({ where: { id: subscriptionId, companyId } });
    if (!sub) throw notFound('Subscription');
    const latest = await latestSubscription(tx, companyId);
    if (latest?.id !== sub.id) throw new AppError(409, 'NOT_CURRENT', 'Only the current subscription can be cancelled.');
    if (!['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(sub.status)) {
      throw new AppError(409, 'NOT_CANCELLABLE', `A ${sub.status.toLowerCase()} subscription cannot be cancelled.`);
    }
    const updated = await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: now,
        cancelAtPeriodEnd: true,
        // A cancelled trial ends at the trial end; a past-due one ends now.
        currentPeriodEnd: sub.status === 'PAST_DUE' ? now : sub.currentPeriodEnd,
      },
      include: subInclude,
    });
    await writeAudit(tx, req, { companyId, action: 'SUBSCRIPTION_CANCELLED', entityType: 'Subscription', entityId: sub.id });
    return updated;
  });
}

// ------------------------------------------------------------------ lifecycle job

export interface LifecycleResult {
  trialsExpired: number;
  movedToPastDue: number;
  expired: number;
}

/** Idempotent; safe to run as often as needed. Only the latest subscription per company is evaluated. */
export async function runSubscriptionLifecycle(now = new Date()): Promise<LifecycleResult> {
  const result = await lifecycleTx(now);
  // Access (full / read-only) may have changed: drop cached subscription data.
  if (result.trialsExpired || result.movedToPastDue || result.expired) clearAuthCache();
  return result;
}

async function lifecycleTx(now: Date): Promise<LifecycleResult> {
  return db.system(async (tx) => {
    const settings = await readSettings(tx);
    const latest = await tx.subscription.findMany({
      // Companies provided by a reseller are billed by the reseller – their own (old) platform
      // subscription no longer expires them or sends renewal notices.
      where: { company: { resellerLinks: { none: { detachedAt: null } } } },
      distinct: ['companyId'],
      orderBy: [{ companyId: 'asc' }, { createdAt: 'desc' }],
    });
    const result: LifecycleResult = { trialsExpired: 0, movedToPastDue: 0, expired: 0 };

    for (const s of latest) {
      let next: { status: 'EXPIRED' | 'PAST_DUE'; graceEndsAt?: Date } | null = null;
      if (s.status === 'TRIAL' && (s.trialEndsAt ?? s.currentPeriodEnd) <= now) {
        next = { status: 'EXPIRED' };
        result.trialsExpired++;
      } else if (s.status === 'ACTIVE' && s.currentPeriodEnd <= now) {
        const graceEndsAt = new Date(s.currentPeriodEnd.getTime() + settings.graceDays * DAY);
        if (graceEndsAt > now) {
          next = { status: 'PAST_DUE', graceEndsAt };
          result.movedToPastDue++;
        } else {
          next = { status: 'EXPIRED', graceEndsAt };
          result.expired++;
        }
      } else if (s.status === 'PAST_DUE' && (s.graceEndsAt ?? s.currentPeriodEnd) <= now) {
        next = { status: 'EXPIRED' };
        result.expired++;
      }
      if (!next) continue;

      await tx.subscription.update({ where: { id: s.id }, data: next });
      await tx.auditLog.create({
        data: { companyId: s.companyId, action: `SUBSCRIPTION_${next.status}`, entityType: 'Subscription', entityId: s.id },
      });
      const admins = await tx.user.findMany({
        where: { companyId: s.companyId, status: 'ACTIVE', userRoles: { some: { role: { key: { in: ['OWNER', 'COMPANY_ADMIN'] } } } } },
        select: { id: true },
      });
      const message =
        next.status === 'PAST_DUE'
          ? `Your subscription period has ended. Renew before ${next.graceEndsAt!.toDateString()} to avoid read-only mode.`
          : 'Your subscription has expired. Your data is safe but read-only until you renew.';
      if (admins.length) {
        await tx.notification.createMany({
          data: admins.map((a) => ({
            companyId: s.companyId,
            userId: a.id,
            type: 'SUBSCRIPTION_EXPIRY',
            title: next.status === 'PAST_DUE' ? 'Subscription payment due' : 'Subscription expired',
            message,
          })),
        });
      }
    }
    return result;
  });
}
