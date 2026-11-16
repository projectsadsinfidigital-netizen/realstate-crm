import { describe, expect, it } from 'vitest';
import { hasFullAccess, summarize, type SubscriptionSnapshot } from './access.js';

const now = new Date('2026-06-15T00:00:00Z');
const past = new Date('2026-06-01T00:00:00Z');
const future = new Date('2026-07-01T00:00:00Z');
const plan = { code: 'BASIC', name: 'Basic' };

const sub = (over: Partial<SubscriptionSnapshot>): SubscriptionSnapshot => ({
  status: 'ACTIVE',
  currentPeriodEnd: future,
  trialEndsAt: null,
  graceEndsAt: null,
  plan,
  ...over,
});

describe('subscription access policy', () => {
  it.each([
    ['no subscription', null, false],
    ['trial running', sub({ status: 'TRIAL', trialEndsAt: future }), true],
    ['trial over', sub({ status: 'TRIAL', trialEndsAt: past }), false],
    ['active in period', sub({ status: 'ACTIVE' }), true],
    ['active, period over, no grace', sub({ status: 'ACTIVE', currentPeriodEnd: past }), false],
    ['active, period over, in grace', sub({ status: 'ACTIVE', currentPeriodEnd: past, graceEndsAt: future }), true],
    ['past due in grace', sub({ status: 'PAST_DUE', currentPeriodEnd: past, graceEndsAt: future }), true],
    ['past due after grace', sub({ status: 'PAST_DUE', currentPeriodEnd: past, graceEndsAt: past }), false],
    ['active, period just over, default grace days apply', sub({ status: 'ACTIVE', currentPeriodEnd: new Date('2026-06-12T00:00:00Z') }), true, 7],
    ['active, period over longer than grace days', sub({ status: 'ACTIVE', currentPeriodEnd: past }), false, 7],
    ['cancelled, paid period running', sub({ status: 'CANCELLED' }), true],
    ['cancelled, period over', sub({ status: 'CANCELLED', currentPeriodEnd: past }), false],
    ['expired', sub({ status: 'EXPIRED' }), false],
    ['suspended', sub({ status: 'SUSPENDED' }), false],
  ] as [string, SubscriptionSnapshot | null, boolean, number?][])('%s', (_label, s, expected, graceDays = 0) => {
    expect(hasFullAccess(s, now, graceDays)).toBe(expected);
  });

  it('summarize exposes READ_ONLY for lapsed subscriptions', () => {
    expect(summarize(sub({ status: 'EXPIRED' }), now)).toMatchObject({ status: 'EXPIRED', access: 'READ_ONLY', planCode: 'BASIC' });
    expect(summarize(null, now)).toMatchObject({ status: null, access: 'READ_ONLY' });
  });
});
