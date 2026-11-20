/** Company-side billing: /subscriptions/* and /payments/* (company host). */
import { Router, type Request, type Response } from 'express';
import {
  checkoutSchema,
  mockPaymentOutcomeSchema,
  uuidParamSchema,
  type BillingOverview,
  type CheckoutResponse,
  type InvoiceDto,
} from '@rems/shared-types';
import { env } from '../../config/env.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { getSettings } from '../../shared/platform-settings.js';
import { parse } from '../../shared/validation.js';
import { dec, iso } from '../../shared/counters.js';
import { cancelSubscription, checkout, latestSubscription, processProviderEvent } from './billing.service.js';
import { usageWithLimits } from './entitlements.js';
import { paymentInclude, subInclude, toPaymentDto, toSubscriptionDto } from './mappers.js';

/**
 * A company provided by a reseller is billed by that reseller: no platform checkout, renewal,
 * cancellation or mock payment (the UI shows "Provided by <reseller>" instead).
 */
const blockIfManagedByReseller = (req: Request, _res: Response, next: () => void) => {
  if (req.method !== 'GET' && req.subscription?.managedBy) {
    throw new AppError(
      409,
      'MANAGED_BY_RESELLER',
      `Your plan is provided by ${req.subscription.managedBy.resellerName}. Please contact them for billing.`,
      req.subscription.managedBy,
    );
  }
  next();
};

export const subscriptionsRouter = Router();
subscriptionsRouter.use(blockIfManagedByReseller);

subscriptionsRouter.get('/', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const body: BillingOverview = await db.tenant(companyId, async (tx) => {
    const [current, usage, payments] = await Promise.all([
      latestSubscription(tx, companyId),
      usageWithLimits(tx, companyId),
      tx.subscriptionPayment.findMany({
        where: { companyId },
        include: paymentInclude,
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    return {
      current: current ? toSubscriptionDto(current) : null,
      access: req.subscription?.access ?? 'READ_ONLY',
      usage,
      payments: payments.map(toPaymentDto),
    };
  });
  res.json(body);
});

subscriptionsRouter.post('/checkout', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  const input = parse(checkoutSchema, req.body);
  const payment = await checkout(req, companyOf(req).id, input.planCode, input.billingCycle);
  const body: CheckoutResponse = { payment, provider: 'MOCK' };
  res.status(201).json(body);
});

/** Renew the current plan and billing cycle. */
subscriptionsRouter.post('/renew', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const current = await db.tenant(companyId, (tx) => latestSubscription(tx, companyId));
  if (!current) throw badRequest('There is no subscription to renew. Choose a plan instead.');
  const payment = await checkout(req, companyId, current.plan.code, current.billingCycle);
  res.status(201).json({ payment, provider: 'MOCK' } satisfies CheckoutResponse);
});

subscriptionsRouter.get('/invoices/:id', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const company = companyOf(req);
  const settings = await getSettings();
  const p = await db.tenant(company.id, (tx) =>
    tx.subscriptionPayment.findFirst({
      where: { id, companyId: company.id, status: 'SUCCESS' },
      include: { plan: true, company: true },
    }),
  );
  if (!p || !p.invoiceNumber) throw notFound('Invoice');
  const body: InvoiceDto = {
    invoiceNumber: p.invoiceNumber,
    issuedAt: (p.paidAt ?? p.createdAt).toISOString(),
    seller: { name: settings.sellerName, gstin: settings.sellerGstin, address: settings.sellerAddress },
    buyer: {
      name: p.company.name,
      legalName: p.company.legalName,
      gstin: p.company.gstin,
      address: [p.company.address, p.company.city, p.company.state, p.company.pincode].filter(Boolean).join(', ') || null,
    },
    line: {
      description: `${p.plan.name} plan – ${p.billingCycle === 'ANNUAL' ? 'annual' : 'monthly'} subscription`,
      periodStart: iso(p.periodStart),
      periodEnd: iso(p.periodEnd),
    },
    amount: dec(p.amount)!,
    gstRate: dec(p.gstRate)!,
    taxAmount: dec(p.taxAmount)!,
    totalAmount: dec(p.totalAmount)!,
    gstInclusive: p.gstInclusive,
    paymentId: p.id,
  };
  res.json(body);
});

subscriptionsRouter.get('/:id', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const sub = await db.tenant(companyId, (tx) => tx.subscription.findFirst({ where: { id, companyId }, include: subInclude }));
  if (!sub) throw notFound('Subscription');
  res.json(toSubscriptionDto(sub));
});

subscriptionsRouter.post('/:id/cancel', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const sub = await cancelSubscription(req, companyOf(req).id, id);
  res.json(toSubscriptionDto(sub));
});

// ------------------------------------------------------------------ payments

export const paymentsRouter = Router();
paymentsRouter.use(blockIfManagedByReseller);

/**
 * Mock payment provider (development / demo only). Simulates the provider's callback for a
 * checkout of THIS company. The real provider (Razorpay, Phase 7) will call a signed webhook instead.
 */
paymentsRouter.post('/mock/:id/complete', requirePermission('subscription:manage'), async (req: Request, res: Response) => {
  if (env.PAYMENT_PROVIDER !== 'mock' || env.NODE_ENV === 'production') {
    throw new AppError(404, 'ROUTE_NOT_FOUND', 'Mock payments are disabled.');
  }
  const { id } = parse(uuidParamSchema, req.params);
  const { outcome } = parse(mockPaymentOutcomeSchema, req.body);
  const companyId = companyOf(req).id;
  const payment = await db.tenant(companyId, (tx) => tx.subscriptionPayment.findFirst({ where: { id, companyId } }));
  if (!payment) throw notFound('Payment');

  const result = await processProviderEvent({
    provider: 'MOCK',
    eventId: `mock_${payment.id}`,
    eventType: outcome === 'SUCCESS' ? 'payment.captured' : 'payment.failed',
    paymentId: payment.id,
    failureReason: outcome === 'FAILED' ? 'Declined by mock provider' : undefined,
    payload: { paymentId: payment.id, outcome },
  });
  const updated = await db.tenant(companyId, (tx) =>
    tx.subscriptionPayment.findUniqueOrThrow({ where: { id }, include: paymentInclude }),
  );
  res.json({ duplicate: result.duplicate, payment: toPaymentDto(updated) });
});
