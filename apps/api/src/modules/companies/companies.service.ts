import type { Request } from 'express';
import {
  COMPANY_ROLE_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  ROLE_LABELS,
  type CompanyDetailDto,
  type RegisterCompanyInput,
  type UpdateCompanyInput,
} from '@rems/shared-types';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { authAdmin } from '../../shared/auth-admin.js';
import { getSettings } from '../../shared/platform-settings.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { usageWithLimits } from '../subscriptions/entitlements.js';
import { createDefaultCommissionSetup } from '../commissions/engine.js';
import { subInclude, toSubscriptionDto } from '../subscriptions/mappers.js';
import { latestClosureRequest } from './closure.js';

const DAY = 86_400_000;

/** Creates the built-in roles (OWNER first) for a company with their default permissions. Returns key → role id. */
export async function createDefaultRoles(tx: Tx, companyId: string) {
  const perms = new Map((await tx.permission.findMany({ select: { id: true, key: true } })).map((p) => [p.key, p.id]));
  const ids = new Map<string, string>();
  for (const key of COMPANY_ROLE_KEYS) {
    const role = await tx.role.create({
      data: {
        companyId,
        key,
        name: ROLE_LABELS[key],
        scope: 'COMPANY',
        isSystem: true,
        permissions: { create: DEFAULT_ROLE_PERMISSIONS[key].map((k) => ({ permissionId: perms.get(k)! })) },
      },
    });
    ids.set(key, role.id);
  }
  return ids;
}

export interface NewCompany {
  name: string;
  slug: string;
  email: string;
  phone: string | null;
  city: string | null;
  ownerName: string;
  ownerAuthUserId: string;
  now: Date;
}

/**
 * Creates an ACTIVE company with its built-in roles, default commission setup and owner user
 * (no subscription). Runs in the caller's (system-mode) transaction.
 */
export async function createCompanyWithOwner(tx: Tx, input: NewCompany) {
  const company = await tx.company.create({
    data: { name: input.name, slug: input.slug, email: input.email, phone: input.phone, city: input.city, status: 'ACTIVE' },
  });
  const roles = await createDefaultRoles(tx, company.id);
  await createDefaultCommissionSetup(tx, company.id, input.now);
  const user = await tx.user.create({
    data: { companyId: company.id, authUserId: input.ownerAuthUserId, email: input.email, fullName: input.ownerName, phone: input.phone },
  });
  // The person who registers the company is its owner (set before the OWNER role – a trigger checks this).
  await tx.company.update({ where: { id: company.id }, data: { ownerUserId: user.id } });
  await tx.userRole.create({ data: { userId: user.id, roleId: roles.get('OWNER')! } });
  return { company, user };
}

/** Taken by a company, or reserved (platform names, previous addresses of other companies). */
export async function isSlugTaken(tx: Tx, slug: string) {
  return (await tx.company.count({ where: { slug } })) + (await tx.reservedSubdomain.count({ where: { label: slug } })) > 0;
}

/**
 * Registers a company with its owner and a trial subscription.
 *  - self-service (public sign-up): the email must not already have an account
 *  - Super Admin: an existing account is linked (the person keeps their password)
 * If the database part fails, a newly created auth user is removed again.
 */
export async function registerCompany(req: Request, input: RegisterCompanyInput, mode: 'self' | 'platform') {
  const settings = await getSettings();
  const pre = await db.system(async (tx) => ({
    plan: await tx.plan.findUnique({ where: { code: input.planCode } }),
    // Taken by a company, or reserved (platform names, previous addresses of other companies).
    slugTaken: (await tx.company.count({ where: { slug: input.slug } })) + (await tx.reservedSubdomain.count({ where: { label: input.slug } })) > 0,
  }));
  if (!pre.plan || pre.plan.status !== 'ACTIVE') throw badRequest('This plan is not available.');
  if (pre.slugTaken) throw conflict('This company address is already taken.', 'SLUG_TAKEN');

  const admin = authAdmin();
  let authUserId = await admin.findUserIdByEmail(input.email);
  let createdAuthUser = false;
  if (authUserId && mode === 'self') {
    throw conflict('An account with this email already exists. Use a different email or contact support.', 'EMAIL_IN_USE');
  }
  if (!authUserId) {
    authUserId = await admin.createUser(input.email, input.password);
    createdAuthUser = true;
  }

  const now = new Date();
  try {
    return await db.system(async (tx) => {
      const { company } = await createCompanyWithOwner(tx, {
        name: input.companyName,
        slug: input.slug,
        email: input.email,
        phone: input.phone ?? null,
        city: null,
        ownerName: input.adminName,
        ownerAuthUserId: authUserId!,
        now,
      });

      if (settings.trialDays > 0) {
        const trialEnd = new Date(now.getTime() + settings.trialDays * DAY);
        await tx.subscription.create({
          data: {
            companyId: company.id,
            planId: pre.plan!.id,
            status: 'TRIAL',
            billingCycle: input.billingCycle,
            priceSnapshot: input.billingCycle === 'ANNUAL' ? pre.plan!.annualPrice : pre.plan!.monthlyPrice,
            currentPeriodStart: now,
            currentPeriodEnd: trialEnd,
            trialEndsAt: trialEnd,
          },
        });
      }
      await writeAudit(tx, req, {
        companyId: company.id,
        action: mode === 'self' ? 'COMPANY_SELF_REGISTERED' : 'COMPANY_REGISTERED_BY_PLATFORM',
        entityType: 'Company',
        entityId: company.id,
        isCrossTenant: mode === 'platform',
        metadata: { slug: company.slug, plan: input.planCode, billingCycle: input.billingCycle, adminEmail: input.email },
      });
      return { companyId: company.id, slug: company.slug, trialDays: settings.trialDays };
    });
  } catch (err) {
    if (createdAuthUser) await admin.deleteUser(authUserId).catch(() => {});
    throw err;
  }
}

export async function companyDetail(tx: Tx, id: string): Promise<CompanyDetailDto> {
  const c = await tx.company.findUnique({ where: { id } });
  if (!c) throw notFound('Company');
  const sub = await tx.subscription.findFirst({ where: { companyId: id }, orderBy: { createdAt: 'desc' }, include: subInclude });
  const owner = c.ownerUserId
    ? await tx.user.findUnique({ where: { id: c.ownerUserId }, select: { id: true, fullName: true, email: true } })
    : null;
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    legalName: c.legalName,
    email: c.email,
    phone: c.phone,
    gstin: c.gstin,
    address: c.address,
    city: c.city,
    state: c.state,
    pincode: c.pincode,
    status: c.status,
    createdAt: c.createdAt.toISOString(),
    owner,
    subscription: sub ? toSubscriptionDto(sub) : null,
    usage: await usageWithLimits(tx, id),
    archivedAt: c.archivedAt?.toISOString() ?? null,
    archiveReason: c.archiveReason,
    closureRequest: await latestClosureRequest(tx, id),
  };
}

/** Profile update. Status and slug are never changed here. */
export async function updateCompany(tx: Tx, id: string, input: UpdateCompanyInput) {
  const exists = await tx.company.count({ where: { id } });
  if (!exists) throw notFound('Company');
  const data = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  await tx.company.update({ where: { id }, data });
}

export async function changeCompanyStatus(
  req: Request,
  tx: Tx,
  id: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED',
  reason: string,
) {
  const company = await tx.company.findUnique({ where: { id } });
  if (!company) throw notFound('Company');
  if (company.status === 'ARCHIVED') throw new AppError(409, 'COMPANY_ARCHIVED', 'This company is deleted. Restore it first.');
  if (company.status === status) throw new AppError(409, 'NO_CHANGE', `The company is already ${status.toLowerCase()}.`);
  await tx.company.update({ where: { id }, data: { status } });
  await writeAudit(tx, req, {
    companyId: id,
    action: 'COMPANY_STATUS_CHANGED',
    entityType: 'Company',
    entityId: id,
    isCrossTenant: true,
    metadata: { from: company.status, to: status, reason },
  });
}
