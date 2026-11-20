import { z } from 'zod';
import { BILLING_CYCLES } from './enums.js';
import { RESERVED_SLUGS, SLUG_PATTERN } from './schemas.js';
/** Reseller (white-label partner) module – values shared by the API and the frontends. */

export const RESELLER_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'CANCELLED'] as const;
export type ResellerStatus = (typeof RESELLER_STATUSES)[number];

/**
 * RESELLER_ADMIN      – runs the partner account: team, companies, branding, domains, KYC, billing view
 * SUB_RESELLER_ADMIN  – staff member who only sees the companies assigned to them
 */
export const RESELLER_USER_ROLES = ['RESELLER_ADMIN', 'SUB_RESELLER_ADMIN'] as const;
export type ResellerUserRole = (typeof RESELLER_USER_ROLES)[number];

export const RESELLER_USER_ROLE_LABELS: Record<ResellerUserRole, string> = {
  RESELLER_ADMIN: 'Partner admin',
  SUB_RESELLER_ADMIN: 'Partner staff',
};

export const RESELLER_DOMAIN_STATUSES = ['PENDING', 'VERIFIED', 'FAILED', 'EXPIRED'] as const;
export const RESELLER_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID'] as const;
export type ResellerInvoiceStatus = (typeof RESELLER_INVOICE_STATUSES)[number];
export const PARTNER_DOCUMENT_TYPES = ['GST_CERTIFICATE', 'PAN_CARD', 'ADDRESS_PROOF', 'ID_PROOF', 'AGREEMENT', 'OTHER'] as const;
export type PartnerDocumentType = (typeof PARTNER_DOCUMENT_TYPES)[number];
export const DOCUMENT_REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** Platform settings used by the reseller module (defaults; the Super Admin can change them). */
export const RESELLER_SETTING_DEFAULTS = {
  resellerTrialDays: 14,
  resellerTrialCompanyLimit: 2,
  resellerGraceDays: 7,
  /** Days before the due date on which reminders are sent (0 = on the due date). */
  resellerReminderDays: [7, 1, 0],
  /** Unpaid-trial data is kept this many days after the trial ends. */
  resellerTrialRetentionDays: 30,
  /** An invoice is due this many days after it is issued. */
  resellerPaymentTermsDays: 7,
} as const;

/** Per-message rates (₹, up to 4 decimals). "0" = not billed until the Super Admin sets a rate. */
export const RESELLER_MESSAGE_RATE_DEFAULTS = { resellerWhatsappRate: '0', resellerSmsRate: '0' } as const;

/** The reseller context of a signed-in reseller user (reseller portal). */
export interface ResellerSession {
  resellerUserId: string;
  resellerId: string;
  resellerName: string;
  resellerSlug: string;
  resellerStatus: ResellerStatus;
  role: ResellerUserRole;
  email: string;
  fullName: string;
}

// ------------------------------------------------------------------ request schemas

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' || v === undefined ? null : v));
const emailField = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(160));
const password = z.string().min(8, 'At least 8 characters.').max(72);
const phone = z.string().trim().regex(/^[+0-9 ()-]{7,20}$/, 'Enter a valid phone number.');
const companySlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SLUG_PATTERN, '3–32 lowercase letters, digits or hyphens; must start and end with a letter or digit.')
  .refine((s) => !RESERVED_SLUGS.includes(s), 'This address is reserved.');
const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/, 'Enter a valid 15-character GSTIN.')
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));
const pan = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Enter a valid PAN (e.g. ABCDE1234F).')
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));
const reason = text(3, 500);

/** Public "Become a partner" application. */
export const partnerApplicationSchema = z.object({
  businessName: text(2, 120),
  contactName: text(2, 100),
  email: emailField,
  phone,
  password,
  city: text(2, 80),
  state: optional(80),
  gstin,
  pan,
  expectedCompanies: z.coerce.number().int().min(1).max(10_000),
  message: optional(1000),
});
export type PartnerApplicationInput = z.infer<typeof partnerApplicationSchema>;

/** Reseller portal: register a builder company. */
export const resellerCreateCompanySchema = z.object({
  companyName: text(2, 120),
  slug: companySlug,
  city: optional(80),
  ownerName: text(2, 100),
  ownerEmail: emailField,
  ownerPhone: optional(20),
  /** Initial owner password (ignored when the email already has a login). */
  ownerPassword: password,
});
export type ResellerCreateCompanyInput = z.infer<typeof resellerCreateCompanySchema>;

export const resellerCompanyStatusSchema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: optional(500) });

export const resellerInviteSchema = z.object({
  fullName: text(2, 100),
  email: emailField,
  phone: optional(20),
  password,
  role: z.enum(RESELLER_USER_ROLES),
  companyIds: z.array(z.uuid()).max(500).default([]),
});
export type ResellerInviteInput = z.infer<typeof resellerInviteSchema>;

export const resellerTeamUpdateSchema = z
  .object({
    fullName: text(2, 100).optional(),
    phone: optional(20),
    role: z.enum(RESELLER_USER_ROLES).optional(),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to change.');

export const resellerAssignmentsSchema = z.object({ companyIds: z.array(z.uuid()).max(500) });

export const resellerProfileSchema = z
  .object({
    name: text(2, 120).optional(),
    legalName: optional(160),
    phone: optional(20),
    gstin,
    pan,
    address: optional(300),
    city: optional(80),
    state: optional(80),
    pincode: z.string().trim().regex(/^[0-9]{6}$/, 'Enter a 6-digit PIN code.').optional().nullable(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to change.');

/** Super Admin: create a reseller directly (skips the application). */
export const platformCreateResellerSchema = z.object({
  businessName: text(2, 120),
  contactName: text(2, 100),
  email: emailField,
  phone: optional(20),
  password,
  city: optional(80),
  planCode: text(2, 40),
  billingCycle: z.enum(BILLING_CYCLES).default('MONTHLY'),
  /** Start with the free trial (default) or as a paying partner straight away. */
  startWithTrial: z.boolean().default(true),
});
export type PlatformCreateResellerInput = z.infer<typeof platformCreateResellerSchema>;

export const approveResellerSchema = z.object({
  planCode: text(2, 40),
  billingCycle: z.enum(BILLING_CYCLES).default('MONTHLY'),
  startWithTrial: z.boolean().default(true),
});
export type ApproveResellerInput = z.infer<typeof approveResellerSchema>;

export const resellerReasonSchema = z.object({ reason });
export const attachCompanySchema = z.object({ companyId: z.uuid(), note: optional(300) });
export const moveCompanySchema = z.object({ toResellerId: z.uuid().nullable(), reason });

// ------------------------------------------------------------------ DTOs
export interface ResellerPlanDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  includedCompanies: number | null;
  monthlyPrice: string;
  annualPrice: string;
  extraCompanyPrice: string;
  currency: string;
  isCustom: boolean;
  isFeatured: boolean;
  features: string[];
}

export interface ResellerLicenceDto {
  planCode: string;
  planName: string;
  status: string;
  billingCycle: string;
  includedCompanies: number | null;
  extraCompanyPrice: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  /** Companies currently counted (archived excluded). */
  companiesUsed: number;
  /** Companies beyond the package (billed as extras). */
  extraCompanies: number;
  /** Trial accounts can add at most this many companies. */
  trialCompanyLimit: number | null;
}

export interface ResellerCompanyDto {
  id: string;
  name: string;
  slug: string;
  status: string;
  city: string | null;
  createdAt: string;
  attachedAt: string;
  ownerName: string | null;
  ownerEmail: string | null;
  usersCount: number;
  projectsCount: number;
  propertiesCount: number;
}

export interface ResellerTeamMemberDto {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: ResellerUserRole;
  status: string;
  isOwner: boolean;
  companyIds: string[];
  createdAt: string;
}

export interface ResellerListItemDto {
  id: string;
  slug: string;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  status: ResellerStatus;
  expectedCompanies: number | null;
  companies: number;
  plan: { code: string; name: string } | null;
  subscriptionStatus: string | null;
  createdAt: string;
}
// ------------------------------------------------------------------ billing (Phase 3)
const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals.'));
const rate = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,6}(\.\d{1,4})?$/, 'Enter a rate with up to 4 decimals.'));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

export const recordResellerPaymentSchema = z.object({
  amount: money,
  method: z.enum(['UPI', 'BANK_TRANSFER']),
  /** UPI transaction id / bank UTR – accepted once across all payments. */
  reference: z.string().trim().min(6).max(64),
  paidOn: isoDate,
  notes: optional(500),
});
export type RecordResellerPaymentInput = z.infer<typeof recordResellerPaymentSchema>;

export const voidResellerInvoiceSchema = z.object({ reason });

const planFields = {
  name: text(2, 60),
  description: optional(500),
  /** null = custom (Enterprise): set per reseller with custom pricing. */
  includedCompanies: z.number().int().min(1).max(100_000).nullable(),
  monthlyPrice: money,
  /** Defaults to 10 × monthly (2 months free). */
  annualPrice: money.optional(),
  extraCompanyPrice: money,
  isFeatured: z.boolean().default(false),
  isPublic: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  features: z.array(text(1, 120)).max(20).default([]),
};
export const createResellerPlanSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{2,39}$/, 'Use 3–40 capital letters, digits or underscores.'),
  ...planFields,
});
export const updateResellerPlanSchema = z
  .object({
    name: planFields.name.optional(),
    description: planFields.description,
    includedCompanies: planFields.includedCompanies.optional(),
    monthlyPrice: money.optional(),
    annualPrice: money.optional(),
    extraCompanyPrice: money.optional(),
    isFeatured: z.boolean().optional(),
    isPublic: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    features: planFields.features.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to change.');

/**
 * Upgrade / downgrade a reseller, optionally with custom pricing (null clears a custom value).
 * Takes effect from the next invoice; issued invoices never change.
 */
export const changeResellerLicenceSchema = z.object({
  planCode: text(2, 40),
  billingCycle: z.enum(BILLING_CYCLES).optional(),
  customMonthlyPrice: money.nullable().optional(),
  customAnnualPrice: money.nullable().optional(),
  customIncludedCompanies: z.number().int().min(1).max(100_000).nullable().optional(),
  customExtraCompanyPrice: money.nullable().optional(),
  reason: optional(300),
});
export type ChangeResellerLicenceInput = z.infer<typeof changeResellerLicenceSchema>;

export const resellerBillingSettingsSchema = z
  .object({
    resellerTrialDays: z.number().int().min(0).max(90),
    resellerTrialCompanyLimit: z.number().int().min(0).max(50),
    resellerGraceDays: z.number().int().min(0).max(60),
    resellerPaymentTermsDays: z.number().int().min(0).max(60),
    resellerReminderDays: z.array(z.number().int().min(0).max(60)).max(10),
    resellerTrialRetentionDays: z.number().int().min(0).max(365),
    resellerWhatsappRate: rate,
    resellerSmsRate: rate,
  })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to change.');

export interface ResellerInvoiceDto {
  id: string;
  resellerId: string;
  resellerName?: string;
  invoiceNumber: string;
  planName: string;
  billingCycle: string;
  periodStart: string;
  periodEnd: string;
  includedCompanies: number;
  billableCompanies: number;
  extraCompanies: number;
  baseAmount: string;
  extraAmount: string;
  usageAmount: string;
  subtotal: string;
  gstRate: string;
  taxAmount: string;
  totalAmount: string;
  amountPaid: string;
  amountDue: string;
  currency: string;
  status: ResellerInvoiceStatus;
  issuedAt: string;
  dueDate: string;
  paidAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  seller?: unknown;
  buyer?: unknown;
  items?: { kind: string; description: string; quantity: string; unitPrice: string; amount: string }[];
  payments?: { id: string; amount: string; method: string; reference: string; paidOn: string; createdAt: string }[];
}

/** Shown to a reseller-managed company instead of the platform checkout. */
export interface ManagedByReseller {
  resellerName: string;
  supportEmail: string | null;
  supportPhone: string | null;
  supportWhatsapp: string | null;
}