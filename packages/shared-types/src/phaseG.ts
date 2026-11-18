/**
 * Phase G: Super Admin completion – subdomains, subscription extension / plan change,
 * temporary capacity (expiring limit overrides) and platform reports.
 */
import { z } from 'zod';
import { BILLING_CYCLES } from './enums.js';
import { RESERVED_SLUGS, SLUG_PATTERN } from './schemas.js';

const reason = z.string().trim().min(3, 'Give a reason.').max(500);
const dateString = z.iso.date('Use YYYY-MM-DD.');

export const subdomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SLUG_PATTERN, '3–32 lowercase letters, digits or hyphens; must start and end with a letter or digit.')
  .refine((s) => !RESERVED_SLUGS.includes(s), 'This address is reserved for the platform.');

/** Super Admin changes a company's address (<slug>.yourdomain.com). */
export const changeSubdomainSchema = z.object({ slug: subdomainSchema, reason });

/** Super Admin blocks an address from being used by any company. */
export const reserveSubdomainSchema = z.object({ label: subdomainSchema, reason });

export interface SubdomainCheckDto {
  slug: string;
  available: boolean;
  /** Why it can't be used (taken, reserved, invalid). */
  problem: string | null;
}

export interface ReservedSubdomainDto {
  label: string;
  reason: string;
  reservedBy: string | null;
  createdAt: string;
  /** Built-in platform names cannot be released. */
  builtIn: boolean;
}

export interface SubdomainRowDto {
  companyId: string;
  companyName: string;
  slug: string;
  status: string;
  /** Addresses this company used before (kept reserved). */
  previous: string[];
  customDomains: { hostname: string; verified: boolean }[];
}

/** Adds days to the subscription: from its end date, or from today if it has already ended. */
export const extendSubscriptionSchema = z.object({
  days: z.number().int().min(1, 'At least 1 day.').max(730, 'At most 730 days at a time.'),
  reason,
});

/** Super Admin moves a company to another plan / billing cycle. No charge or refund is created. */
export const changePlanSchema = z.object({
  planCode: z.string().trim().toUpperCase().min(2).max(40),
  billingCycle: z.enum(BILLING_CYCLES),
  reason,
});

// ------------------------------------------------------------------ global search (Ctrl + K)

export interface SearchResultDto {
  type: 'customer' | 'property' | 'booking' | 'project' | 'broker' | 'company';
  id: string;
  title: string;
  subtitle: string;
  /** In-app path to open. */
  href: string;
}

// ------------------------------------------------------------------ platform reports

export const platformReportQuerySchema = z
  .object({ from: dateString.optional(), to: dateString.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'], message: '"To" must be on or after "From".' });

export interface PlatformReportsDto {
  range: { from: string; to: string };
  totals: { revenue: string; tax: string; collected: string; payments: number; failedPayments: number; newCompanies: number; mrr: string };
  /** Successful subscription payments by payment month: amount before GST, GST, total. */
  revenueByMonth: { month: string; amount: string; tax: string; total: string; payments: number }[];
  /** Companies registered per month, and subscriptions that expired or were cancelled per month. */
  growthByMonth: { month: string; newCompanies: number; expired: number; cancelled: number }[];
  /** Current subscription of every company (not archived), by plan and status. */
  byPlan: { planCode: string; planName: string; trial: number; active: number; pastDue: number; expired: number; other: number; mrr: string }[];
  topCompanies: { companyId: string; companyName: string; slug: string; revenue: string; payments: number }[];
}
