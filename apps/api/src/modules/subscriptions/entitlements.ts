/**
 * Plan entitlements: package limits and module switches.
 *
 * Limits (see packages/shared-types/src/limits.ts):
 *   effective limit = company override if set, otherwise the plan's value
 *   null = unlimited, 0 = not included, n = at most n
 *
 * Atomic enforcement: `assertWithinLimit` takes a transaction-scoped advisory lock for
 * (company, limit) BEFORE counting. Every create of that kind runs the check in the same
 * transaction as its insert, so a second concurrent request waits until the first commits and
 * then counts the new row – two requests can never both squeeze into the last slot.
 *
 * A plan with no PlanFeature rows has every module; otherwise only modules with enabled = true.
 */
import type { RequestHandler } from 'express';
import { LIMIT_INFO, LIMIT_KEYS, UNLIMITED, type LimitKey, type Limits, type PlanModule, type UsageDto } from '@rems/shared-types';
import { AppError } from '../../shared/errors.js';
import { db, type Tx } from '../../shared/db.js';

async function currentPlan(tx: Tx, companyId: string) {
  const sub = await tx.subscription.findFirst({
    where: { companyId },
    orderBy: { createdAt: 'desc' },
    include: { plan: { include: { features: true, limits: true } } },
  });
  return sub?.plan ?? null;
}

export function planLimitsOf(rows: { limitKey: string; maxValue: number | null }[]): Limits {
  const out: Limits = { ...UNLIMITED };
  for (const r of rows) if ((LIMIT_KEYS as readonly string[]).includes(r.limitKey)) out[r.limitKey as LimitKey] = r.maxValue;
  return out;
}

const MB = 1024 * 1024;

/** How much of one limit is in use right now. */
async function usedFor(tx: Tx, companyId: string, key: LimitKey): Promise<number> {
  switch (key) {
    case 'projects':
      return tx.project.count({ where: { companyId, archivedAt: null } });
    case 'admins': {
      // Team members: active, not the owner, not brokers or customers, holding at least one role.
      const company = await tx.company.findUnique({ where: { id: companyId }, select: { ownerUserId: true } });
      return tx.user.count({
        where: {
          companyId,
          status: { not: 'DISABLED' },
          ...(company?.ownerUserId ? { id: { not: company.ownerUserId } } : {}),
          userRoles: { some: {}, none: { role: { key: { in: ['OWNER', 'BROKER', 'CUSTOMER'] } } } },
        },
      });
    }
    case 'brokers':
      return tx.user.count({ where: { companyId, status: { not: 'DISABLED' }, userRoles: { some: { role: { key: 'BROKER' } } } } });
    case 'customers':
      return tx.customer.count({ where: { companyId, status: 'ACTIVE' } });
    case 'properties':
      return tx.property.count({ where: { companyId, status: { not: 'CANCELLED' } } });
    case 'storageMb': {
      const s = await tx.file.aggregate({ where: { companyId, archivedAt: null }, _sum: { sizeBytes: true } });
      return s._sum.sizeBytes ?? 0; // bytes; converted by callers
    }
  }
}

/** Plan limits, company overrides and effective limits. */
export async function effectiveLimits(tx: Tx, companyId: string) {
  const [plan, overrides] = await Promise.all([
    currentPlan(tx, companyId),
    // Temporary overrides stop applying once they expire (the plan value is used again).
    tx.tenantLimitOverride.findMany({
      where: { companyId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      include: { setBy: { select: { email: true } } },
    }),
  ]);
  const planLimits = plan ? planLimitsOf(plan.limits) : { ...UNLIMITED };
  const limits: Limits = { ...planLimits };
  const byKey: UsageDto['overrides'] = {};
  for (const o of overrides) {
    if (!(LIMIT_KEYS as readonly string[]).includes(o.limitKey)) continue;
    const key = o.limitKey as LimitKey;
    limits[key] = o.maxValue;
    byKey[key] = {
      max: o.maxValue,
      reason: o.reason,
      setBy: o.setBy?.email ?? null,
      setAt: o.setAt.toISOString(),
      // Stored as the moment after the last day; shown as that last day.
      until: o.expiresAt ? new Date(o.expiresAt.getTime() - 1).toISOString().slice(0, 10) : null,
    };
  }
  return { plan, planLimits, limits, overrides: byKey };
}

export async function usageWithLimits(tx: Tx, companyId: string): Promise<UsageDto> {
  const [eff, ...counts] = await Promise.all([effectiveLimits(tx, companyId), ...LIMIT_KEYS.map((k) => usedFor(tx, companyId, k))]);
  const used = Object.fromEntries(LIMIT_KEYS.map((k, i) => [k, counts[i]!])) as Record<LimitKey, number>;
  const storageBytes = used.storageMb;
  used.storageMb = Math.ceil(storageBytes / MB);
  return { planName: eff.plan?.name ?? null, used, storageBytes, limits: eff.limits, planLimits: eff.planLimits, overrides: eff.overrides };
}

/** Serialises limit checks for one company + limit until the surrounding transaction ends. */
async function lockLimit(tx: Tx, companyId: string, key: LimitKey) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`limit:${companyId}:${key}`}, 0))`;
}

/**
 * Throws 403 <KEY>_LIMIT_REACHED if adding `adding` items would exceed the effective limit.
 * Must run in the same transaction as the insert it protects. For storage, `adding` is bytes.
 * `adding = 0` checks that current use is within the limit (e.g. re-activating something).
 */
export async function assertWithinLimit(tx: Tx, companyId: string, key: LimitKey, adding = 1) {
  await lockLimit(tx, companyId, key);
  const { plan, limits } = await effectiveLimits(tx, companyId);
  const max = limits[key];
  if (max === null) return;
  const used = await usedFor(tx, companyId, key);
  const cap = key === 'storageMb' ? max * MB : max;
  if (used + adding <= cap) return; // max 0 → cap 0 → any addition is refused
  const info = LIMIT_INFO[key];
  const planName = plan?.name ?? 'current';
  throw new AppError(
    403,
    info.errorCode,
    max === 0
      ? `${info.label} are not included in your ${planName} plan. Upgrade your plan to use them.`
      : `Your ${planName} plan allows ${max.toLocaleString('en-IN')} ${info.unit}. Upgrade your plan or ask support to raise the limit.`,
    { limit: key, max, used: key === 'storageMb' ? Math.ceil(used / MB) : used },
  );
}

export function moduleEnabled(features: { featureKey: string; enabled: boolean }[], module: PlanModule) {
  if (features.length === 0) return true;
  return features.some((f) => f.featureKey === module && f.enabled);
}

/** Route guard: 403 MODULE_NOT_IN_PLAN when the company's plan does not include the module. */
export function requireModule(module: PlanModule): RequestHandler {
  return async (req, _res, next) => {
    if (req.tenant?.kind !== 'COMPANY') return next();
    const companyId = req.tenant.company.id;
    const plan = await db.tenant(companyId, (tx) => currentPlan(tx, companyId));
    if (plan && !moduleEnabled(plan.features, module)) {
      throw new AppError(403, 'MODULE_NOT_IN_PLAN', `The ${module} module is not included in your ${plan.name} plan.`);
    }
    next();
  };
}
