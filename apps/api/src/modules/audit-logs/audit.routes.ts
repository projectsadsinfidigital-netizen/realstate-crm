import { Router, type Request, type Response } from 'express';
import { paginationQuerySchema, type AuditLogItem, type Paginated } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { parse } from '../../shared/validation.js';

type Row = Prisma.AuditLogGetPayload<object>;

const toItem = (r: Row): AuditLogItem => ({
  id: r.id,
  action: r.action,
  entityType: r.entityType,
  entityId: r.entityId,
  actorEmail: r.actorEmail,
  isCrossTenant: r.isCrossTenant,
  metadata: r.metadata,
  createdAt: r.createdAt.toISOString(),
});

/** Company audit log (company host). Shows platform access to this company too. */
export const companyAuditRouter = Router();

companyAuditRouter.get('/', requirePermission('audit:read'), async (req: Request, res: Response) => {
  const q = parse(paginationQuerySchema, req.query);
  const companyId = companyOf(req).id;
  const result: Paginated<AuditLogItem> = await db.tenant(companyId, async (tx) => {
    const where = { companyId };
    const [rows, total] = await Promise.all([
      tx.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      tx.auditLog.count({ where }),
    ]);
    return { data: rows.map(toItem), page: q.page, pageSize: q.pageSize, total };
  });
  res.json(result);
});

/** Platform audit log (platform host, Super Admin). */
export const platformAuditRouter = Router();

platformAuditRouter.get('/', requirePermission('platform:audit:read'), async (req: Request, res: Response) => {
  const q = parse(paginationQuerySchema, req.query);
  const result: Paginated<AuditLogItem> = await db.platform(async (tx) => {
    const [rows, total] = await Promise.all([
      tx.auditLog.findMany({ orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.auditLog.count(),
    ]);
    return { data: rows.map(toItem), page: q.page, pageSize: q.pageSize, total };
  });
  res.json(result);
});
