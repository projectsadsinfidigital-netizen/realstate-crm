/**
 * Super Admin: override one package limit for one company (or clear the override so the plan
 * value applies again). A reason is required; every change goes to the audit log with the old
 * and new value, marked cross-tenant. Lowering a limit below current use never deletes data –
 * it only blocks new records until use drops (or the limit is raised).
 */
import type { Request } from 'express';
import type { LimitOverrideInput } from '@rems/shared-types';
import type { Tx } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { effectiveLimits } from './entitlements.js';

export async function changeLimitOverride(req: Request, tx: Tx, companyId: string, input: LimitOverrideInput) {
  if (!(await tx.company.count({ where: { id: companyId } }))) throw notFound('Company');
  const before = await effectiveLimits(tx, companyId);
  const existing = before.overrides[input.key];

  if (input.action === 'CLEAR') {
    if (!existing) throw new AppError(409, 'NO_CHANGE', 'This limit has no override.');
    await tx.tenantLimitOverride.delete({ where: { companyId_limitKey: { companyId, limitKey: input.key } } });
  } else {
    await tx.tenantLimitOverride.upsert({
      where: { companyId_limitKey: { companyId, limitKey: input.key } },
      create: { companyId, limitKey: input.key, maxValue: input.max, reason: input.reason, setById: req.actor?.userId ?? null },
      update: { maxValue: input.max, reason: input.reason, setById: req.actor?.userId ?? null, setAt: new Date() },
    });
  }

  await writeAudit(tx, req, {
    companyId,
    action: input.action === 'SET' ? 'TENANT_LIMIT_OVERRIDE_SET' : 'TENANT_LIMIT_OVERRIDE_CLEARED',
    entityType: 'Company',
    entityId: companyId,
    isCrossTenant: true,
    metadata: {
      limit: input.key,
      planValue: before.planLimits[input.key],
      from: before.limits[input.key],
      to: input.action === 'SET' ? input.max : before.planLimits[input.key],
      reason: input.reason,
    },
  });
}

/** Override changes for one company, newest first (from the audit log). */
export async function limitHistory(tx: Tx, companyId: string) {
  const rows = await tx.auditLog.findMany({
    where: { companyId, action: { in: ['TENANT_LIMIT_OVERRIDE_SET', 'TENANT_LIMIT_OVERRIDE_CLEARED'] } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    actorEmail: r.actorEmail,
    metadata: r.metadata,
    createdAt: r.createdAt.toISOString(),
  }));
}
