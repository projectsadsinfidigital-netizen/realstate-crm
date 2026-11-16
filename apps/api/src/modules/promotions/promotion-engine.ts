/**
 * Promotion workflow: evaluate → recommendation (PENDING) → admin approves/rejects → effective date → history.
 * Thresholds are whatever the Company Admin configured; a level without an active rule is never evaluated.
 * Automatic promotion happens only when the rule explicitly has requiresApproval = false.
 */
import type { BrokerMetrics } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';
import { notifyRoles, notifyUsers } from '../../shared/notify.js';
import { allMetrics, loadBrokers, uplineChain } from '../brokers/hierarchy.js';

const gte = (value: string, min: Prisma.Decimal | null) => min === null || new Prisma.Decimal(value).gte(min);
const gteInt = (value: number, min: number | null) => min === null || value >= min;

export function meetsRule(
  m: BrokerMetrics,
  r: {
    minPersonalBookingValue: Prisma.Decimal | null;
    minPersonalCollected: Prisma.Decimal | null;
    minTeamBookings: number | null;
    minTeamCollected: Prisma.Decimal | null;
    minActiveTeamMembers: number | null;
  },
) {
  return (
    gte(m.personalBookingValue, r.minPersonalBookingValue) &&
    gte(m.personalCollected, r.minPersonalCollected) &&
    gteInt(m.teamBookings, r.minTeamBookings) &&
    gte(m.teamCollected, r.minTeamCollected) &&
    gteInt(m.activeTeamMembers, r.minActiveTeamMembers)
  );
}

/** Applies a level change and records it. */
export async function applyLevel(tx: Tx, companyId: string, brokerId: string, toLevelId: string) {
  await tx.brokerProfile.update({ where: { id: brokerId }, data: { levelId: toLevelId } });
}

/**
 * Evaluates the given brokers (or all active brokers). Returns how many recommendations / promotions were created.
 */
export async function evaluatePromotions(tx: Tx, companyId: string, onlyBrokerIds?: string[]) {
  const [brokers, levels, rules] = await Promise.all([
    loadBrokers(tx, companyId),
    tx.commissionLevel.findMany({ where: { companyId }, orderBy: { rank: 'asc' } }),
    tx.promotionRule.findMany({ where: { companyId, isActive: true } }),
  ]);
  if (!rules.length) return { recommended: 0, promoted: 0 };
  const metrics = await allMetrics(tx, companyId, brokers);
  let recommended = 0;
  let promoted = 0;

  for (const b of brokers) {
    if (onlyBrokerIds && !onlyBrokerIds.includes(b.id)) continue;
    if (b.status !== 'ACTIVE') continue;
    const next = levels.find((l) => l.rank === b.level.rank + 1);
    if (!next) continue;
    const rule = rules.find((r) => r.targetLevelId === next.id);
    if (!rule) continue;
    const m = metrics.get(b.id)!;
    if (!meetsRule(m, rule)) continue;
    const open = await tx.promotionHistory.count({ where: { companyId, brokerId: b.id, status: 'PENDING' } });
    if (open) continue;

    const auto = !rule.requiresApproval;
    await tx.promotionHistory.create({
      data: {
        companyId,
        brokerId: b.id,
        fromLevelCode: b.level.code,
        toLevelCode: next.code,
        status: auto ? 'APPROVED' : 'PENDING',
        metrics: m as unknown as Prisma.InputJsonValue,
        decidedAt: auto ? new Date() : null,
        effectiveDate: auto ? new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`) : null,
        remarks: auto ? 'Automatic promotion (rule does not require approval)' : null,
      },
    });
    if (auto) {
      await applyLevel(tx, companyId, b.id, next.id);
      promoted++;
      await notifyUsers(tx, companyId, [b.user.id], {
        type: 'BROKER_PROMOTION',
        title: 'Congratulations on your promotion!',
        message: `You are now ${next.code}.`,
        link: '/my-dashboard',
      });
    } else {
      recommended++;
      await notifyRoles(tx, companyId, ['COMPANY_ADMIN'], {
        type: 'BROKER_PROMOTION',
        title: 'Promotion recommendation',
        message: `${b.user.fullName} (${b.brokerCode}) meets the ${next.code} criteria.`,
        link: '/promotions',
      });
    }
  }
  return { recommended, promoted };
}

/** After a payment: the seller and every upline may now qualify (their team figures changed). */
export async function evaluateChain(tx: Tx, companyId: string, sellerId: string) {
  const brokers = await loadBrokers(tx, companyId);
  const ids = [sellerId, ...uplineChain(brokers, sellerId).map((b) => b.id)];
  return evaluatePromotions(tx, companyId, ids);
}
