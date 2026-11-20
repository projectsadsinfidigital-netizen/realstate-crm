import { z } from 'zod';
import { CUSTOM_ROLE_KEY_PATTERN } from './roles.js';
import { LIMIT_KEYS, type LimitKey } from './limits.js';
import {
  AREA_UNITS,
  BILLING_CYCLES,
  CUSTOMER_STATUSES,
  DOCUMENT_CATEGORIES,
  KYC_STATUSES,
  LAYOUT_STATUSES,
  OWNERSHIP_VERIFICATION_STATUSES,
  PLAN_MODULES,
  PLAN_STATUSES,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from './enums.js';

/** Request validation schemas shared by the API (enforcement) and the web app (form hints). */

// ------------------------------------------------------------------ primitives
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' || v === undefined ? null : v));

/** Money as a decimal string with up to 2 places, e.g. "15999" or "2500.50". */
export const moneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals.'));

/** Area/quantity with up to 4 decimals, > 0. */
export const areaSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,4})?$/, 'Enter a number with up to 4 decimals.'))
  .refine((v) => Number(v) > 0, 'Must be greater than 0.');

export const percentSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage with up to 2 decimals.'))
  .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Must be between 0 and 100.');

const dateString = z.iso.date('Use YYYY-MM-DD.');
const optionalDate = dateString.optional().nullable().or(z.literal('').transform(() => null));

/** Indian mobile: 10 digits starting 6–9; +91 / 0 prefixes and spaces are removed. */
export const mobileSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number.'));

const pincode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'PIN code must be 6 digits.')
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
const optionalEmail = email.optional().nullable().or(z.literal('').transform(() => null));

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
export const RESERVED_SLUGS = [
  'www', 'api', 'app', 'admin', 'super-admin', 'superadmin', 'platform', 'mail', 'email', 'smtp',
  'support', 'help', 'docs', 'status', 'billing', 'static', 'assets', 'cdn', 'auth', 'login',
  'register', 'signup', 'dashboard', 'test', 'demo', 'staging', 'dev',
  // Reseller portal host (partners.<root>)
  'partners', 'partner', 'reseller', 'resellers',
];

// ------------------------------------------------------------------ generic
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  // Escaped for LIKE: Prisma's `contains` would otherwise treat % and _ as wildcards ("%" matched everything).
  search: z
    .string()
    .trim()
    .max(100)
    .transform((s) => s.replace(/[\\%_]/g, '\\$&'))
    .optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const uuidParamSchema = z.object({ id: z.uuid() });

// ------------------------------------------------------------------ roles & users
export const createRoleSchema = z.object({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(CUSTOM_ROLE_KEY_PATTERN, 'Use 3–40 capital letters, digits or underscores, starting with a letter.'),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).optional(),
  permissions: z.array(z.string()).min(1, 'Select at least one permission.').max(200),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  permissions: z.array(z.string()).min(1, 'Select at least one permission.').max(200).optional(),
});
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

/** Hand the company over to another active team member (owner, or Super Admin). */
export const transferCompanyOwnerSchema = z.object({
  userId: z.uuid(),
  reason: z.string().trim().max(300).optional(),
});
export type TransferCompanyOwnerInput = z.infer<typeof transferCompanyOwnerSchema>;

/** Replaces the set of projects a broker is assigned to. */
export const brokerProjectsSchema = z.object({
  projectIds: z.array(z.uuid()).max(500),
});
export type BrokerProjectsInput = z.infer<typeof brokerProjectsSchema>;

export const createUserSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email,
  phone: optionalText(20),
  /** Initial password (the user can change it later in Supabase Auth). Ignored if the email already has an account. */
  password: z.string().min(8, 'At least 8 characters.').max(72),
  roleIds: z.array(z.uuid()).min(1, 'Select at least one role.').max(10),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  phone: optionalText(20),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  roleIds: z.array(z.uuid()).min(1).max(10).optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

// ------------------------------------------------------------------ companies & registration
export const registerCompanySchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SLUG_PATTERN, '3–32 lowercase letters, digits or hyphens; must start and end with a letter or digit.')
    .refine((s) => !RESERVED_SLUGS.includes(s), 'This address is reserved.'),
  adminName: z.string().trim().min(2).max(100),
  email,
  phone: optionalText(20),
  password: z.string().min(8, 'At least 8 characters.').max(72),
  planCode: z.string().trim().toUpperCase().min(2).max(40),
  billingCycle: z.enum(BILLING_CYCLES),
});
export type RegisterCompanyInput = z.infer<typeof registerCompanySchema>;

/** For partial updates: absent = keep the current value, "" or null = clear it. */
const patchText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

/** Partial update: fields that are not sent keep their current value. */
export const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  legalName: patchText(160),
  email: optionalEmail,
  phone: patchText(20),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN.')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  address: patchText(300),
  city: patchText(80),
  state: patchText(80),
  pincode,
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

export const companyStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']),
  reason: z.string().trim().min(3, 'Give a reason.').max(500),
});

/** Super Admin archives ("deletes") or restores a company – reason required, audited. */
export const companyArchiveSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(500) });

/** Owner asks the platform to close the company. */
export const closureRequestSchema = z.object({ reason: z.string().trim().min(3, 'Tell us why you want to close the company.').max(1000) });

/** Super Admin approves or rejects a closure request. A note is required when rejecting. */
export const closureDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE'), note: z.string().trim().max(500).optional() }),
  z.object({ decision: z.literal('REJECT'), note: z.string().trim().min(3, 'Tell the owner why.').max(500) }),
]);
export type ClosureDecisionInput = z.infer<typeof closureDecisionSchema>;

// ------------------------------------------------------------------ plans, settings, billing
const limitValue = z.number().int().min(0).max(1_000_000_000).nullable();
export const planLimitsSchema = z
  .object(Object.fromEntries(LIMIT_KEYS.map((k) => [k, limitValue.optional()])) as Record<LimitKey, z.ZodOptional<typeof limitValue>>)
  .strict();

/** Super Admin sets or clears one company's override for one limit. */
export const limitOverrideSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('SET'),
    key: z.enum(LIMIT_KEYS),
    max: limitValue,
    reason: z.string().trim().min(3).max(300),
    /** Optional last day of a temporary limit (YYYY-MM-DD); afterwards the plan value applies again. */
    until: z.iso.date('Use YYYY-MM-DD.').nullable().optional(),
  }),
  z.object({ action: z.literal('CLEAR'), key: z.enum(LIMIT_KEYS), reason: z.string().trim().min(3).max(300) }),
]);
export type LimitOverrideInput = z.infer<typeof limitOverrideSchema>;

export const planSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{1,39}$/),
  name: z.string().trim().min(2).max(60),
  description: optionalText(500),
  monthlyPrice: moneySchema,
  annualPrice: moneySchema,
  /** Per limit: number = maximum, null = unlimited. Keys left out are unchanged (update) / unlimited (create). */
  limits: planLimitsSchema.optional(),
  supportLevel: optionalText(100),
  status: z.enum(PLAN_STATUSES),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  /** null = every module is available on this plan. */
  modules: z.array(z.enum(PLAN_MODULES)).nullable(),
});
export type PlanInput = z.infer<typeof planSchema>;
// Note: Zod 4 applies `.default()` even inside `.partial()`, so update schemas re-declare
// defaulted fields as plain optionals – otherwise a partial PATCH would reset them.
export const updatePlanSchema = planSchema
  .partial()
  .omit({ code: true })
  .extend({ sortOrder: z.number().int().min(0).max(1000).optional() });

export const platformSettingsSchema = z.object({
  trialDays: z.number().int().min(0).max(365),
  graceDays: z.number().int().min(0).max(90),
  gstEnabled: z.boolean(),
  gstRatePercent: moneySchema.refine((v) => Number(v) <= 100, 'At most 100.'),
  gstInclusive: z.boolean(),
  sellerName: z.string().trim().max(160),
  sellerGstin: z.string().trim().max(15),
  sellerAddress: z.string().trim().max(400),
  /** Public contact details (website Contact page, Terms, Privacy). Empty = not shown. */
  supportEmail: z.union([z.literal(''), z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'))]).default(''),
  supportPhone: z.string().trim().max(20).default(''),
  supportWhatsapp: z.string().trim().max(20).default(''),
});
export type PlatformSettings = z.infer<typeof platformSettingsSchema>;

/** Public business details for the website (from platform settings). */
export interface PublicSiteInfo {
  businessName: string;
  address: string;
  gstin: string;
  email: string;
  phone: string;
  whatsapp: string;
  trialDays: number;
  graceDays: number;
}

export const checkoutSchema = z.object({
  planCode: z.string().trim().toUpperCase().min(2).max(40),
  billingCycle: z.enum(BILLING_CYCLES),
});

export const mockPaymentOutcomeSchema = z.object({ outcome: z.enum(['SUCCESS', 'FAILED']) });

// ------------------------------------------------------------------ projects
export const projectSchema = z.object({
  projectName: z.string().trim().min(2).max(150),
  projectCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,29}$/, 'Up to 30 capital letters, digits or hyphens.'),
  developerName: optionalText(150),
  projectType: z.enum(PROJECT_TYPES),
  location: optionalText(200),
  address: optionalText(300),
  city: optionalText(80),
  state: optionalText(80),
  pincode,
  description: optionalText(2000),
  startDate: optionalDate,
  completionDate: optionalDate,
  status: z.enum(PROJECT_STATUSES).default('PLANNING'),
});
export type ProjectInput = z.infer<typeof projectSchema>;
export const updateProjectSchema = projectSchema.partial().extend({ status: z.enum(PROJECT_STATUSES).optional() });

export const projectListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PROJECT_STATUSES).optional(),
  projectType: z.enum(PROJECT_TYPES).optional(),
  includeArchived: z.coerce.boolean().optional(),
});

// ------------------------------------------------------------------ layouts
export const layoutSchema = z.object({
  projectId: z.uuid(),
  layoutName: z.string().trim().min(1).max(120),
  layoutCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Up to 20 capital letters, digits or hyphens.'),
  totalPlots: z.number().int().min(0).max(100_000).nullable().optional(),
  status: z.enum(LAYOUT_STATUSES).default('ACTIVE'),
  /** Columns of the visual plot grid. */
  gridColumns: z.number().int().min(1).max(100).default(10),
});
export const updateLayoutSchema = layoutSchema
  .omit({ projectId: true })
  .partial()
  .extend({ status: z.enum(LAYOUT_STATUSES).optional(), gridColumns: z.number().int().min(1).max(100).optional() });
export const layoutListQuerySchema = paginationQuerySchema.extend({ projectId: z.uuid().optional() });

// ------------------------------------------------------------------ properties
const propertyBase = z.object({
  projectId: z.uuid(),
  layoutId: z.uuid().nullable().optional(),
  /** Tower / block the unit is in. */
  buildingId: z.uuid().nullable().optional(),
  propertyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9/-]{0,39}$/, 'Up to 40 capital letters, digits, "-" or "/".'),
  propertyType: z.enum(PROPERTY_TYPES),
  plotNumber: optionalText(20),
  unitNumber: optionalText(20),
  block: optionalText(60),
  floorNumber: z.number().int().min(-5).max(200).nullable().optional(),
  area: areaSchema,
  areaUnit: z.enum(AREA_UNITS),
  carpetArea: areaSchema.nullable().optional(),
  builtUpArea: areaSchema.nullable().optional(),
  ratePerUnit: moneySchema,
  /** Defaults to areaUnit. */
  rateUnit: z.enum(AREA_UNITS).optional(),
  facing: optionalText(30),
  commercialUsage: optionalText(120),
  description: optionalText(2000),
});
export const propertySchema = propertyBase;
export type PropertyInput = z.infer<typeof propertySchema>;
export const updatePropertySchema = propertyBase.omit({ projectId: true }).partial();

export const bulkPlotsSchema = z
  .object({
    projectId: z.uuid(),
    layoutId: z.uuid().nullable().optional(),
    codePrefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/),
    from: z.number().int().min(1),
    to: z.number().int().min(1),
    area: areaSchema,
    areaUnit: z.enum(AREA_UNITS),
    ratePerUnit: moneySchema,
    rateUnit: z.enum(AREA_UNITS).optional(),
    facing: optionalText(30),
  })
  .refine((v) => v.to >= v.from, { path: ['to'], message: '"To" must be ≥ "From".' })
  .refine((v) => v.to - v.from < 500, { path: ['to'], message: 'At most 500 plots at a time.' });

/** Manual status changes. RESERVED / BOOKED / SOLD are set by the booking workflow (Phase 4). */
export const MANUAL_PROPERTY_STATUSES = ['AVAILABLE', 'BLOCKED', 'CANCELLED'] as const;
export const propertyStatusSchema = z.object({
  status: z.enum(MANUAL_PROPERTY_STATUSES),
  version: z.number().int().min(0),
  reason: z.string().trim().min(3).max(500),
});

export const propertyListQuerySchema = paginationQuerySchema.extend({
  projectId: z.uuid().optional(),
  layoutId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  status: z.enum(PROPERTY_STATUSES).optional(),
  minPrice: moneySchema.optional(),
  maxPrice: moneySchema.optional(),
  format: z.enum(['json', 'csv']).optional(),
});

// ------------------------------------------------------------------ customers
export const customerSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  mobile: mobileSchema,
  alternateMobile: mobileSchema.optional().nullable().or(z.literal('').transform(() => null)),
  email: optionalEmail,
  address: optionalText(300),
  city: optionalText(80),
  state: optionalText(80),
  pincode,
  dateOfBirth: optionalDate,
  panNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid PAN (e.g. ABCDE1234F).')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  aadhaarLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'Only the last 4 digits.')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  notes: optionalText(2000),
});
export type CustomerInput = z.infer<typeof customerSchema>;
export const updateCustomerSchema = customerSchema.partial().extend({
  status: z.enum(CUSTOMER_STATUSES).optional(),
  kycStatus: z.enum(KYC_STATUSES).optional(),
});
export const customerListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(CUSTOMER_STATUSES).optional(),
  kycStatus: z.enum(KYC_STATUSES).optional(),
});

// ------------------------------------------------------------------ ownership
const ownerShare = z.object({ customerId: z.uuid(), percentage: percentSchema });

export const createOwnershipSchema = z.object({
  propertyId: z.uuid(),
  owners: z.array(ownerShare).min(1).max(20),
  startDate: dateString,
  notes: optionalText(1000),
});
export type CreateOwnershipInput = z.infer<typeof createOwnershipSchema>;

/** Transfers ONE ownership record (a share) to one or more new owners. Shares must add up to the transferred share. */
export const transferOwnershipSchema = z.object({
  transferDate: dateString,
  reason: z.string().trim().min(3).max(1000),
  newOwners: z.array(ownerShare).min(1).max(20),
});
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;

export const ownershipVerificationSchema = z.object({ status: z.enum(OWNERSHIP_VERIFICATION_STATUSES) });

export const ownershipListQuerySchema = paginationQuerySchema.extend({
  propertyId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),
});

// ------------------------------------------------------------------ documents
export const DOCUMENT_ENTITY_TYPES = ['project', 'layout', 'property', 'customer'] as const;
export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

export const uploadDocumentSchema = z.object({
  entityType: z.enum(DOCUMENT_ENTITY_TYPES),
  entityId: z.uuid(),
  category: z.enum(DOCUMENT_CATEGORIES),
  title: z.string().trim().min(1).max(150),
});

export const documentListQuerySchema = z.object({
  entityType: z.enum(DOCUMENT_ENTITY_TYPES),
  entityId: z.uuid(),
});

export const ALLOWED_UPLOAD_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
