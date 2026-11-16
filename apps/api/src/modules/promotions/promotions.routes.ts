import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  APPROVAL_STATUSES,
  promotionDecisionSchema,
  promotionRuleSchema,
  uuidParamSchema,
  type BrokerMetrics,
  type PromotionDto,
  type PromotionRuleDto,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import { day, iso, toDate } from '../../shared/counters.js';
import { notifyUsers } from '../../shared/notify.js';
import { brokerScope } from '../../shared/scope.js';
import { parse } from '../../shared/validation.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { requireModule } from '../subscriptions/entitlements.js';
import { applyLevel, evaluatePromotions } from './promotion-engine.js';

const money = (v: Prisma.Decimal | null) => (v === null ? null : v.toFixed(2));
const dec = (v: string | null) => (v === null ? null : new Prisma.Decimal(v));

export const promotionsRouter = Router();
promotionsRouter.use(requireModule('brokers'));

promotionsRouter.get('/rules', requirePermission('brokers:read'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const rules = await db.tenant(companyId, (tx) =>
    tx.promotionRule.findMany({ where: { companyId }, include: { targetLevel: { select: { id: true, code: true, rank: true } } }, orderBy: { targetLevel: { rank: 'asc' } } }),
  );
  const data: PromotionRuleDto[] = rules.map((r) => ({
    id: r.id,
    targetLevel: { id: r.targetLevel.id, code: r.targetLevel.code },
    minPersonalBookingValue: money(r.minPersonalBookingValue),
    minPersonalCollected: money(r.minPersonalCollected),
    minTeamBookings: r.minTeamBookings,
    minTeamCollected: money(r.minTeamCollected),
    minActiveTeamMembers: r.minActiveTeamMembers,
    requiresApproval: r.requiresApproval,
    isActive: r.isActive,
  }));
  res.json({ data });
});

/** Creates or replaces the rule for a target level. */
promotionsRouter.post('/rules', requirePermission('commissions:configure'), async (req: Request, res: Response) => {
  const input = parse(promotionRuleSchema, req.body);
  const companyId = companyOf(req).id;
  await db.tenant(companyId, async (tx) => {
    const level = await tx.commissionLevel.findFirst({ where: { id: input.targetLevelId, companyId } });
    if (!level) throw notFound('Level');
    if (level.rank === 1) throw conflict('The entry level cannot be a promotion target.', 'INVALID_TARGET');
    const data = {
      minPersonalBookingValue: dec(input.minPersonalBookingValue),
      minPersonalCollected: dec(input.minPersonalCollected),
      minTeamBookings: input.minTeamBookings,
      minTeamCollected: dec(input.minTeamCollected),
      minActiveTeamMembers: input.minActiveTeamMembers,
      requiresApproval: input.requiresApproval,
      isActive: input.isActive,
      updatedById: req.actor!.userId,
    };
    await tx.promotionRule.upsert({
      where: { companyId_targetLevelId: { companyId, targetLevelId: level.id } },
      create: { companyId, targetLevelId: level.id, ...data },
      update: data,
    });
    await writeAudit(tx, req, { companyId, action: 'PROMOTION_RULE_SAVED', entityType: 'PromotionRule', metadata: { level: level.code, ...input } });
  });
  res.status(201).json({ ok: true });
});

/** Evaluates all active brokers now; eligible ones get a recommendation. */
promotionsRouter.post('/evaluate', requirePermission('promotions:manage'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const result = await db.tenant(companyId, async (tx) => {
    const r = await evaluatePromotions(tx, companyId);
    await writeAudit(tx, req, { companyId, action: 'PROMOTIONS_EVALUATED', entityType: 'PromotionRule', metadata: r });
    return r;
  });
  res.json(result);
});

promotionsRouter.get('/', requirePermission('brokers:read'), async (req: Request, res: Response) => {
  const { status } = parse(z.object({ status: z.enum(APPROVAL_STATUSES).optional() }), req.query);
  const companyId = companyOf(req).id;
  const data: PromotionDto[] = await db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const rows = await tx.promotionHistory.findMany({
      where: { companyId, ...(scope ? { brokerId: scope } : {}), ...(status ? { status } : {}) },
      include: { broker: { select: { id: true, brokerCode: true, user: { select: { fullName: true } } } } },
      orderBy: { recommendedAt: 'desc' },
      take: 200,
    });
    return rows.map((p) => ({
      id: p.id,
      broker: { id: p.broker.id, brokerCode: p.broker.brokerCode, fullName: p.broker.user.fullName },
      fromLevelCode: p.fromLevelCode,
      toLevelCode: p.toLevelCode,
      status: p.status,
      metrics: p.metrics as unknown as BrokerMetrics,
      recommendedAt: p.recommendedAt.toISOString(),
      decidedAt: iso(p.decidedAt),
      effectiveDate: day(p.effectiveDate),
      remarks: p.remarks,
    }));
  });
  res.json({ data });
});

promotionsRouter.post('/:id/decision', requirePermission('promotions:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(promotionDecisionSchema, req.body);
  const companyId = companyOf(req).id;
  await db.tenant(companyId, async (tx) => {
    const p = await tx.promotionHistory.findFirst({ where: { id, companyId }, include: { broker: { include: { level: true } } } });
    if (!p) throw notFound('Promotion');
    if (p.status !== 'PENDING') throw conflict('This recommendation has already been decided.', 'ALREADY_DECIDED');
    const todayStr = new Date().toISOString().slice(0, 10);
    // The level changes immediately, so a future effective date would be misleading (no scheduled promotions).
    if (input.effectiveDate && input.effectiveDate > todayStr) throw badRequest('The effective date cannot be in the future.');
    const effective = toDate(input.effectiveDate ?? todayStr)!;
    if (input.approve) {
      if (p.broker.level.code !== p.fromLevelCode) throw conflict('The broker’s level has changed since this recommendation.', 'STALE');
      const target = await tx.commissionLevel.findFirstOrThrow({ where: { companyId, code: p.toLevelCode } });
      await applyLevel(tx, companyId, p.brokerId, target.id);
    }
    await tx.promotionHistory.update({
      where: { id },
      data: {
        status: input.approve ? 'APPROVED' : 'REJECTED',
        decidedById: req.actor!.userId,
        decidedAt: new Date(),
        effectiveDate: input.approve ? effective : null,
        remarks: input.remarks,
      },
    });
    await writeAudit(tx, req, {
      companyId,
      action: input.approve ? 'PROMOTION_APPROVED' : 'PROMOTION_REJECTED',
      entityType: 'Broker',
      entityId: p.brokerId,
      metadata: { from: p.fromLevelCode, to: p.toLevelCode, remarks: input.remarks },
    });
    await notifyUsers(tx, companyId, [p.broker.userId], {
      type: 'BROKER_PROMOTION',
      title: input.approve ? 'Congratulations on your promotion!' : 'Promotion not approved',
      message: input.approve ? `You are now ${p.toLevelCode} from ${day(effective)}.` : `Your ${p.toLevelCode} recommendation was not approved.`,
      link: '/my-dashboard',
    });
  });
  res.json({ ok: true });
});
