/**
 * Super Admin actions on a company's address and subscription (Phase G). All audited, cross-tenant.
 *
 *  - change address: format + built-in reserved names + reserved table + other companies; the old
 *    address is kept reserved (linked to the company) so nobody else can take it over
 *  - extend: adds days from the end date, or from today if the period has already ended; restores access
 *  - change plan: switches plan / billing cycle immediately; no payment, refund or proration is created
 */
import type { Request } from 'express';
import { RESERVED_SLUGS, SLUG_PATTERN, type ReservedSubdomainDto, type SubdomainCheckDto, type SubdomainRowDto } from '@rems/shared-types';
import type { BillingCycle } from '../../generated/prisma/enums.js';
import type { Tx } from '../../shared/db.js';
import { AppError, conflict, notFound } from '../../shared/errors.js';
import { notifyRoles } from '../../shared/notify.js';
import { writeAudit } from '../audit-logs/audit.service.js';

const DAY = 86_400_000;

// ------------------------------------------------------------------ addresses

/** Why a label can't be used, or null if it is free (optionally ignoring one company's current address). */
export async function subdomainProblem(tx: Tx, slug: string, forCompanyId?: string): Promise<string | null> {
  if (!SLUG_PATTERN.test(slug)) return '3–32 lowercase letters, digits or hyphens; must start and end with a letter or digit.';
  if (RESERVED_SLUGS.includes(slug)) return 'Reserved for the platform.';
  const reserved = await tx.reservedSubdomain.findUnique({ where: { label: slug } });
  if (reserved && reserved.companyId !== forCompanyId) return `Reserved: ${reserved.reason}`;
  const owner = await tx.company.findUnique({ where: { slug }, select: { id: true, name: true } });
  if (owner && owner.id !== forCompanyId) return `Already used by ${owner.name}.`;
  if (owner && owner.id === forCompanyId) return 'This is already the company’s address.';
  return null;
}

export async function checkSubdomain(tx: Tx, slug: string, companyId?: string): Promise<SubdomainCheckDto> {
  const problem = await subdomainProblem(tx, slug, companyId);
  return { slug, available: !problem, problem };
}

export async function changeSubdomain(req: Request, tx: Tx, companyId: string, slug: string, reason: string) {
  const company = await tx.company.findUnique({ where: { id: companyId } });
  if (!company) throw notFound('Company');
  const problem = await subdomainProblem(tx, slug, companyId);
  if (problem) throw conflict(problem, 'SUBDOMAIN_UNAVAILABLE');
  const from = company.slug;
  // Moving back to one of its own previous addresses releases that reservation.
  await tx.reservedSubdomain.deleteMany({ where: { label: slug, companyId } });
  await tx.company.update({ where: { id: companyId }, data: { slug } });
  await tx.reservedSubdomain.upsert({
    where: { label: from },
    create: { label: from, reason: `Previous address of ${company.name}`, companyId, reservedByEmail: req.actor?.email ?? null },
    update: { reason: `Previous address of ${company.name}`, companyId },
  });
  await notifyRoles(tx, companyId, ['COMPANY_ADMIN'], {
    title: 'Your workspace address changed',
    message: `Your company workspace is now at ${slug} (was ${from}). Please update your bookmarks.`,
    type: 'COMPANY_ADDRESS',
  });
  await writeAudit(tx, req, {
    companyId,
    action: 'COMPANY_SUBDOMAIN_CHANGED',
    entityType: 'Company',
    entityId: companyId,
    isCrossTenant: true,
    metadata: { from, to: slug, reason },
  });
}

export async function listSubdomains(tx: Tx): Promise<{ companies: SubdomainRowDto[]; reserved: ReservedSubdomainDto[] }> {
  const [companies, reserved] = await Promise.all([
    tx.company.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true, status: true, domains: { select: { hostname: true, type: true, verifiedAt: true } } },
    }),
    tx.reservedSubdomain.findMany({ orderBy: { createdAt: 'desc' } }),
  ]);
  return {
    companies: companies.map((c) => ({
      companyId: c.id,
      companyName: c.name,
      slug: c.slug,
      status: c.status,
      previous: reserved.filter((r) => r.companyId === c.id).map((r) => r.label),
      customDomains: c.domains.filter((d) => d.type === 'CUSTOM').map((d) => ({ hostname: d.hostname, verified: !!d.verifiedAt })),
    })),
    reserved: [
      ...reserved.map((r) => ({ label: r.label, reason: r.reason, reservedBy: r.reservedByEmail, createdAt: r.createdAt.toISOString(), builtIn: false })),
      ...RESERVED_SLUGS.map((label) => ({ label, reason: 'Platform name', reservedBy: null, createdAt: '', builtIn: true })),
    ],
  };
}

export async function reserveSubdomain(req: Request, tx: Tx, label: string, reason: string) {
  const owner = await tx.company.findUnique({ where: { slug: label }, select: { name: true } });
  if (owner) throw conflict(`Already used by ${owner.name}.`, 'SUBDOMAIN_UNAVAILABLE');
  if (await tx.reservedSubdomain.findUnique({ where: { label } })) throw conflict('Already reserved.', 'SUBDOMAIN_UNAVAILABLE');
  await tx.reservedSubdomain.create({ data: { label, reason, reservedByEmail: req.actor?.email ?? null } });
  await writeAudit(tx, req, { companyId: null, action: 'SUBDOMAIN_RESERVED', entityType: 'ReservedSubdomain', entityId: null, metadata: { label, reason } });
}

export async function releaseSubdomain(req: Request, tx: Tx, label: string, reason: string) {
  if (RESERVED_SLUGS.includes(label)) throw new AppError(409, 'BUILT_IN', 'Built-in platform names cannot be released.');
  const r = await tx.reservedSubdomain.findUnique({ where: { label } });
  if (!r) throw notFound('Reserved address');
  await tx.reservedSubdomain.delete({ where: { label } });
  await writeAudit(tx, req, {
    companyId: r.companyId,
    action: 'SUBDOMAIN_RELEASED',
    entityType: 'ReservedSubdomain',
    entityId: null,
    isCrossTenant: !!r.companyId,
    metadata: { label, reason, wasReason: r.reason },
  });
}

// ------------------------------------------------------------------ subscription

async function latestSubscription(tx: Tx, companyId: string) {
  if (!(await tx.company.count({ where: { id: companyId } }))) throw notFound('Company');
  const sub = await tx.subscription.findFirst({ where: { companyId }, orderBy: { createdAt: 'desc' }, include: { plan: true } });
  if (!sub) throw new AppError(409, 'NO_SUBSCRIPTION', 'This company has no subscription yet.');
  return sub;
}

export async function extendSubscription(req: Request, tx: Tx, companyId: string, days: number, reason: string, now = new Date()) {
  const sub = await latestSubscription(tx, companyId);
  const wasTrial = sub.status === 'TRIAL' || (sub.status === 'EXPIRED' && !!sub.trialEndsAt && sub.trialEndsAt.getTime() >= sub.currentPeriodEnd.getTime());
  const currentEnd = wasTrial ? (sub.trialEndsAt ?? sub.currentPeriodEnd) : sub.currentPeriodEnd;
  const base = currentEnd > now ? currentEnd : now;
  const newEnd = new Date(base.getTime() + days * DAY);
  // Access comes back: expired / past-due subscriptions run again. Suspended and cancelled keep their status.
  const status = wasTrial ? 'TRIAL' : sub.status === 'EXPIRED' || sub.status === 'PAST_DUE' ? 'ACTIVE' : sub.status;
  await tx.subscription.update({
    where: { id: sub.id },
    data: { currentPeriodEnd: newEnd, ...(wasTrial ? { trialEndsAt: newEnd } : {}), status, graceEndsAt: null },
  });
  await notifyRoles(tx, companyId, ['COMPANY_ADMIN'], {
    title: 'Subscription extended',
    message: `Your ${sub.plan.name} subscription now runs until ${newEnd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}.`,
    type: 'SUBSCRIPTION',
    link: '/billing',
  });
  await writeAudit(tx, req, {
    companyId,
    action: 'SUBSCRIPTION_EXTENDED',
    entityType: 'Subscription',
    entityId: sub.id,
    isCrossTenant: true,
    metadata: { days, reason, fromEnd: currentEnd.toISOString(), toEnd: newEnd.toISOString(), fromStatus: sub.status, toStatus: status },
  });
}

export async function changePlan(req: Request, tx: Tx, companyId: string, planCode: string, billingCycle: BillingCycle, reason: string) {
  const sub = await latestSubscription(tx, companyId);
  const plan = await tx.plan.findUnique({ where: { code: planCode } });
  if (!plan || plan.status === 'ARCHIVED') throw new AppError(404, 'NOT_FOUND', 'Plan not found.');
  if (plan.id === sub.planId && billingCycle === sub.billingCycle) throw new AppError(409, 'NO_CHANGE', 'The company is already on this plan and billing cycle.');
  const price = billingCycle === 'ANNUAL' ? plan.annualPrice : plan.monthlyPrice;
  await tx.subscription.update({ where: { id: sub.id }, data: { planId: plan.id, billingCycle, priceSnapshot: price } });
  await notifyRoles(tx, companyId, ['COMPANY_ADMIN'], {
    title: 'Plan changed',
    message: `Your company is now on the ${plan.name} plan (${billingCycle === 'ANNUAL' ? 'annual' : 'monthly'}). New limits apply now.`,
    type: 'SUBSCRIPTION',
    link: '/billing',
  });
  await writeAudit(tx, req, {
    companyId,
    action: 'SUBSCRIPTION_PLAN_CHANGED',
    entityType: 'Subscription',
    entityId: sub.id,
    isCrossTenant: true,
    metadata: {
      reason,
      from: { plan: sub.plan.code, billingCycle: sub.billingCycle, price: sub.priceSnapshot.toFixed(2) },
      to: { plan: plan.code, billingCycle, price: price.toFixed(2) },
      note: 'Manual change by the platform – no charge, refund or proration created.',
    },
  });
}
