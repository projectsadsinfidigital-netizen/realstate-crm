/**
 * Subscription access policy (step 7 of the tenant workflow).
 *
 *  FULL       – trial running, paid period running, or inside the grace period
 *  READ_ONLY  – no subscription, trial over, period + grace over, EXPIRED, SUSPENDED
 *
 * Data is never deleted; a lapsed company can still read its records and renew.
 * Grace length comes from platform settings (graceDays); `graceEndsAt` (set by the
 * lifecycle job) takes precedence when present.
 */
import type { SubscriptionSummary } from '@rems/shared-types';
import type { SubscriptionStatus } from '../../generated/prisma/enums.js';

export interface SubscriptionSnapshot {
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
  trialEndsAt: Date | null;
  graceEndsAt: Date | null;
  plan: { code: string; name: string };
}

const DAY = 86_400_000;
const after = (d: Date | null, now: Date) => d !== null && d.getTime() > now.getTime();

export function graceEnd(sub: Pick<SubscriptionSnapshot, 'currentPeriodEnd' | 'graceEndsAt'>, graceDays: number) {
  return sub.graceEndsAt ?? new Date(sub.currentPeriodEnd.getTime() + graceDays * DAY);
}

export function hasFullAccess(sub: SubscriptionSnapshot | null, now = new Date(), graceDays = 0): boolean {
  if (!sub) return false;
  switch (sub.status) {
    case 'TRIAL':
      return after(sub.trialEndsAt ?? sub.currentPeriodEnd, now);
    case 'ACTIVE':
    case 'PAST_DUE':
      return after(sub.currentPeriodEnd, now) || after(graceEnd(sub, graceDays), now);
    case 'CANCELLED':
      // Already paid until the end of the period; no grace after a cancellation.
      return after(sub.currentPeriodEnd, now);
    case 'EXPIRED':
    case 'SUSPENDED':
      return false;
  }
}

export function summarize(sub: SubscriptionSnapshot | null, now = new Date(), graceDays = 0): SubscriptionSummary {
  return {
    status: sub?.status ?? null,
    planCode: sub?.plan.code ?? null,
    planName: sub?.plan.name ?? null,
    currentPeriodEnd: sub?.currentPeriodEnd.toISOString() ?? null,
    access: hasFullAccess(sub, now, graceDays) ? 'FULL' : 'READ_ONLY',
  };
}
