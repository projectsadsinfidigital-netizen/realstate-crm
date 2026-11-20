/**
 * Reseller portal API (host partners.<root>; verified reseller domains in Phase 4).
 *
 *   GET   /me                       session + licence           any status
 *   GET   /dashboard                usage, company counts       any status (companies need ACTIVE)
 *   GET   /plans                    partner packages
 *   GET   /profile  PATCH /profile  reseller profile            PATCH: admin, ACTIVE or PENDING
 *   GET   /companies                companies (staff: assigned) ACTIVE
 *   POST  /companies                register a builder          ACTIVE
 *   GET   /companies/:id
 *   POST  /companies/:id/status     pause / resume              admin
 *   GET   /team   POST /team        team                        POST: admin
 *   PATCH /team/:id   PUT /team/:id/companies                   admin
 *   GET   /activity                 reseller audit log          admin
 *   GET   /invoices  /invoices/:id  licence invoices            admin (also while suspended)
 *   GET   /notifications  POST /notifications/:id/read | read-all
 *   GET   /branding  PUT /branding  white label               PUT: admin, ACTIVE
 *   GET   /domains   POST /domains  custom domains            admin; POST /domains/:id/verify | primary, DELETE
 *   POST  /branding/logo  DELETE    logo (public bucket)      admin, ACTIVE
 *   GET   /documents  POST  DELETE  KYC (private)             admin; upload while PENDING or ACTIVE
 *   GET   /documents/:id/download   60-second signed link
 *   GET   /companies/:id/documents  POST  …/:docId/download   company papers (agreements)
 *   GET   /invoices/:id/pdf         licence invoice PDF (signed link; generated once)
 */
import { Router, type Request, type Response } from 'express';
import {
  paginationQuerySchema,
  partnerDocumentUploadSchema,
  resellerAssignmentsSchema,
  resellerBrandingSchema,
  resellerCompanyStatusSchema,
  resellerDomainClaimSchema,
  resellerCreateCompanySchema,
  resellerInviteSchema,
  resellerProfileSchema,
  resellerTeamUpdateSchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { db } from '../../shared/db.js';
import { AppError } from '../../shared/errors.js';
import { parse } from '../../shared/validation.js';
import { authenticateReseller, requireActiveReseller, requireResellerAdmin, resellerOf } from './reseller-auth.js';
import { licenceSummary, toPlanDto, writeResellerAudit } from './reseller-common.js';
import { notFoundInvoice, toInvoiceDto } from './billing.service.js';
import { getBranding, saveBranding } from './branding.js';
import { claimDomain, listDomains, removeDomain, setPrimary, verifyDomain } from './domains.service.js';
import {
  agencyDocDownload,
  archiveKyc,
  invoicePdfLink,
  kycDownload,
  listAgencyDocs,
  listKyc,
  removeLogo,
  uploadAgencyDoc,
  uploadKyc,
  uploadLogo,
} from './files.service.js';
import { singleFile } from '../../shared/upload.js';
import type { Tx } from '../../shared/db.js';
import { z } from 'zod';
import {
  createCompany,
  getCompany,
  inviteMember,
  listCompanies,
  setAssignments,
  setCompanyStatus,
  team,
  updateMember,
} from './portal.service.js';

export const resellerPortalRouter = Router();
resellerPortalRouter.use(authenticateReseller);

resellerPortalRouter.get('/me', async (req: Request, res: Response) => {
  const r = resellerOf(req);
  const licence = await db.system((tx) => licenceSummary(tx, r.resellerId));
  res.json({ ...r, licence });
});

resellerPortalRouter.get('/dashboard', async (req: Request, res: Response) => {
  const r = resellerOf(req);
  const licence = await db.system((tx) => licenceSummary(tx, r.resellerId));
  const companies = r.resellerStatus === 'ACTIVE' ? await db.reseller(r.resellerUserId, listCompanies) : [];
  const byStatus = companies.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {});
  const nextPlan =
    licence && licence.includedCompanies !== null && licence.extraCompanies > 0
      ? await db.system((tx) =>
          tx.resellerPlan.findFirst({
            where: { status: 'ACTIVE', isPublic: true, isCustom: false, includedCompanies: { gte: licence.companiesUsed } },
            orderBy: { includedCompanies: 'asc' },
          }),
        )
      : null;
  res.json({
    reseller: { id: r.resellerId, name: r.resellerName, status: r.resellerStatus },
    licence,
    companies: { total: companies.length, byStatus },
    recentCompanies: companies.slice(0, 5),
    /** Shown when extras are being billed and a bigger package exists. */
    upgradeSuggestion: nextPlan ? toPlanDto(nextPlan) : null,
  });
});

resellerPortalRouter.get('/plans', async (_req: Request, res: Response) => {
  const plans = await db.system((tx) => tx.resellerPlan.findMany({ where: { status: 'ACTIVE', isPublic: true }, orderBy: { sortOrder: 'asc' } }));
  res.json({ data: plans.map(toPlanDto) });
});

// ---------------------------------------------------------------- profile
const profileSelect = {
  id: true, slug: true, name: true, legalName: true, email: true, phone: true, gstin: true, pan: true,
  address: true, city: true, state: true, pincode: true, status: true, createdAt: true, approvedAt: true,
} as const;

resellerPortalRouter.get('/profile', async (req: Request, res: Response) => {
  const r = resellerOf(req);
  res.json(await db.reseller(r.resellerUserId, (tx) => tx.reseller.findFirstOrThrow({ select: profileSelect })));
});

resellerPortalRouter.patch('/profile', requireResellerAdmin, async (req: Request, res: Response) => {
  const r = resellerOf(req);
  if (r.resellerStatus === 'SUSPENDED') throw new AppError(403, 'RESELLER_NOT_ACTIVE', 'Your partner account is suspended.');
  const input = parse(resellerProfileSchema, req.body);
  const data = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  // PENDING resellers edit through system mode (RLS lets only ACTIVE admins write); fields are whitelisted above.
  const run = r.resellerStatus === 'ACTIVE' ? db.reseller.bind(db, r.resellerUserId) : db.system.bind(db);
  const updated = await run(async (tx) => {
    const row = await tx.reseller.update({ where: { id: r.resellerId }, data, select: profileSelect });
    await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_PROFILE_UPDATED', entityType: 'Reseller', entityId: r.resellerId, metadata: data });
    return row;
  });
  res.json(updated);
});

// ---------------------------------------------------------------- companies
resellerPortalRouter.get('/companies', requireActiveReseller, async (req: Request, res: Response) => {
  res.json({ data: await db.reseller(resellerOf(req).resellerUserId, listCompanies) });
});

resellerPortalRouter.post('/companies', requireActiveReseller, async (req: Request, res: Response) => {
  const input = parse(resellerCreateCompanySchema, req.body);
  res.status(201).json(await createCompany(req, input));
});

resellerPortalRouter.get('/companies/:id', requireActiveReseller, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await db.reseller(resellerOf(req).resellerUserId, (tx) => getCompany(tx, id)));
});

resellerPortalRouter.post('/companies/:id/status', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(resellerCompanyStatusSchema, req.body);
  res.json(await setCompanyStatus(req, id, input.status, input.reason));
});

// ---------------------------------------------------------------- team
resellerPortalRouter.get('/team', requireActiveReseller, async (req: Request, res: Response) => {
  res.json({ data: await team(req) });
});

resellerPortalRouter.post('/team', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  res.status(201).json(await inviteMember(req, parse(resellerInviteSchema, req.body)));
});

resellerPortalRouter.patch('/team/:id', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await updateMember(req, id, parse(resellerTeamUpdateSchema, req.body)));
});

resellerPortalRouter.put('/team/:id/companies', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await setAssignments(req, id, parse(resellerAssignmentsSchema, req.body).companyIds));
});

// ---------------------------------------------------------------- branding & domains
resellerPortalRouter.get('/branding', async (req: Request, res: Response) => {
  res.json(await getBranding(req));
});

resellerPortalRouter.put('/branding', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  res.json(await saveBranding(req, parse(resellerBrandingSchema, req.body)));
});

resellerPortalRouter.get('/domains', requireResellerAdmin, async (req: Request, res: Response) => {
  res.json({ data: await listDomains(req) });
});

resellerPortalRouter.post('/domains', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  res.status(201).json(await claimDomain(req, parse(resellerDomainClaimSchema, req.body).hostname));
});

resellerPortalRouter.post('/domains/:id/verify', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await verifyDomain(req, id));
});

resellerPortalRouter.post('/domains/:id/primary', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await setPrimary(req, id));
});

resellerPortalRouter.delete('/domains/:id', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  await removeDomain(req, id, 'RESELLER');
  res.status(204).end();
});

// ---------------------------------------------------------------- files: logo, KYC, company documents
resellerPortalRouter.post('/branding/logo', requireActiveReseller, requireResellerAdmin, singleFile('reseller-logos'), async (req: Request, res: Response) => {
  res.status(201).json(await uploadLogo(req, req.file!));
});

resellerPortalRouter.delete('/branding/logo', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  await removeLogo(req);
  res.status(204).end();
});

/** KYC can be uploaded while the application is pending (and while active), never while suspended. */
const kycWritable = (req: Request) => {
  if (!['PENDING', 'ACTIVE'].includes(resellerOf(req).resellerStatus)) {
    throw new AppError(403, 'RESELLER_NOT_ACTIVE', 'Documents cannot be changed while the account is suspended.');
  }
};

resellerPortalRouter.get('/documents', requireResellerAdmin, async (req: Request, res: Response) => {
  res.json({ data: await listKyc(req) });
});

resellerPortalRouter.post('/documents', requireResellerAdmin, singleFile('reseller-assets'), async (req: Request, res: Response) => {
  kycWritable(req);
  const meta = parse(partnerDocumentUploadSchema, req.body);
  res.status(201).json(await uploadKyc(req, req.file!, meta));
});

resellerPortalRouter.get('/documents/:id/download', requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await kycDownload(req, id));
});

resellerPortalRouter.delete('/documents/:id', requireResellerAdmin, async (req: Request, res: Response) => {
  kycWritable(req);
  const { id } = parse(uuidParamSchema, req.params);
  await archiveKyc(req, id);
  res.status(204).end();
});

const asPortal = (req: Request) => <T>(fn: (tx: Tx) => Promise<T>) => db.reseller(resellerOf(req).resellerUserId, fn);

resellerPortalRouter.get('/companies/:id/documents', requireActiveReseller, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  await db.reseller(resellerOf(req).resellerUserId, (tx) => getCompany(tx, id)); // 404 unless visible
  res.json({ data: await listAgencyDocs(asPortal(req), id) });
});

resellerPortalRouter.post('/companies/:id/documents', requireActiveReseller, singleFile('agency-documents'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const meta = parse(partnerDocumentUploadSchema, req.body);
  const r = resellerOf(req);
  await db.reseller(r.resellerUserId, (tx) => getCompany(tx, id));
  res.status(201).json(await uploadAgencyDoc(req, asPortal(req), id, req.file!, meta, { resellerId: r.resellerId, userId: null, resellerUserId: r.resellerUserId }));
});

resellerPortalRouter.get('/companies/:id/documents/:docId/download', requireActiveReseller, async (req: Request, res: Response) => {
  const { id, docId } = parse(z.object({ id: z.uuid(), docId: z.uuid() }), req.params);
  res.json(await agencyDocDownload(asPortal(req), id, docId));
});

resellerPortalRouter.get('/invoices/:id/pdf', requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await invoicePdfLink((tx) => tx.resellerInvoice.findUnique({ where: { id }, include: { items: true } }), asPortal(req)));
});

// ---------------------------------------------------------------- licence invoices (also while suspended)
resellerPortalRouter.get('/invoices', requireResellerAdmin, async (req: Request, res: Response) => {
  const q = parse(paginationQuerySchema, req.query);
  const [rows, total] = await db.reseller(resellerOf(req).resellerUserId, (tx) =>
    Promise.all([
      tx.resellerInvoice.findMany({ orderBy: { issuedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.resellerInvoice.count(),
    ]),
  );
  res.json({ data: rows.map((r) => toInvoiceDto(r)), page: q.page, pageSize: q.pageSize, total });
});

resellerPortalRouter.get('/invoices/:id', requireResellerAdmin, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const inv = await db.reseller(resellerOf(req).resellerUserId, (tx) =>
    tx.resellerInvoice.findUnique({ where: { id }, include: { items: true, payments: { orderBy: { createdAt: 'asc' } } } }),
  );
  if (!inv) throw notFoundInvoice();
  res.json(toInvoiceDto(inv, true));
});

// ---------------------------------------------------------------- notifications
resellerPortalRouter.get('/notifications', async (req: Request, res: Response) => {
  const rows = await db.reseller(resellerOf(req).resellerUserId, (tx) =>
    tx.resellerNotification.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
  );
  res.json({
    data: rows.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() })),
    unread: rows.filter((n) => !n.readAt).length,
  });
});

resellerPortalRouter.post('/notifications/read-all', async (req: Request, res: Response) => {
  const n = await db.reseller(resellerOf(req).resellerUserId, (tx) =>
    tx.resellerNotification.updateMany({ where: { readAt: null }, data: { readAt: new Date() } }),
  );
  res.json({ updated: n.count });
});

resellerPortalRouter.post('/notifications/:id/read', async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const n = await db.reseller(resellerOf(req).resellerUserId, async (tx) => {
    if (!(await tx.resellerNotification.count({ where: { id } }))) throw new AppError(404, 'NOT_FOUND', 'Notification not found.');
    return tx.resellerNotification.updateMany({ where: { id, readAt: null }, data: { readAt: new Date() } });
  });
  res.json({ updated: n.count });
});

// ---------------------------------------------------------------- activity
resellerPortalRouter.get('/activity', requireActiveReseller, requireResellerAdmin, async (req: Request, res: Response) => {
  const q = parse(paginationQuerySchema, req.query);
  const r = resellerOf(req);
  const [rows, total] = await db.reseller(r.resellerUserId, (tx) =>
    Promise.all([
      tx.resellerAuditLog.findMany({ orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.resellerAuditLog.count(),
    ]),
  );
  res.json({
    data: rows.map((a) => ({
      id: a.id,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      companyId: a.companyId,
      actorType: a.actorType,
      actorEmail: a.actorEmail,
      metadata: a.metadata,
      createdAt: a.createdAt.toISOString(),
    })),
    page: q.page,
    pageSize: q.pageSize,
    total,
  });
});
