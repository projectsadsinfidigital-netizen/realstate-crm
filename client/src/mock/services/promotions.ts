import { promotionDecisionSchema, promotionRuleSchema, type BrokerLevel } from '@estatepro/shared';
import { toPaise } from '@/lib/money';
import { ApiError, audit, mutate, now, read } from '../db';
import { applyPromotion, evaluatePromotion, nextLevel, promotionMetrics } from '../engine';
import { ctx, requirePerm } from '../session';
import type { Database, PromotionRule } from '../types';
import { lookups, notFound, validate } from './common';

export function progressFor(d: Database, brokerId: string) {
  const b = d.brokers.find((x) => x.id === brokerId)!;
  const target = b.role === 'BROKER' ? nextLevel(b.level) : null;
  const rule = target ? d.promotionRules.find((r) => r.targetLevel === target) : undefined;
  const m = promotionMetrics(d, brokerId);
  const pct = (have: number, need: number) => (need <= 0 ? 100 : Math.min(100, Math.round((have / need) * 100)));
  const criteria =
    rule && rule.isActive
      ? [
          { key: 'personal', label: 'Personal sales', have: m.personalSalesPaise, need: rule.personalSalesTargetPaise, money: true, pct: pct(m.personalSalesPaise, rule.personalSalesTargetPaise) },
          { key: 'team', label: 'Team sales', have: m.teamSalesPaise, need: rule.teamSalesTargetPaise, money: true, pct: pct(m.teamSalesPaise, rule.teamSalesTargetPaise) },
          { key: 'members', label: 'Active direct team members', have: m.teamMembers, need: rule.minTeamMembers, money: false, pct: pct(m.teamMembers, rule.minTeamMembers) },
          { key: 'tx', label: 'Qualifying transactions', have: m.qualifyingTransactions, need: rule.minQualifyingTransactions, money: false, pct: pct(m.qualifyingTransactions, rule.minQualifyingTransactions) },
        ]
      : [];
  const overall = criteria.length ? Math.round(criteria.reduce((s, c) => s + c.pct, 0) / criteria.length) : 0;
  const eligible = criteria.length > 0 && criteria.every((c) => c.have >= c.need);
  const pending = d.promotionRequests.find((r) => r.brokerId === brokerId && r.status === 'PENDING');
  let state: 'TOP_LEVEL' | 'NOT_CONFIGURED' | 'IN_PROGRESS' | 'ELIGIBLE' | 'AWAITING_APPROVAL' | 'NOT_APPLICABLE';
  if (b.role !== 'BROKER') state = 'NOT_APPLICABLE';
  else if (!target) state = 'TOP_LEVEL';
  else if (!rule || !rule.isActive) state = 'NOT_CONFIGURED';
  else if (pending) state = 'AWAITING_APPROVAL';
  else if (eligible) state = 'ELIGIBLE';
  else state = 'IN_PROGRESS';
  return { brokerId, currentLevel: b.level, nextLevel: target, rule, metrics: m, criteria, overall, eligible, state, pendingRequestId: pending?.id };
}
export type PromotionProgress = ReturnType<typeof progressFor>;

export function promotionOverview() {
  const c = ctx();
  requirePerm(c, 'promotions:read');
  const d = read();
  const L = lookups(d);
  const brokers = c.isAdmin ? d.brokers.filter((b) => b.role === 'BROKER') : c.broker ? [c.broker] : [];
  const rows = brokers.map((b) => ({ broker: b, sponsorName: b.sponsorId ? L.broker.get(b.sponsorId)?.fullName : undefined, ...progressFor(d, b.id) }));
  const requests = d.promotionRequests
    .filter((r) => c.isAdmin || r.brokerId === c.broker?.id)
    .map((r) => ({ ...r, brokerName: L.broker.get(r.brokerId)?.fullName ?? '—', brokerCode: L.broker.get(r.brokerId)?.code }));
  const history = d.promotionHistory
    .filter((h) => c.isAdmin || h.brokerId === c.broker?.id)
    .map((h) => ({ ...h, brokerName: L.broker.get(h.brokerId)?.fullName ?? '—', brokerCode: L.broker.get(h.brokerId)?.code }));
  return { rules: d.promotionRules, rows, requests, history };
}

export function myPromotionProgress() {
  const c = ctx();
  if (!c.broker) throw new ApiError(403, 'Only brokers have promotion progress.');
  return progressFor(read(), c.broker.id);
}

export function savePromotionRule(input: unknown) {
  const c = ctx();
  requirePerm(c, 'promotions:configure');
  const v = validate(promotionRuleSchema, input);
  return mutate((d) => {
    const rule: PromotionRule = {
      targetLevel: v.targetLevel,
      personalSalesTargetPaise: toPaise(v.personalSalesTarget),
      teamSalesTargetPaise: toPaise(v.teamSalesTarget),
      minTeamMembers: v.minTeamMembers,
      minQualifyingTransactions: v.minQualifyingTransactions,
      requiresApproval: v.requiresApproval,
      isActive: v.isActive,
      updatedAt: now(),
      updatedBy: c.actor.name,
    };
    const i = d.promotionRules.findIndex((r) => r.targetLevel === v.targetLevel);
    if (i >= 0) d.promotionRules[i] = rule;
    else d.promotionRules.push(rule);
    audit(d, c.actor, 'PROMOTION_RULE_UPDATED', 'PromotionRule', v.targetLevel, `Updated ${v.targetLevel} promotion criteria (${v.isActive ? 'active' : 'inactive'}, ${v.requiresApproval ? 'admin approval' : 'automatic'}).`);
    return rule;
  });
}

export function runPromotionEvaluation() {
  const c = ctx();
  requirePerm(c, 'promotions:approve');
  return mutate((d) => {
    let promoted = 0;
    let requested = 0;
    // P1 → P2 first so a newly promoted P2 can be evaluated for P3 next run.
    for (const b of d.brokers.filter((x) => x.role === 'BROKER' && x.isActive)) {
      const r = evaluatePromotion(d, b.id, c.actor);
      if (r === 'PROMOTED') promoted++;
      if (r === 'REQUESTED') requested++;
    }
    audit(d, c.actor, 'PROMOTION_EVALUATION', 'PromotionRule', undefined, `Promotion evaluation run: ${promoted} promoted, ${requested} sent for approval.`);
    return { promoted, requested };
  });
}

export function decidePromotion(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'promotions:approve');
  const v = validate(promotionDecisionSchema, input);
  return mutate((d) => {
    const r = d.promotionRequests.find((x) => x.id === id) ?? notFound('Promotion request');
    if (r.status !== 'PENDING') throw new ApiError(409, `Request already ${r.status.toLowerCase()}.`);
    const b = d.brokers.find((x) => x.id === r.brokerId)!;
    if (b.level !== r.fromLevel) throw new ApiError(409, `Broker is no longer at ${r.fromLevel}.`);
    r.status = v.decision;
    r.decidedAt = now();
    r.decidedBy = c.actor.name;
    r.remarks = v.remarks;
    if (v.decision === 'APPROVED') applyPromotion(d, b.id, r.toLevel as BrokerLevel, 'ADMIN_APPROVED', c.actor, r.metrics);
    else audit(d, c.actor, 'PROMOTION_REJECTED', 'Broker', b.id, `Promotion of ${b.fullName} to ${r.toLevel} rejected${v.remarks ? ` – ${v.remarks}` : ''}.`);
    return r;
  });
}
