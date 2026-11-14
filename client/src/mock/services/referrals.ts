/**
 * Referral program: anyone (an existing customer or an outside person) refers a prospect.
 * The prospect becomes a lead with source REFERRAL. When that lead is converted and the
 * customer's booking is APPROVED, the referral converts and a reward is calculated from
 * the active referral rule (snapshot – later rule changes never alter it). Rewards then go
 * through approval and payout, like broker commission.
 */
import { formatINR, pctUnitsToString, applyPct, toPaise, toPctUnits } from '@/lib/money';
import { REFERRAL_STATUSES, referralDecisionSchema, referralPaySchema, referralSchema, referralSettingsSchema } from '@estatepro/shared';
import { z } from 'zod';
import { ApiError, audit, logActivity, mutate, nextCode, notify, now, read, uid, type Actor } from '../db';
import { ctx, requirePerm, type Ctx } from '../session';
import type { Booking, Database, Referral, ReferralSettings } from '../types';
import { requireFeature } from './billing';
import { canSeeLead, insertLead } from './leads';
import { lookups, matches, notFound, paginate, validate } from './common';

export function rewardRuleText(s: ReferralSettings) {
  return s.mode === 'PERCENT' ? `${pctUnitsToString(s.pctUnits)}% of plot price` : `Fixed ${formatINR(s.fixedPaise)}`;
}

function canSeeReferral(c: Ctx, d: Database, r: Referral) {
  if (c.isAdmin) return true;
  if (c.customer) return r.referrerCustomerId === c.customer.id;
  if (r.createdById === c.user.id) return true;
  const lead = d.leads.find((l) => l.id === r.leadId);
  return !!lead && canSeeLead(c, lead);
}

// ---------------------------------------------------------------- engine hooks (called inside booking transactions)
export function onBookingApproved(d: Database, booking: Booking, actor: Actor) {
  const s = d.referralSettings;
  if (!s.enabled) return;
  const lead = d.leads.find((l) => l.convertedCustomerId === booking.customerId && l.referralId);
  const ref = lead ? d.referrals.find((r) => r.id === lead.referralId && r.status === 'PENDING') : undefined;
  if (!ref || !lead) return;
  const reward = s.mode === 'PERCENT' ? applyPct(booking.plotPricePaise, s.pctUnits) : s.fixedPaise;
  Object.assign(ref, {
    status: s.requiresApproval ? 'CONVERTED' : 'APPROVED',
    bookingId: booking.id,
    rewardPaise: reward,
    rewardRule: rewardRuleText(s),
    convertedAt: now(),
    ...(s.requiresApproval ? {} : { decidedAt: now(), decidedBy: 'Auto-approved' }),
  });
  logActivity(d, actor, 'LEAD', lead.id, 'SYSTEM', `Referral ${ref.code} converted – reward ${formatINR(reward)} for ${ref.referrerName}.`);
  audit(d, actor, 'REFERRAL_CONVERTED', 'Referral', ref.id, `Referral ${ref.code} converted on booking ${booking.code}. Reward ${formatINR(reward)} (${ref.rewardRule}).`, true);
  notify(d, 'ADMINS', 'Referral reward earned', `${ref.referrerName} earned ${formatINR(reward)} for referring ${lead.fullName}.`, '/referrals');
  if (ref.referrerCustomerId) {
    const u = d.users.find((x) => x.customerId === ref.referrerCustomerId);
    if (u) notify(d, u.id, 'You earned a referral reward', `${lead.fullName} booked a plot. Reward: ${formatINR(reward)}.`, '/portal');
  }
}

export function onBookingCancelled(d: Database, booking: Booking, actor: Actor) {
  for (const r of d.referrals)
    if (r.bookingId === booking.id && (r.status === 'CONVERTED' || r.status === 'APPROVED')) {
      r.status = 'LOST';
      r.remarks = `Booking ${booking.code} cancelled before payout`;
      audit(d, actor, 'REFERRAL_VOIDED', 'Referral', r.id, `Referral ${r.code} voided – booking ${booking.code} cancelled.`, true);
    }
}

// ---------------------------------------------------------------- queries
const listQuery = z.object({
  status: z.enum(REFERRAL_STATUSES).optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

function decorate(d: Database, r: Referral) {
  const L = lookups(d);
  const lead = d.leads.find((l) => l.id === r.leadId);
  const booking = r.bookingId ? L.booking.get(r.bookingId) : undefined;
  return {
    ...r,
    leadName: lead?.fullName ?? '—',
    leadCode: lead?.code,
    leadStage: lead?.stage,
    bookingCode: booking?.code,
    plotNumber: booking ? L.plot.get(booking.plotId)?.plotNumber : undefined,
    projectName: booking ? L.project.get(booking.projectId)?.name : lead?.interestedProjectId ? L.project.get(lead.interestedProjectId)?.name : undefined,
  };
}

export function listReferrals(query: unknown = {}) {
  const c = ctx();
  if (!c.customer) requirePerm(c, 'referrals:read');
  const q = validate(listQuery, query);
  const d = read();
  const visible = d.referrals.filter((r) => canSeeReferral(c, d, r));
  const rows = visible
    .filter((r) => !q.status || r.status === q.status)
    .map((r) => decorate(d, r))
    .filter((r) => matches(q.search, r.code, r.referrerName, r.referrerMobile, r.leadName))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sum = (s: Referral['status'][]) => visible.filter((r) => s.includes(r.status)).reduce((t, r) => t + (r.rewardPaise ?? 0), 0);
  return {
    ...paginate(rows, q.page, q.pageSize),
    summary: {
      total: visible.length,
      pending: visible.filter((r) => r.status === 'PENDING').length,
      converted: visible.filter((r) => ['CONVERTED', 'APPROVED', 'PAID'].includes(r.status)).length,
      awaitingApprovalPaise: sum(['CONVERTED']),
      payablePaise: sum(['APPROVED']),
      paidPaise: sum(['PAID']),
      conversionPct: visible.length ? Math.round((visible.filter((r) => ['CONVERTED', 'APPROVED', 'PAID'].includes(r.status)).length / visible.length) * 100) : 0,
    },
    settings: { ...d.referralSettings, ruleText: rewardRuleText(d.referralSettings) },
  };
}

/** Top referrers – used on the referrals page leaderboard. */
export function topReferrers() {
  const c = ctx();
  requirePerm(c, 'referrals:read');
  const d = read();
  const by = new Map<string, { name: string; mobile: string; type: string; referrals: number; converted: number; earnedPaise: number }>();
  for (const r of d.referrals.filter((x) => canSeeReferral(c, d, x))) {
    const k = r.referrerCustomerId ?? r.referrerMobile;
    const e = by.get(k) ?? { name: r.referrerName, mobile: r.referrerMobile, type: r.referrerType, referrals: 0, converted: 0, earnedPaise: 0 };
    e.referrals++;
    if (['CONVERTED', 'APPROVED', 'PAID'].includes(r.status)) {
      e.converted++;
      e.earnedPaise += r.rewardPaise ?? 0;
    }
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => b.converted - a.converted || b.referrals - a.referrals).slice(0, 8);
}

// ---------------------------------------------------------------- commands
export function createReferral(input: unknown) {
  const c = ctx();
  if (!c.customer) requirePerm(c, 'referrals:write');
  // Customers refer from their portal: the referrer is always themselves.
  const raw = c.customer ? { ...(input as object), referrerType: 'CUSTOMER', referrerCustomerId: c.customer.id } : input;
  const v = validate(referralSchema, raw);
  return mutate((d) => {
    requireFeature(d, 'referrals');
    if (!d.referralSettings.enabled) throw new ApiError(409, 'The referral program is currently switched off.');
    let referrerName = v.referrerName ?? '';
    let referrerMobile = v.referrerMobile ?? '';
    let assignTo: string | undefined;
    if (v.referrerType === 'CUSTOMER') {
      const cu = d.customers.find((x) => x.id === v.referrerCustomerId) ?? notFound('Referring customer');
      referrerName = cu.fullName;
      referrerMobile = cu.mobile;
      assignTo = cu.assignedBrokerId;
    }
    if (referrerMobile === v.leadMobile) throw new ApiError(422, 'A person cannot refer themselves.', { leadMobile: 'Same as the referrer’s mobile' });
    const id = uid();
    const lead = insertLead(
      d,
      c,
      { fullName: v.leadName, mobile: v.leadMobile, email: v.leadEmail, source: 'REFERRAL', temperature: 'WARM', interestedProjectId: v.interestedProjectId, requirement: v.notes, assignedBrokerId: c.isAdmin ? assignTo : undefined, budgetMin: undefined, budgetMax: undefined, preferredLocation: undefined },
      { referralId: id, ...(c.customer && assignTo ? { assignedBrokerId: assignTo } : {}) },
    );
    const ref: Referral = {
      id,
      code: nextCode(d, 'REF', 4),
      referrerType: v.referrerType,
      referrerCustomerId: v.referrerType === 'CUSTOMER' ? v.referrerCustomerId : undefined,
      referrerName,
      referrerMobile,
      leadId: lead.id,
      status: 'PENDING',
      notes: v.notes,
      createdById: c.user.id,
      createdAt: now(),
    };
    d.referrals.push(ref);
    logActivity(d, c.actor, 'LEAD', lead.id, 'SYSTEM', `Referred by ${referrerName} (${ref.code}).`);
    if (ref.referrerCustomerId) logActivity(d, c.actor, 'CUSTOMER', ref.referrerCustomerId, 'NOTE', `Referred ${lead.fullName} (${ref.code}).`);
    audit(d, c.actor, 'REFERRAL_CREATED', 'Referral', ref.id, `${referrerName} referred ${lead.fullName} (${ref.code}).`);
    return { referral: ref, lead };
  });
}

export function updateReferralSettings(input: unknown) {
  const c = ctx();
  requirePerm(c, 'referrals:approve');
  const v = validate(referralSettingsSchema, input);
  return mutate((d) => {
    requireFeature(d, 'referrals');
    d.referralSettings = {
      enabled: v.enabled,
      mode: v.mode,
      pctUnits: v.percent ? toPctUnits(v.percent) : d.referralSettings.pctUnits,
      fixedPaise: v.fixedAmount ? toPaise(v.fixedAmount) : d.referralSettings.fixedPaise,
      requiresApproval: v.requiresApproval,
    };
    audit(d, c.actor, 'REFERRAL_RULE_UPDATED', 'ReferralSettings', undefined, `Referral reward set to ${rewardRuleText(d.referralSettings)}${v.enabled ? '' : ' (program off)'}. Existing rewards are unchanged.`, true);
    return d.referralSettings;
  });
}

export function decideReferrals(input: unknown) {
  const c = ctx();
  requirePerm(c, 'referrals:approve');
  const v = validate(referralDecisionSchema, input);
  return mutate((d) => {
    let n = 0;
    for (const id of v.ids) {
      const r = d.referrals.find((x) => x.id === id);
      if (!r || r.status !== 'CONVERTED') continue;
      r.status = v.decision === 'APPROVED' ? 'APPROVED' : 'LOST';
      r.decidedAt = now();
      r.decidedBy = c.actor.name;
      r.remarks = v.remarks ?? (v.decision === 'REJECTED' ? 'Reward rejected' : undefined);
      n++;
    }
    if (!n) throw new ApiError(409, 'None of the selected referrals are awaiting approval.');
    audit(d, c.actor, v.decision === 'APPROVED' ? 'REFERRAL_APPROVED' : 'REFERRAL_REJECTED', 'Referral', undefined, `${n} referral reward(s) ${v.decision.toLowerCase()}.`, true);
    return { updated: n };
  });
}

export function payReferrals(input: unknown) {
  const c = ctx();
  requirePerm(c, 'referrals:approve');
  const v = validate(referralPaySchema, input);
  return mutate((d) => {
    let n = 0;
    let total = 0;
    for (const id of v.ids) {
      const r = d.referrals.find((x) => x.id === id);
      if (!r || r.status !== 'APPROVED') continue;
      r.status = 'PAID';
      r.paidAt = now();
      r.payoutReference = v.payoutReference;
      total += r.rewardPaise ?? 0;
      n++;
      if (r.referrerCustomerId) {
        const u = d.users.find((x) => x.customerId === r.referrerCustomerId);
        if (u) notify(d, u.id, 'Referral reward paid', `${formatINR(r.rewardPaise ?? 0)} paid · ref ${v.payoutReference}.`, '/portal');
      }
    }
    if (!n) throw new ApiError(409, 'Only approved rewards can be paid.');
    audit(d, c.actor, 'REFERRAL_PAID', 'Referral', undefined, `${n} referral reward(s) paid, total ${formatINR(total)} (ref ${v.payoutReference}).`, true);
    return { paid: n, totalPaise: total };
  });
}
