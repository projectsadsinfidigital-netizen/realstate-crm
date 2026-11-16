import { annualSavings, type PlanDto, type PlanModule, type SubscriptionDto, type SubscriptionPaymentDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { dec, iso } from '../../shared/counters.js';
import { planLimitsOf } from './entitlements.js';

export const planInclude = { features: true, limits: true } as const;
type PlanRow = Prisma.PlanGetPayload<{ include: typeof planInclude }>;

export function toPlanDto(p: PlanRow): PlanDto {
  const monthly = dec(p.monthlyPrice)!;
  const annual = dec(p.annualPrice)!;
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    monthlyPrice: monthly,
    annualPrice: annual,
    annualSavings: annualSavings(monthly, annual),
    currency: p.currency,
    limits: planLimitsOf(p.limits),
    supportLevel: p.supportLevel,
    status: p.status,
    sortOrder: p.sortOrder,
    modules: p.features.length ? (p.features.filter((f) => f.enabled).map((f) => f.featureKey) as PlanModule[]) : null,
  };
}

type SubRow = Prisma.SubscriptionGetPayload<{ include: { plan: { select: { id: true; code: true; name: true } } } }>;

export function toSubscriptionDto(s: SubRow): SubscriptionDto {
  return {
    id: s.id,
    status: s.status,
    billingCycle: s.billingCycle,
    priceSnapshot: dec(s.priceSnapshot)!,
    currentPeriodStart: s.currentPeriodStart.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString(),
    trialEndsAt: iso(s.trialEndsAt),
    graceEndsAt: iso(s.graceEndsAt),
    cancelledAt: iso(s.cancelledAt),
    plan: s.plan,
    createdAt: s.createdAt.toISOString(),
  };
}

type PayRow = Prisma.SubscriptionPaymentGetPayload<{
  include: { plan: { select: { code: true; name: true } }; company: { select: { name: true } } };
}>;

export function toPaymentDto(p: PayRow): SubscriptionPaymentDto {
  return {
    id: p.id,
    companyId: p.companyId,
    companyName: p.company.name,
    planCode: p.plan.code,
    planName: p.plan.name,
    billingCycle: p.billingCycle,
    purpose: p.purpose,
    amount: dec(p.amount)!,
    taxAmount: dec(p.taxAmount)!,
    totalAmount: dec(p.totalAmount)!,
    gstRate: dec(p.gstRate)!,
    gstInclusive: p.gstInclusive,
    status: p.status,
    provider: p.provider,
    providerOrderId: p.providerOrderId,
    invoiceNumber: p.invoiceNumber,
    paidAt: iso(p.paidAt),
    failureReason: p.failureReason,
    createdAt: p.createdAt.toISOString(),
  };
}

export const paymentInclude = {
  plan: { select: { code: true, name: true } },
  company: { select: { name: true } },
} as const;
export const subInclude = { plan: { select: { id: true, code: true, name: true } } } as const;
