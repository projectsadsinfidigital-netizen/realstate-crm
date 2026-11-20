/**
 * Super Admin / Finance: reseller licence billing (platform host, /platform/reseller-billing).
 *
 *   GET   /plans   POST /plans   PATCH /plans/:id         partner packages       reseller_billing:manage (GET: resellers:read)
 *   PATCH /resellers/:id/licence                          upgrade / downgrade, custom pricing (next invoice)
 *   GET   /invoices   GET /invoices/:id                   all licence invoices   resellers:read
 *   POST  /invoices/:id/payments                          manual UPI / bank      reseller_billing:manage (Idempotency-Key header)
 *   POST  /invoices/:id/void                              unpaid only            reseller_billing:manage
 *   POST  /run                                            run billing now        reseller_billing:manage
 *   GET   /settings   PATCH /settings                     trial, grace, terms, reminders, message rates
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  changeResellerLicenceSchema,
  createResellerPlanSchema,
  paginationQuerySchema,
  RESELLER_INVOICE_STATUSES,
  recordResellerPaymentSchema,
  resellerBillingSettingsSchema,
  updateResellerPlanSchema,
  uuidParamSchema,
  voidResellerInvoiceSchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { db } from '../../shared/db.js';
import { badRequest, conflict, notFound } from '../../shared/errors.js';
import { parse } from '../../shared/validation.js';
import { withPlatformAccess } from '../audit-logs/audit.service.js';
import { idempotencyKeyOf, invoiceDetailInclude, notFoundInvoice, recordPayment, runResellerBilling, toInvoiceDto, voidInvoice } from './billing.service.js';
import { invoicePdfLink } from './files.service.js';
import { licenceSummary, RESELLER_SETTING_KEYS, resellerSettings, toPlanDto, writeResellerAudit } from './reseller-common.js';

export const platformResellerBillingRouter = Router();
const read = requirePermission('platform:resellers:read');
const billing = requirePermission('platform:reseller_billing:manage');
const dec = (v: string) => new Prisma.Decimal(v);

// ---------------------------------------------------------------- packages
platformResellerBillingRouter.get('/plans', read, async (_req: Request, res: Response) => {
  const plans = await db.platform((tx) => tx.resellerPlan.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { subscriptions: true } } } }));
  res.json({ data: plans.map((p) => ({ ...toPlanDto(p), status: p.status, isPublic: p.isPublic, sortOrder: p.sortOrder, resellers: p._count.subscriptions })) });
});

platformResellerBillingRouter.post('/plans', billing, async (req: Request, res: Response) => {
  const input = parse(createResellerPlanSchema, req.body);
  const plan = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_PLAN_CREATED', entityType: 'ResellerPlan', metadata: { code: input.code } }, async (tx) => {
    if (await tx.resellerPlan.count({ where: { code: input.code } })) throw conflict('A package with this code already exists.', 'DUPLICATE');
    return tx.resellerPlan.create({
      data: {
        code: input.code,
        name: input.name,
        description: input.description,
        includedCompanies: input.includedCompanies,
        isCustom: input.includedCompanies === null,
        monthlyPrice: dec(input.monthlyPrice),
        annualPrice: dec(input.annualPrice ?? dec(input.monthlyPrice).times(10).toFixed(2)),
        extraCompanyPrice: dec(input.extraCompanyPrice),
        isFeatured: input.isFeatured,
        isPublic: input.isPublic,
        sortOrder: input.sortOrder,
        features: input.features,
      },
    });
  });
  res.status(201).json(toPlanDto(plan));
});

platformResellerBillingRouter.patch('/plans/:id', billing, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(updateResellerPlanSchema, req.body);
  const plan = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_PLAN_UPDATED', entityType: 'ResellerPlan', entityId: id, metadata: input }, async (tx) => {
    if (!(await tx.resellerPlan.count({ where: { id } }))) throw notFound('Package');
    // Prices change for future invoices only; issued invoices keep their amounts (database guard).
    return tx.resellerPlan.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.includedCompanies !== undefined ? { includedCompanies: input.includedCompanies, isCustom: input.includedCompanies === null } : {}),
        ...(input.monthlyPrice !== undefined ? { monthlyPrice: dec(input.monthlyPrice) } : {}),
        ...(input.annualPrice !== undefined ? { annualPrice: dec(input.annualPrice) } : input.monthlyPrice !== undefined ? { annualPrice: dec(input.monthlyPrice).times(10) } : {}),
        ...(input.extraCompanyPrice !== undefined ? { extraCompanyPrice: dec(input.extraCompanyPrice) } : {}),
        ...(input.isFeatured !== undefined ? { isFeatured: input.isFeatured } : {}),
        ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.features !== undefined ? { features: input.features } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });
  });
  res.json({ ...toPlanDto(plan), status: plan.status, isPublic: plan.isPublic });
});

// ---------------------------------------------------------------- licence change
platformResellerBillingRouter.patch('/resellers/:id/licence', billing, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(changeResellerLicenceSchema, req.body);
  const result = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_LICENCE_CHANGED', entityType: 'Reseller', entityId: id, metadata: input }, async (tx) => {
    const sub = await tx.resellerSubscription.findUnique({ where: { resellerId: id }, include: { plan: true } });
    if (!sub) throw conflict('This reseller has no licence yet. Approve it first.', 'NO_LICENCE');
    const plan = await tx.resellerPlan.findUnique({ where: { code: input.planCode.toUpperCase() } });
    if (!plan || plan.status !== 'ACTIVE') throw badRequest('This partner package is not available.');
    const pick = <T>(v: T | undefined, current: T | null, keep: boolean) => (v !== undefined ? v : keep ? current : null);
    const samePlan = plan.id === sub.planId;
    const data = {
      planId: plan.id,
      billingCycle: input.billingCycle ?? sub.billingCycle,
      // Custom values carry over only while the package stays the same.
      customMonthlyPrice: pick(input.customMonthlyPrice === null ? null : input.customMonthlyPrice ? dec(input.customMonthlyPrice) : undefined, sub.customMonthlyPrice, samePlan),
      customAnnualPrice: pick(input.customAnnualPrice === null ? null : input.customAnnualPrice ? dec(input.customAnnualPrice) : undefined, sub.customAnnualPrice, samePlan),
      customIncludedCompanies: pick(input.customIncludedCompanies, sub.customIncludedCompanies, samePlan),
      customExtraCompanyPrice: pick(input.customExtraCompanyPrice === null ? null : input.customExtraCompanyPrice ? dec(input.customExtraCompanyPrice) : undefined, sub.customExtraCompanyPrice, samePlan),
    };
    // Enterprise / custom packages: the price agreed with the reseller must be at least the floor.
    if (plan.isCustom) {
      const cycle = data.billingCycle;
      const price = cycle === 'ANNUAL' ? data.customAnnualPrice : data.customMonthlyPrice;
      const floor = cycle === 'ANNUAL' ? plan.annualPrice : plan.monthlyPrice;
      if (!price || price.lessThan(floor)) {
        throw badRequest(`The custom ${cycle.toLowerCase()} price must be at least ₹${floor.toFixed(2)} for ${plan.name}.`);
      }
      if (data.customIncludedCompanies === null) throw badRequest(`Set how many companies are included for ${plan.name}.`);
    }
    await tx.resellerSubscription.update({ where: { id: sub.id }, data });
    await writeResellerAudit(tx, req, {
      resellerId: id,
      action: 'RESELLER_LICENCE_CHANGED',
      entityType: 'ResellerSubscription',
      entityId: sub.id,
      metadata: { from: { plan: sub.plan.code, cycle: sub.billingCycle }, to: { plan: plan.code, cycle: data.billingCycle }, custom: input, reason: input.reason ?? null } as never,
    });
    return licenceSummary(tx, id);
  });
  res.json(result);
});

// ---------------------------------------------------------------- invoices
const invoiceQuery = paginationQuerySchema.extend({
  status: z.enum(RESELLER_INVOICE_STATUSES).optional(),
  resellerId: z.uuid().optional(),
});

platformResellerBillingRouter.get('/invoices', read, async (req: Request, res: Response) => {
  const q = parse(invoiceQuery, req.query);
  const where: Prisma.ResellerInvoiceWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.resellerId ? { resellerId: q.resellerId } : {}),
    ...(q.search ? { invoiceNumber: { contains: q.search, mode: 'insensitive' } } : {}),
  };
  const result = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_INVOICES_LISTED', entityType: 'ResellerInvoice' }, async (tx) => {
    const [rows, total, outstanding] = await Promise.all([
      tx.resellerInvoice.findMany({ where, orderBy: { issuedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { reseller: { select: { name: true } } } }),
      tx.resellerInvoice.count({ where }),
      tx.resellerInvoice.aggregate({ where: { status: { in: ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] } }, _sum: { totalAmount: true, amountPaid: true } }),
    ]);
    return {
      data: rows.map((r) => toInvoiceDto(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
      outstanding: (outstanding._sum.totalAmount ?? new Prisma.Decimal(0)).minus(outstanding._sum.amountPaid ?? 0).toFixed(2),
    };
  });
  res.json(result);
});

platformResellerBillingRouter.get('/invoices/:id', read, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const inv = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_INVOICE_VIEWED', entityType: 'ResellerInvoice', entityId: id }, (tx) =>
    tx.resellerInvoice.findUnique({ where: { id }, include: invoiceDetailInclude }),
  );
  if (!inv) throw notFoundInvoice();
  res.json(toInvoiceDto(inv, true));
});

platformResellerBillingRouter.post('/invoices/:id/payments', billing, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(recordResellerPaymentSchema, req.body);
  const result = await recordPayment(id, input, idempotencyKeyOf(req));
  res.status(result.replay ? 200 : 201).json(result);
});

platformResellerBillingRouter.post('/invoices/:id/void', billing, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { reason } = parse(voidResellerInvoiceSchema, req.body);
  res.json(await voidInvoice(id, reason));
});

platformResellerBillingRouter.post('/run', billing, async (_req: Request, res: Response) => {
  res.json(await runResellerBilling());
});

// ---------------------------------------------------------------- settings
platformResellerBillingRouter.get('/settings', read, async (_req: Request, res: Response) => {
  res.json(await db.platform(resellerSettings));
});

platformResellerBillingRouter.patch('/settings', billing, async (req: Request, res: Response) => {
  const input = parse(resellerBillingSettingsSchema, req.body);
  const result = await withPlatformAccess(req, { companyId: null, action: 'PLATFORM_RESELLER_SETTINGS_UPDATED', entityType: 'PlatformSetting', metadata: input as never }, async (tx) => {
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined || !RESELLER_SETTING_KEYS.includes(key as never)) continue;
      await tx.platformSetting.upsert({
        where: { key },
        create: { key, value: value as Prisma.InputJsonValue, updatedById: req.actor!.userId },
        update: { value: value as Prisma.InputJsonValue, updatedById: req.actor!.userId },
      });
    }
    return resellerSettings(tx);
  });
  res.json(result);
});

platformResellerBillingRouter.get('/invoices/:id/pdf', read, async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await invoicePdfLink((tx) => tx.resellerInvoice.findUnique({ where: { id }, include: { items: true } }), (fn) => db.platform(fn)));
});