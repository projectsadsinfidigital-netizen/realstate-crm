/**
 * Shared pieces of the reseller module: settings, audit entries, licence summary, slugs.
 */
import type { Request } from 'express';
import {
  RESELLER_MESSAGE_RATE_DEFAULTS,
  RESELLER_SETTING_DEFAULTS,
  type ResellerLicenceDto,
  type ResellerPlanDto,
} from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';

// ------------------------------------------------------------------ settings
export interface ResellerSettings {
  resellerTrialDays: number;
  resellerTrialCompanyLimit: number;
  resellerGraceDays: number;
  resellerReminderDays: number[];
  resellerTrialRetentionDays: number;
  resellerPaymentTermsDays: number;
  resellerWhatsappRate: string;
  resellerSmsRate: string;
}

export const RESELLER_SETTING_KEYS = [
  ...Object.keys(RESELLER_SETTING_DEFAULTS),
  ...Object.keys(RESELLER_MESSAGE_RATE_DEFAULTS),
] as (keyof ResellerSettings)[];

/** Reseller settings from platform_settings (missing / malformed keys fall back to the defaults). */
export async function resellerSettings(tx: Tx): Promise<ResellerSettings> {
  const rows = await tx.platformSetting.findMany({ where: { key: { in: RESELLER_SETTING_KEYS } } });
  const out: ResellerSettings = {
    ...RESELLER_SETTING_DEFAULTS,
    ...RESELLER_MESSAGE_RATE_DEFAULTS,
    resellerReminderDays: [...RESELLER_SETTING_DEFAULTS.resellerReminderDays],
  };
  for (const r of rows) {
    const key = r.key as keyof ResellerSettings;
    if (key === 'resellerReminderDays') {
      if (Array.isArray(r.value) && r.value.every((v) => Number.isInteger(v) && (v as number) >= 0)) out.resellerReminderDays = r.value as number[];
    } else if (key === 'resellerWhatsappRate' || key === 'resellerSmsRate') {
      if (typeof r.value === 'string' && /^\d{1,6}(\.\d{1,4})?$/.test(r.value)) out[key] = r.value;
    } else if (Number.isInteger(r.value) && (r.value as number) >= 0) {
      out[key] = r.value as number;
    }
  }
  return out;
}

// ------------------------------------------------------------------ audit
export interface ResellerAuditEntry {
  resellerId: string | null;
  companyId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Appends to reseller_audit_logs inside the caller's transaction. The actor comes from the
 * authenticated request only: a reseller user (portal) or a platform user (Super Admin).
 */
export async function writeResellerAudit(tx: Tx, req: Request, entry: ResellerAuditEntry) {
  const reseller = req.reseller;
  const actor = req.actor;
  // createMany = INSERT without RETURNING: appending must not require read access to the log
  // (pending / suspended partners and staff may write entries they are not allowed to read).
  await tx.resellerAuditLog.createMany({
    data: {
      resellerId: entry.resellerId,
      companyId: entry.companyId ?? null,
      actorType: reseller ? 'RESELLER_USER' : actor ? (actor.companyId ? 'COMPANY_USER' : 'PLATFORM_USER') : 'PUBLIC',
      actorUserId: reseller ? null : (actor?.userId ?? null),
      actorResellerUserId: reseller?.resellerUserId ?? null,
      actorEmail: reseller?.email ?? actor?.email ?? req.auth?.email ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    },
  });
}

// ------------------------------------------------------------------ plans & licence
type PlanRow = Prisma.ResellerPlanGetPayload<object>;

export function toPlanDto(p: PlanRow): ResellerPlanDto {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    includedCompanies: p.includedCompanies,
    monthlyPrice: p.monthlyPrice.toFixed(2),
    annualPrice: p.annualPrice.toFixed(2),
    extraCompanyPrice: p.extraCompanyPrice.toFixed(2),
    currency: p.currency,
    isCustom: p.isCustom,
    isFeatured: p.isFeatured,
    features: Array.isArray(p.features) ? (p.features as unknown[]).filter((f): f is string => typeof f === 'string') : [],
  };
}

/** Companies a reseller is billed for: current links, archived companies excluded. */
export function billableCompanyCount(tx: Tx, resellerId: string) {
  return tx.resellerAgency.count({ where: { resellerId, detachedAt: null, company: { status: { not: 'ARCHIVED' } } } });
}

/** The reseller's licence with usage. Call in platform or system mode. */
export async function licenceSummary(tx: Tx, resellerId: string): Promise<ResellerLicenceDto | null> {
  const sub = await tx.resellerSubscription.findUnique({ where: { resellerId }, include: { plan: true } });
  if (!sub) return null;
  const used = await billableCompanyCount(tx, resellerId);
  const included = sub.customIncludedCompanies ?? sub.plan.includedCompanies;
  const extraPrice = sub.customExtraCompanyPrice ?? sub.plan.extraCompanyPrice;
  return {
    planCode: sub.plan.code,
    planName: sub.plan.name,
    status: sub.status,
    billingCycle: sub.billingCycle,
    includedCompanies: included,
    extraCompanyPrice: extraPrice.toFixed(2),
    currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
    trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
    companiesUsed: used,
    extraCompanies: included === null ? 0 : Math.max(0, used - included),
    trialCompanyLimit: sub.status === 'TRIAL' ? (await resellerSettings(tx)).resellerTrialCompanyLimit : null,
  };
}

// ------------------------------------------------------------------ slugs
/** URL-safe reseller slug from a business name; adds -2, -3 … when taken. */
export async function uniqueResellerSlug(tx: Tx, name: string) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/g, '') || 'partner';
  for (let i = 1; i < 500; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (!(await tx.reseller.count({ where: { slug } }))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

const DAY = 86_400_000;
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
export function addPeriod(d: Date, cycle: 'MONTHLY' | 'ANNUAL') {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + (cycle === 'ANNUAL' ? 12 : 1));
  return x;
}
