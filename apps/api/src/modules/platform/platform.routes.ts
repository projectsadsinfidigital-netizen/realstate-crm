/** Super Admin: dashboard metrics, platform settings, all subscriptions and payments (platform host). */
import { Router, type Request, type Response } from 'express';
import {
  fromPaise,
  paginationQuerySchema,
  platformReportQuerySchema,
  platformSettingsSchema,
  reserveSubdomainSchema,
  toPaise,
  type Paginated,
  type PlatformDashboardDto,
  type SubscriptionPaymentDto,
} from '@rems/shared-types';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { db } from '../../shared/db.js';
import { readSettings, saveSettings } from '../../shared/platform-settings.js';
import { parse } from '../../shared/validation.js';
import { actorOf } from '../../shared/context.js';
import { writeAudit, withPlatformAccess } from '../audit-logs/audit.service.js';
import { runSubscriptionLifecycle } from '../subscriptions/billing.service.js';
import { paymentInclude, toPaymentDto, toSubscriptionDto } from '../subscriptions/mappers.js';
import { checkSubdomain, listSubdomains, releaseSubdomain, reserveSubdomain } from '../companies/admin-actions.js';
import { platformReports } from './reports.js';

export const platformRouter = Router();

/**
 * MRR = monthly-equivalent price of every company whose latest subscription is ACTIVE or
 * PAST_DUE (annual price / 12). Trials are excluded. ARR = MRR × 12.
 */
platformRouter.get('/dashboard', requirePermission('platform:reports:read'), async (req: Request, res: Response) => {
  const body: PlatformDashboardDto = await withPlatformAccess(
    req,
    { companyId: null, action: 'PLATFORM_DASHBOARD_VIEWED', entityType: 'Platform' },
    async (tx) => {
      const [companies, latest, collected, failed] = await Promise.all([
        tx.company.groupBy({ by: ['status'], _count: true }),
        tx.subscription.findMany({
          distinct: ['companyId'],
          orderBy: [{ companyId: 'asc' }, { createdAt: 'desc' }],
          select: { status: true, billingCycle: true, priceSnapshot: true },
        }),
        tx.subscriptionPayment.aggregate({ where: { status: 'SUCCESS' }, _sum: { totalAmount: true } }),
        tx.subscriptionPayment.count({ where: { status: 'FAILED' } }),
      ]);
      const count = (s: string) => companies.find((c) => c.status === s)?._count ?? 0;
      const paying = latest.filter((s) => s.status === 'ACTIVE' || s.status === 'PAST_DUE');
      let mrrPaise = 0n;
      for (const s of paying) {
        const p = toPaise(s.priceSnapshot.toFixed(2));
        mrrPaise += s.billingCycle === 'ANNUAL' ? (p + 6n) / 12n : p;
      }
      return {
        companies: {
          // Deleted (archived) companies are not counted.
          total: companies.reduce((n, c) => (c.status === 'ARCHIVED' ? n : n + c._count), 0),
          active: count('ACTIVE'),
          suspended: count('SUSPENDED'),
          trial: latest.filter((s) => s.status === 'TRIAL').length,
        },
        subscriptions: {
          active: latest.filter((s) => s.status === 'ACTIVE').length,
          pastDue: latest.filter((s) => s.status === 'PAST_DUE').length,
          expired: latest.filter((s) => s.status === 'EXPIRED').length,
          monthly: paying.filter((s) => s.billingCycle === 'MONTHLY').length,
          annual: paying.filter((s) => s.billingCycle === 'ANNUAL').length,
        },
        mrr: fromPaise(mrrPaise),
        arr: fromPaise(mrrPaise * 12n),
        collected: (collected._sum.totalAmount ?? 0).toFixed(2),
        failedPayments: failed,
      };
    },
  );
  res.json(body);
});

platformRouter.get('/settings', requirePermission('platform:settings:manage'), async (_req: Request, res: Response) => {
  res.json(await db.platform(readSettings));
});

platformRouter.put('/settings', requirePermission('platform:settings:manage'), async (req: Request, res: Response) => {
  const input = parse(platformSettingsSchema, req.body);
  const saved = await db.platform(async (tx) => {
    const before = await readSettings(tx);
    await saveSettings(tx, input, actorOf(req).userId);
    await writeAudit(tx, req, {
      companyId: null,
      action: 'PLATFORM_SETTINGS_UPDATED',
      entityType: 'PlatformSetting',
      metadata: { before, after: input },
    });
    return readSettings(tx);
  });
  res.json(saved);
});

const subsQuery = paginationQuerySchema.extend({
  status: z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'SUSPENDED', 'CANCELLED']).optional(),
});

platformRouter.get('/subscriptions', requirePermission('platform:subscriptions:manage'), async (req: Request, res: Response) => {
  const q = parse(subsQuery, req.query);
  const where: Prisma.SubscriptionWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.search ? { company: { name: { contains: q.search, mode: 'insensitive' } } } : {}),
  };
  const result = await withPlatformAccess(
    req,
    { companyId: null, action: 'PLATFORM_SUBSCRIPTIONS_LISTED', entityType: 'Subscription' },
    async (tx) => {
      const [rows, total] = await Promise.all([
        tx.subscription.findMany({
          where,
          include: { plan: { select: { id: true, code: true, name: true } }, company: { select: { id: true, name: true, slug: true } } },
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        tx.subscription.count({ where }),
      ]);
      return {
        data: rows.map((r) => ({ ...toSubscriptionDto(r), company: r.company })),
        page: q.page,
        pageSize: q.pageSize,
        total,
      };
    },
  );
  res.json(result);
});

const paymentsQuery = paginationQuerySchema.extend({
  status: z.enum(['CREATED', 'PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']).optional(),
});

platformRouter.get('/payments', requirePermission('platform:payments:read'), async (req: Request, res: Response) => {
  const q = parse(paymentsQuery, req.query);
  const where: Prisma.SubscriptionPaymentWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.search ? { company: { name: { contains: q.search, mode: 'insensitive' } } } : {}),
  };
  const result: Paginated<SubscriptionPaymentDto> = await withPlatformAccess(
    req,
    { companyId: null, action: 'PLATFORM_PAYMENTS_LISTED', entityType: 'SubscriptionPayment' },
    async (tx) => {
      const [rows, total] = await Promise.all([
        tx.subscriptionPayment.findMany({
          where,
          include: paymentInclude,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        tx.subscriptionPayment.count({ where }),
      ]);
      return { data: rows.map(toPaymentDto), page: q.page, pageSize: q.pageSize, total };
    },
  );
  res.json(result);
});

/** Revenue, growth, plan mix and top companies. ?from=YYYY-MM-DD&to=YYYY-MM-DD (default: last 12 months). */
platformRouter.get('/reports', requirePermission('platform:reports:read'), async (req: Request, res: Response) => {
  const q = parse(platformReportQuerySchema, req.query);
  res.json(
    await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_REPORTS_VIEWED', entityType: 'Platform', metadata: q }, (tx) => platformReports(tx, q)),
  );
});

// ------------------------------------------------------------------ subdomains

/** Every company's address (+ previous and custom domains) and the reserved list. */
platformRouter.get('/subdomains', requirePermission('platform:domains:manage'), async (req: Request, res: Response) => {
  res.json(await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_SUBDOMAINS_LISTED', entityType: 'Company' }, listSubdomains));
});

/** ?slug=…&companyId=… – is this address free (for that company)? */
platformRouter.get('/subdomains/check', requirePermission('platform:domains:manage'), async (req: Request, res: Response) => {
  const { slug, companyId } = parse(z.object({ slug: z.string().trim().toLowerCase().max(63), companyId: z.uuid().optional() }), req.query);
  res.json(await db.platform((tx) => checkSubdomain(tx, slug, companyId)));
});

platformRouter.post('/subdomains/reserved', requirePermission('platform:domains:manage'), async (req: Request, res: Response) => {
  const { label, reason } = parse(reserveSubdomainSchema, req.body);
  await db.platform((tx) => reserveSubdomain(req, tx, label, reason));
  res.status(201).json({ ok: true });
});

platformRouter.post('/subdomains/reserved/:label/release', requirePermission('platform:domains:manage'), async (req: Request, res: Response) => {
  const label = String(req.params.label).toLowerCase();
  const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(500) }), req.body);
  await db.platform((tx) => releaseSubdomain(req, tx, label, reason));
  res.json({ ok: true });
});

/** Runs the expiry / grace job immediately (it also runs on a timer). */
platformRouter.post('/jobs/subscription-lifecycle', requirePermission('platform:subscriptions:manage'), async (_req, res) => {
  res.json(await runSubscriptionLifecycle());
});
