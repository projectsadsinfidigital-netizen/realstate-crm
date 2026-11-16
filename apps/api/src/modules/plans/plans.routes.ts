import { Router, type Request, type Response } from 'express';
import { planSchema, updatePlanSchema, uuidParamSchema, type PlanInput, type PublicPricing } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { db, type Tx } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';
import { getSettings } from '../../shared/platform-settings.js';
import { parse } from '../../shared/validation.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { planInclude, toPlanDto } from '../subscriptions/mappers.js';

/** Public: active plans + trial + GST policy (pricing page, sign-up, billing page). No auth. */
export const publicPlansRouter = Router();

publicPlansRouter.get('/', async (_req: Request, res: Response) => {
  const settings = await getSettings();
  const plans = await db.system((tx) =>
    tx.plan.findMany({ where: { status: 'ACTIVE' }, include: planInclude, orderBy: { sortOrder: 'asc' } }),
  );
  const body: PublicPricing = {
    plans: plans.map(toPlanDto),
    trialDays: settings.trialDays,
    gst: { enabled: settings.gstEnabled, ratePercent: settings.gstRatePercent, inclusive: settings.gstInclusive },
  };
  res.json(body);
});

/** Writes the limits that were sent; keys left out stay as they are. null = unlimited. */
async function syncLimits(tx: Tx, planId: string, limits: PlanInput['limits']) {
  if (!limits) return;
  for (const [limitKey, value] of Object.entries(limits)) {
    if (value === undefined) continue;
    await tx.planLimit.upsert({
      where: { planId_limitKey: { planId, limitKey } },
      create: { planId, limitKey, maxValue: value },
      update: { maxValue: value },
    });
  }
}

async function syncModules(tx: Tx, planId: string, modules: PlanInput['modules'] | undefined) {
  if (modules === undefined) return;
  await tx.planFeature.deleteMany({ where: { planId } });
  if (modules === null) return; // all modules
  await tx.planFeature.createMany({ data: modules.map((featureKey) => ({ planId, featureKey, enabled: true })) });
}

const money = (v: string) => new Prisma.Decimal(v);

/** Super Admin plan management (platform host). Price changes never alter existing subscriptions. */
export const platformPlansRouter = Router();

platformPlansRouter.get('/', requirePermission('platform:plans:manage'), async (_req: Request, res: Response) => {
  const plans = await db.platform((tx) => tx.plan.findMany({ include: planInclude, orderBy: { sortOrder: 'asc' } }));
  res.json({ data: plans.map(toPlanDto) });
});

platformPlansRouter.post('/', requirePermission('platform:plans:manage'), async (req: Request, res: Response) => {
  const input = parse(planSchema, req.body);
  const plan = await db.platform(async (tx) => {
    const { modules, limits, monthlyPrice, annualPrice, ...rest } = input;
    const created = await tx.plan.create({ data: { ...rest, monthlyPrice: money(monthlyPrice), annualPrice: money(annualPrice) } });
    await syncModules(tx, created.id, modules);
    await syncLimits(tx, created.id, limits);
    await writeAudit(tx, req, { companyId: null, action: 'PLAN_CREATED', entityType: 'Plan', entityId: created.id, metadata: { code: input.code } });
    return tx.plan.findUniqueOrThrow({ where: { id: created.id }, include: planInclude });
  });
  res.status(201).json(toPlanDto(plan));
});

platformPlansRouter.patch('/:id', requirePermission('platform:plans:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(updatePlanSchema, req.body);
  const plan = await db.platform(async (tx) => {
    const before = await tx.plan.findUnique({ where: { id } });
    if (!before) throw notFound('Plan');
    const { modules, limits, monthlyPrice, annualPrice, ...rest } = input;
    await tx.plan.update({
      where: { id },
      data: {
        ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
        ...(monthlyPrice !== undefined ? { monthlyPrice: money(monthlyPrice) } : {}),
        ...(annualPrice !== undefined ? { annualPrice: money(annualPrice) } : {}),
      },
    });
    await syncModules(tx, id, modules);
    await syncLimits(tx, id, limits);
    await writeAudit(tx, req, {
      companyId: null,
      action: 'PLAN_UPDATED',
      entityType: 'Plan',
      entityId: id,
      metadata: JSON.parse(JSON.stringify(input)),
    });
    return tx.plan.findUniqueOrThrow({ where: { id }, include: planInclude });
  });
  res.json(toPlanDto(plan));
});
