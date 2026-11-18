/**
 * Super Admin company endpoints (platform host only): list, view (with usage), register,
 * edit and activate/suspend/deactivate. Every cross-tenant access is written to the audit log.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  changePlanSchema,
  changeSubdomainSchema,
  extendSubscriptionSchema,
  closureDecisionSchema,
  companyArchiveSchema,
  companyStatusSchema,
  limitOverrideSchema,
  paginationQuerySchema,
  registerCompanySchema,
  transferCompanyOwnerSchema,
  updateCompanySchema,
  uuidParamSchema,
  type CompanyListItem,
  type Paginated,
} from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { db } from '../../shared/db.js';
import { parse } from '../../shared/validation.js';
import { withPlatformAccess } from '../audit-logs/audit.service.js';
import { changeCompanyStatus, companyDetail, registerCompany, updateCompany } from './companies.service.js';
import { companyMembers, transferOwnership } from './ownership.js';
import { archiveCompany, decideClosure, listClosureRequests, restoreCompany } from './closure.js';
import { changePlan, changeSubdomain, extendSubscription } from './admin-actions.js';
import { changeLimitOverride, limitHistory } from '../subscriptions/limit-overrides.js';

const include = {
  _count: { select: { users: true } },
  subscriptions: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { status: true, billingCycle: true, plan: { select: { code: true } } },
  },
} satisfies Prisma.CompanyInclude;

type Row = Prisma.CompanyGetPayload<{ include: typeof include }>;

const toItem = (c: Row): CompanyListItem => {
  const sub = c.subscriptions[0];
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    status: c.status,
    createdAt: c.createdAt.toISOString(),
    userCount: c._count.users,
    subscription: sub ? { status: sub.status, planCode: sub.plan.code, billingCycle: sub.billingCycle } : null,
  };
};

export const companiesRouter = Router();

companiesRouter.get('/', requirePermission('platform:companies:read'), async (req: Request, res: Response) => {
  const q = parse(paginationQuerySchema, req.query);
  // Deleted (archived) companies are listed only when asked for: ?archived=true
  const archived = req.query.archived === 'true';
  const where: Prisma.CompanyWhereInput = {
    status: archived ? 'ARCHIVED' : { not: 'ARCHIVED' },
    ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { slug: { contains: q.search.toLowerCase() } }] } : {}),
  };
  const result: Paginated<CompanyListItem> = await withPlatformAccess(
    req,
    { companyId: null, action: 'PLATFORM_COMPANIES_LISTED', entityType: 'Company', metadata: { search: q.search ?? null } },
    async (tx) => {
      const [rows, total] = await Promise.all([
        tx.company.findMany({
          where,
          include,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        tx.company.count({ where }),
      ]);
      return { data: rows.map(toItem), page: q.page, pageSize: q.pageSize, total };
    },
  );
  res.json(result);
});

/** Owners' requests to close their company. ?status=PENDING|APPROVED|REJECTED|CANCELLED */
companiesRouter.get('/closure-requests', requirePermission('platform:companies:read'), async (req: Request, res: Response) => {
  const { status } = parse(z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional() }), req.query);
  const data = await withPlatformAccess(
    req,
    { companyId: null, action: 'PLATFORM_CLOSURE_REQUESTS_LISTED', entityType: 'CompanyClosureRequest', metadata: { status: status ?? null } },
    (tx) => listClosureRequests(tx, status),
  );
  res.json({ data });
});

companiesRouter.post('/closure-requests/:id/decision', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(closureDecisionSchema, req.body);
  await db.platform((tx) => decideClosure(req, tx, id, input));
  res.json({ ok: true });
});

companiesRouter.get('/:id',requirePermission('platform:companies:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const detail = await withPlatformAccess(
    req,
    { companyId: id, action: 'PLATFORM_COMPANY_VIEWED', entityType: 'Company', entityId: id },
    (tx) => companyDetail(tx, id),
  );
  res.json(detail);
});

/** Super Admin registers a company (with its first admin and trial). */
companiesRouter.post('/', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const input = parse(registerCompanySchema, req.body);
  res.status(201).json(await registerCompany(req, input, 'platform'));
});

companiesRouter.patch('/:id', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(updateCompanySchema, req.body);
  const detail = await withPlatformAccess(
    req,
    { companyId: id, action: 'PLATFORM_COMPANY_UPDATED', entityType: 'Company', entityId: id, metadata: input },
    async (tx) => {
      await updateCompany(tx, id, input);
      return companyDetail(tx, id);
    },
  );
  res.json(detail);
});

/** Override one package limit for this company, or clear the override (reason required, audited). */
companiesRouter.patch('/:id/limits', requirePermission('platform:subscriptions:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(limitOverrideSchema, req.body);
  const detail = await db.platform(async (tx) => {
    await changeLimitOverride(req, tx, id, input);
    return companyDetail(tx, id);
  });
  res.json(detail);
});

/** History of limit overrides for this company. */
companiesRouter.get('/:id/limits/history', requirePermission('platform:companies:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const data = await withPlatformAccess(
    req,
    { companyId: id, action: 'PLATFORM_LIMIT_HISTORY_VIEWED', entityType: 'Company', entityId: id },
    (tx) => limitHistory(tx, id),
  );
  res.json({ data });
});

/** Company users (for choosing a new owner). */
companiesRouter.get('/:id/users', requirePermission('platform:companies:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const data = await withPlatformAccess(
    req,
    { companyId: id, action: 'PLATFORM_COMPANY_USERS_VIEWED', entityType: 'Company', entityId: id },
    (tx) => companyMembers(tx, id),
  );
  res.json({ data });
});

/** Super Admin changes the owner (support case, owner left the business, …). */
companiesRouter.patch('/:id/owner', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { userId, reason } = parse(transferCompanyOwnerSchema, req.body);
  const detail = await db.platform(async (tx) => {
    await transferOwnership(req, tx, id, userId, reason, 'PLATFORM');
    return companyDetail(tx, id);
  });
  res.json(detail);
});

/** Activate / suspend / deactivate. Never deletes any data. */
companiesRouter.patch('/:id/status', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { status, reason } = parse(companyStatusSchema, req.body);
  const detail = await db.platform(async (tx) => {
    await changeCompanyStatus(req, tx, id, status, reason);
    return companyDetail(tx, id);
  });
  res.json(detail);
});

/** Change the company's address (<slug>.yourdomain.com). The old address stays reserved for it. */
companiesRouter.patch('/:id/subdomain', requirePermission('platform:domains:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { slug, reason } = parse(changeSubdomainSchema, req.body);
  res.json(await db.platform(async (tx) => (await changeSubdomain(req, tx, id, slug, reason), companyDetail(tx, id))));
});

/** Add days to the subscription (from its end, or from today if it has ended). Restores access. */
companiesRouter.post('/:id/subscription/extend', requirePermission('platform:subscriptions:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { days, reason } = parse(extendSubscriptionSchema, req.body);
  res.json(await db.platform(async (tx) => (await extendSubscription(req, tx, id, days, reason), companyDetail(tx, id))));
});

/** Upgrade / downgrade / switch billing cycle now. No payment, refund or proration is created. */
companiesRouter.post('/:id/subscription/plan', requirePermission('platform:subscriptions:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { planCode, billingCycle, reason } = parse(changePlanSchema, req.body);
  res.json(await db.platform(async (tx) => (await changePlan(req, tx, id, planCode, billingCycle, reason), companyDetail(tx, id))));
});

/** "Delete" a company: it is archived – hidden, blocked, every record kept – and can be restored. */
companiesRouter.post('/:id/archive', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { reason } = parse(companyArchiveSchema, req.body);
  res.json(await db.platform(async (tx) => (await archiveCompany(req, tx, id, reason), companyDetail(tx, id))));
});

companiesRouter.post('/:id/restore', requirePermission('platform:companies:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { reason } = parse(companyArchiveSchema, req.body);
  res.json(await db.platform(async (tx) => (await restoreCompany(req, tx, id, reason), companyDetail(tx, id))));
});
