/**
 * Super Admin: resellers (platform host, /platform/resellers).
 *
 *   GET  /                                list (status, search)              platform:resellers:read
 *   GET  /:id                             detail                             platform:resellers:read
 *   POST /                                create a reseller directly         platform:resellers:manage
 *   POST /:id/approve | reject | suspend | reactivate                        platform:resellers:manage
 *   POST /:id/companies                   attach an existing company         platform:resellers:manage
 *   POST /companies/:companyId/detach     make the company direct again      platform:resellers:manage
 *   POST /companies/:companyId/move       move to another reseller           platform:resellers:manage
 *   DELETE /:id/domains/:domainId         remove a custom domain             platform:resellers:manage
 *
 * Every write is recorded twice: the platform audit log (cross-tenant) and the reseller's log.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  approveResellerSchema,
  attachCompanySchema,
  moveCompanySchema,
  paginationQuerySchema,
  platformCreateResellerSchema,
  RESELLER_STATUSES,
  resellerReasonSchema,
  reviewPartnerDocumentSchema,
  uuidParamSchema,
  type ResellerListItemDto,
} from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { authAdmin } from '../../shared/auth-admin.js';
import { clearAuthCache } from '../../shared/auth-cache.js';
import { parse } from '../../shared/validation.js';
import { withPlatformAccess } from '../audit-logs/audit.service.js';
import { db } from '../../shared/db.js';
import { reactivateReseller } from './billing.service.js';
import { brandingDto } from './branding.js';
import { removeDomain, toDomainDto } from './domains.service.js';
import { platformKycDownload, platformKycList, reviewKyc } from './files.service.js';
import { addDays, addPeriod, licenceSummary, resellerSettings, uniqueResellerSlug, writeResellerAudit } from './reseller-common.js';

export const platformResellersRouter = Router();
const read = requirePermission('platform:resellers:read');
const manage = requirePermission('platform:resellers:manage');

const listQuery = paginationQuerySchema.extend({ status: z.enum(RESELLER_STATUSES).optional() });

platformResellersRouter.get('/', read, async (req: Request, res: Response) => {
  const q = parse(listQuery, req.query);
  const where: Prisma.ResellerWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.search
      ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }, { city: { contains: q.search, mode: 'insensitive' } }] }
      : {}),
  };
  const result = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLERS_LISTED', entityType: 'Reseller' }, async (tx) => {
    const [rows, total, pending] = await Promise.all([
      tx.reseller.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          subscription: { include: { plan: { select: { code: true, name: true } } } },
          _count: { select: { agencies: { where: { detachedAt: null } } } },
        },
      }),
      tx.reseller.count({ where }),
      tx.reseller.count({ where: { status: 'PENDING' } }),
    ]);
    const data: ResellerListItemDto[] = rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      email: r.email,
      phone: r.phone,
      city: r.city,
      status: r.status,
      expectedCompanies: r.expectedCompanies,
      companies: r._count.agencies,
      plan: r.subscription ? { code: r.subscription.plan.code, name: r.subscription.plan.name } : null,
      subscriptionStatus: r.subscription?.status ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
    return { data, page: q.page, pageSize: q.pageSize, total, pendingApplications: pending };
  });
  res.json(result);
});

async function resellerDetail(tx: Tx, id: string) {
  const r = await tx.reseller.findUnique({
    where: { id },
    include: {
      users: { orderBy: { createdAt: 'asc' } },
      agencies: { orderBy: { attachedAt: 'desc' }, include: { company: { select: { id: true, name: true, slug: true, status: true } } } },
      branding: true,
      domains: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!r) throw notFound('Reseller');
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    legalName: r.legalName,
    email: r.email,
    phone: r.phone,
    gstin: r.gstin,
    pan: r.pan,
    address: r.address,
    city: r.city,
    state: r.state,
    pincode: r.pincode,
    status: r.status,
    expectedCompanies: r.expectedCompanies,
    applicationNote: r.applicationNote,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    rejectedAt: r.rejectedAt?.toISOString() ?? null,
    rejectionReason: r.rejectionReason,
    suspendedAt: r.suspendedAt?.toISOString() ?? null,
    suspensionReason: r.suspensionReason,
    suspensionKind: r.suspensionKind,
    createdAt: r.createdAt.toISOString(),
    licence: await licenceSummary(tx, r.id),
    branding: brandingDto(r.branding, r.name),
    domains: r.domains.map(toDomainDto),
    team: r.users.map((u) => ({ id: u.id, email: u.email, fullName: u.fullName, role: u.role, status: u.status, isOwner: u.id === r.ownerResellerUserId })),
    companies: r.agencies
      .filter((a) => !a.detachedAt)
      .map((a) => ({ ...a.company, attachedAt: a.attachedAt.toISOString() })),
    detachedCompanies: r.agencies
      .filter((a) => a.detachedAt)
      .map((a) => ({ ...a.company, attachedAt: a.attachedAt.toISOString(), detachedAt: a.detachedAt!.toISOString(), reason: a.detachedReason })),
  };
}

platformResellersRouter.get('/:id', read, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(
    await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_VIEWED', entityType: 'Reseller', entityId: id }, (tx) =>
      resellerDetail(tx, id),
    ),
  );
});

// ---------------------------------------------------------------- licence helpers
async function activePlan(tx: Tx, code: string) {
  const plan = await tx.resellerPlan.findUnique({ where: { code: code.toUpperCase() } });
  if (!plan || plan.status !== 'ACTIVE') throw badRequest('This partner package is not available.');
  return plan;
}

/** Starts (or restarts) the licence: a trial of resellerTrialDays, or a paid period from today. */
async function startLicence(tx: Tx, resellerId: string, planId: string, cycle: 'MONTHLY' | 'ANNUAL', trial: boolean) {
  const now = new Date();
  const settings = await resellerSettings(tx);
  const end = trial ? addDays(now, settings.resellerTrialDays) : addPeriod(now, cycle);
  const data = {
    planId,
    status: trial ? ('TRIAL' as const) : ('ACTIVE' as const),
    billingCycle: cycle,
    currentPeriodStart: now,
    currentPeriodEnd: end,
    trialEndsAt: trial ? end : null,
    graceEndsAt: null,
    cancelledAt: null,
  };
  await tx.resellerSubscription.upsert({ where: { resellerId }, create: { resellerId, ...data }, update: data });
}

// ---------------------------------------------------------------- create directly
platformResellersRouter.post('/', manage, async (req: Request, res: Response) => {
  const input = parse(platformCreateResellerSchema, req.body);
  if (await db.system((tx) => tx.resellerUser.count({ where: { email: input.email } }))) {
    throw conflict('This email already belongs to a partner account.', 'EMAIL_IN_USE');
  }
  const admin = authAdmin();
  let authUserId = await admin.findUserIdByEmail(input.email);
  let created = false;
  if (authUserId) {
    if (await db.system((tx) => tx.resellerUser.count({ where: { authUserId: authUserId! } }))) {
      throw conflict('This login already belongs to a partner account.', 'EMAIL_IN_USE');
    }
  } else {
    authUserId = await admin.createUser(input.email, input.password);
    created = true;
  }
  try {
    const result = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_CREATED', entityType: 'Reseller', metadata: { email: input.email, plan: input.planCode } }, async (tx) => {
      const plan = await activePlan(tx, input.planCode);
      const reseller = await tx.reseller.create({
        data: {
          slug: await uniqueResellerSlug(tx, input.businessName),
          name: input.businessName,
          email: input.email,
          phone: input.phone,
          city: input.city,
          status: 'ACTIVE',
          approvedAt: new Date(),
          approvedById: req.actor!.userId,
        },
      });
      const owner = await tx.resellerUser.create({
        data: { resellerId: reseller.id, authUserId: authUserId!, email: input.email, fullName: input.contactName, phone: input.phone, role: 'RESELLER_ADMIN' },
      });
      await tx.reseller.update({ where: { id: reseller.id }, data: { ownerResellerUserId: owner.id } });
      await startLicence(tx, reseller.id, plan.id, input.billingCycle, input.startWithTrial);
      await writeResellerAudit(tx, req, { resellerId: reseller.id, action: 'RESELLER_CREATED_BY_PLATFORM', entityType: 'Reseller', entityId: reseller.id, metadata: { plan: plan.code, trial: input.startWithTrial } });
      return resellerDetail(tx, reseller.id);
    });
    res.status(201).json(result);
  } catch (err) {
    if (created) await admin.deleteUser(authUserId).catch(() => {});
    throw err;
  }
});

// ---------------------------------------------------------------- status changes
function statusAction(
  action: 'approve' | 'reject' | 'suspend' | 'reactivate',
  from: string[],
  run: (tx: Tx, req: Request, id: string, body: unknown) => Promise<Prisma.ResellerUpdateInput>,
) {
  platformResellersRouter.post(`/:id/${action}`, manage, async (req: Request, res: Response) => {
    const { id } = parse(uuidParamSchema, req.params);
    const result = await withPlatformAccess(req, { companyId: null, action: `PLATFORM_RESELLER_${action.toUpperCase()}`, entityType: 'Reseller', entityId: id }, async (tx) => {
      const r = await tx.reseller.findUnique({ where: { id } });
      if (!r) throw notFound('Reseller');
      if (!from.includes(r.status)) {
        throw new AppError(409, 'INVALID_STATUS', `A ${r.status.toLowerCase()} reseller cannot be ${action === 'reactivate' ? 'reactivated' : `${action}d`}.`);
      }
      const data = await run(tx, req, id, req.body);
      if (Object.keys(data).length) await tx.reseller.update({ where: { id }, data });
      await writeResellerAudit(tx, req, { resellerId: id, action: `RESELLER_${action.toUpperCase()}`, entityType: 'Reseller', entityId: id, metadata: { from: r.status, body: (req.body ?? {}) as Prisma.InputJsonValue } });
      return resellerDetail(tx, id);
    });
    clearAuthCache();
    res.json(result);
  });
}

statusAction('approve', ['PENDING'], async (tx, req, id, body) => {
  const input = parse(approveResellerSchema, body);
  const plan = await activePlan(tx, input.planCode);
  await startLicence(tx, id, plan.id, input.billingCycle, input.startWithTrial);
  return { status: 'ACTIVE', approvedAt: new Date(), approvedById: req.actor!.userId, rejectedAt: null, rejectionReason: null };
});
statusAction('reject', ['PENDING'], async (_tx, _req, _id, body) => {
  const { reason } = parse(resellerReasonSchema, body);
  return { status: 'REJECTED', rejectedAt: new Date(), rejectionReason: reason };
});
// A MANUAL suspension is never lifted by a payment; only "reactivate" lifts it.
statusAction('suspend', ['ACTIVE'], async (_tx, _req, _id, body) => {
  const { reason } = parse(resellerReasonSchema, body);
  return { status: 'SUSPENDED', suspendedAt: new Date(), suspensionReason: reason, suspensionKind: 'MANUAL' };
});
// Done by the database (also restarts a lapsed licence period and invoices it).
statusAction('reactivate', ['SUSPENDED'], async (tx, _req, id) => {
  await reactivateReseller(tx, id);
  return {};
});

// ---------------------------------------------------------------- companies
async function currentLink(tx: Tx, companyId: string) {
  return tx.resellerAgency.findFirst({ where: { companyId, detachedAt: null } });
}

platformResellersRouter.post('/:id/companies', manage, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(attachCompanySchema, req.body);
  const result = await withPlatformAccess(req, { companyId: input.companyId, action: 'PLATFORM_COMPANY_ATTACHED_TO_RESELLER', entityType: 'Company', entityId: input.companyId, metadata: { resellerId: id } }, async (tx) => {
    if (!(await tx.company.count({ where: { id: input.companyId } }))) throw notFound('Company');
    if (await currentLink(tx, input.companyId)) throw conflict('This company already has a reseller. Move it instead.', 'ALREADY_LINKED');
    await tx.resellerAgency.create({ data: { resellerId: id, companyId: input.companyId, addedByType: 'PLATFORM_USER', addedById: req.actor!.userId, note: input.note } });
    await writeResellerAudit(tx, req, { resellerId: id, companyId: input.companyId, action: 'RESELLER_COMPANY_ATTACHED', entityType: 'Company', entityId: input.companyId });
    return resellerDetail(tx, id);
  });
  clearAuthCache();
  res.status(201).json(result);
});

platformResellersRouter.post('/companies/:id/detach', manage, async (req: Request, res: Response) => {
  const { id: companyId } = parse(uuidParamSchema, req.params);
  const { reason } = parse(resellerReasonSchema, req.body);
  await withPlatformAccess(req, { companyId, action: 'PLATFORM_COMPANY_DETACHED_FROM_RESELLER', entityType: 'Company', entityId: companyId, metadata: { reason } }, async (tx) => {
    const link = await currentLink(tx, companyId);
    if (!link) throw conflict('This company is not managed by a reseller.', 'NOT_LINKED');
    await tx.resellerAgency.update({ where: { id: link.id }, data: { detachedAt: new Date(), detachedReason: reason } });
    await writeResellerAudit(tx, req, { resellerId: link.resellerId, companyId, action: 'RESELLER_COMPANY_DETACHED', entityType: 'Company', entityId: companyId, metadata: { reason } });
  });
  clearAuthCache();
  res.json({ companyId, resellerId: null });
});

platformResellersRouter.post('/companies/:id/move', manage, async (req: Request, res: Response) => {
  const { id: companyId } = parse(uuidParamSchema, req.params);
  const input = parse(moveCompanySchema, req.body);
  await withPlatformAccess(req, { companyId, action: 'PLATFORM_COMPANY_MOVED', entityType: 'Company', entityId: companyId, metadata: input }, async (tx) => {
    const link = await currentLink(tx, companyId);
    if (link?.resellerId === input.toResellerId) throw conflict('The company is already with this reseller.', 'NO_CHANGE');
    if (link) {
      await tx.resellerAgency.update({ where: { id: link.id }, data: { detachedAt: new Date(), detachedReason: input.reason } });
      await writeResellerAudit(tx, req, { resellerId: link.resellerId, companyId, action: 'RESELLER_COMPANY_MOVED_OUT', entityType: 'Company', entityId: companyId, metadata: input });
    }
    if (input.toResellerId) {
      await tx.resellerAgency.create({ data: { resellerId: input.toResellerId, companyId, addedByType: 'PLATFORM_USER', addedById: req.actor!.userId, note: input.reason } });
      await writeResellerAudit(tx, req, { resellerId: input.toResellerId, companyId, action: 'RESELLER_COMPANY_MOVED_IN', entityType: 'Company', entityId: companyId, metadata: { from: link?.resellerId ?? null } });
    }
  });
  clearAuthCache();
  res.json({ companyId, resellerId: input.toResellerId });
});


/** Remove a reseller's domain (e.g. a disputed or abusive claim). The reseller can add it again only by re-verifying. */
platformResellersRouter.delete('/:id/domains/:domainId', manage, async (req: Request, res: Response) => {
  const { id, domainId } = parse(z.object({ id: z.uuid(), domainId: z.uuid() }), req.params);
  await removeDomain(req, domainId, 'PLATFORM', id);
  await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_DOMAIN_REMOVED', entityType: 'ResellerDomain', entityId: domainId, metadata: { resellerId: id } }, async () => undefined);
  res.status(204).end();
});
// ---------------------------------------------------------------- KYC review
platformResellersRouter.get('/:id/documents', read, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json({ data: await platformKycList(id) });
});

platformResellersRouter.get('/documents/:id/download', read, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const link = await platformKycDownload(id);
  await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_KYC_DOWNLOADED', entityType: 'ResellerDocument', entityId: id }, async () => undefined);
  res.json(link);
});

platformResellersRouter.post('/documents/:id/review', manage, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(reviewPartnerDocumentSchema, req.body);
  res.json(await reviewKyc(req, id, input.status, input.note));
});