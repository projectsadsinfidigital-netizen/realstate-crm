import { z } from 'zod';
import {
  BOOKING_STATUSES,
  BROKER_LEVELS,
  COMMISSION_BASES,
  KYC_STATUSES,
  PAYMENT_METHODS,
  PLOT_STATUSES,
  PROJECT_STATUSES,
  TRANSACTION_TYPES,
} from './enums';

/**
 * Money is always transported as a decimal string (max 2 dp) – never a float.
 * Accepts numbers from form inputs but converts them to strings immediately.
 */
export const moneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,13}(\.\d{1,2})?$/.test(v), {
    message: 'Enter a valid amount (up to 2 decimals)',
  });

export const positiveMoneySchema = moneySchema.refine((v) => Number(v) > 0, {
  message: 'Amount must be greater than zero',
});

export const percentSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,3}(\.\d{1,4})?$/.test(v) && Number(v) <= 100, {
    message: 'Enter a percentage between 0 and 100 (up to 4 decimals)',
  });

export const areaSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,9}(\.\d{1,2})?$/.test(v) && Number(v) > 0, {
    message: 'Enter a valid area in sq. ft.',
  });

/** Indian mobile: 10 digits starting 6-9, optional +91 / 0 prefix. Normalised to 10 digits. */
export const indianMobileSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .refine((v) => /^[6-9]\d{9}$/.test(v), { message: 'Enter a valid 10-digit Indian mobile number' });

const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === '' ? undefined : v));

const uuid = z.string().uuid();

// ---------- Auth ----------
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const passwordSchema = z
  .string()
  .min(8, 'At least 8 characters')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/\d/, 'Include a number');

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});

// ---------- Projects ----------
export const projectSchema = z.object({
  name: z.string().trim().min(2, 'Project name is required').max(120),
  location: z.string().trim().min(2, 'Location is required').max(200),
  description: optionalText(2000),
  totalLandArea: areaSchema,
  status: z.enum(PROJECT_STATUSES).default('PLANNING'),
});
export type ProjectInput = z.infer<typeof projectSchema>;

// ---------- Plots ----------
export const plotSchema = z.object({
  projectId: uuid,
  plotNumber: z.string().trim().min(1, 'Plot number is required').max(20),
  areaSqFt: areaSchema,
  pricePerSqFt: positiveMoneySchema,
  facing: optionalText(20),
  notes: optionalText(1000),
  layoutRow: z.coerce.number().int().min(0).max(200).optional(),
  layoutCol: z.coerce.number().int().min(0).max(200).optional(),
});
export type PlotInput = z.infer<typeof plotSchema>;

export const plotUpdateSchema = plotSchema.partial().extend({
  // Only admin can block/unblock directly. Booked/Sold are driven by the booking workflow.
  status: z.enum(['AVAILABLE', 'BLOCKED']).optional(),
});

export const plotListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().trim().optional(),
  projectId: uuid.optional(),
  status: z.enum(PLOT_STATUSES).optional(),
  sortBy: z.enum(['plotNumber', 'areaSqFt', 'totalPrice', 'createdAt', 'status']).default('plotNumber'),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
});

// ---------- Customers ----------
export const customerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  mobile: indianMobileSchema,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Enter a valid email')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  address: optionalText(500),
  panNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Invalid PAN format')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  assignedBrokerId: uuid.optional().or(z.literal('').transform(() => undefined)),
  createPortalLogin: z.boolean().optional(),
});
export type CustomerInput = z.infer<typeof customerSchema>;

export const kycUpdateSchema = z.object({
  kycStatus: z.enum(KYC_STATUSES),
  remarks: optionalText(500),
});

// ---------- Brokers ----------
export const brokerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  mobile: indianMobileSchema,
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  address: optionalText(500),
  role: z.enum(['BROKER', 'ASSISTANT']).default('BROKER'),
  level: z.enum(BROKER_LEVELS).default('P1'),
  sponsorId: uuid.optional().or(z.literal('').transform(() => undefined)),
  sponsorReferralCode: z.string().trim().toUpperCase().optional().or(z.literal('').transform(() => undefined)),
  joiningDate: z.coerce.date().optional(),
  password: passwordSchema.optional().or(z.literal('').transform(() => undefined)),
});
export type BrokerInput = z.infer<typeof brokerSchema>;

export const brokerUpdateSchema = brokerSchema
  .omit({ password: true, sponsorId: true, sponsorReferralCode: true, level: true })
  .partial();

export const assignSponsorSchema = z.object({
  sponsorId: uuid.nullable(),
  reason: optionalText(500),
});

export const brokerStatusSchema = z.object({ isActive: z.boolean(), reason: optionalText(500) });

// ---------- Bookings ----------
export const bookingSchema = z.object({
  customerId: uuid,
  plotId: uuid,
  brokerId: uuid.optional(),
  bookingAmount: positiveMoneySchema,
  bookingDate: z.coerce.date().optional(),
  remarks: optionalText(1000),
});
export type BookingInput = z.infer<typeof bookingSchema>;

export const bookingDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  remarks: optionalText(1000),
});

export const bookingCancelSchema = z.object({ reason: z.string().trim().min(3, 'Reason is required').max(1000) });

export const bookingListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().trim().optional(),
  status: z.enum(BOOKING_STATUSES).optional(),
  projectId: uuid.optional(),
});

// ---------- Transactions ----------
export const transactionSchema = z.object({
  bookingId: uuid,
  type: z.enum(TRANSACTION_TYPES),
  amount: positiveMoneySchema,
  paymentMethod: z.enum(PAYMENT_METHODS),
  paymentReference: z.string().trim().min(1, 'Payment reference is required').max(100),
  transactionDate: z.coerce.date(),
  remarks: optionalText(1000),
});
export type TransactionInput = z.infer<typeof transactionSchema>;

export const transactionVerifySchema = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  remarks: optionalText(1000),
});

// ---------- Commission config ----------
export const commissionLevelRateSchema = z.object({
  level: z.enum(BROKER_LEVELS),
  directPercent: percentSchema,
  uplinePercent: percentSchema,
});

export const commissionConfigSchema = z.object({
  name: z.string().trim().min(2).max(120),
  base: z.enum(COMMISSION_BASES),
  approvalRequired: z.boolean(),
  uplineEnabled: z.boolean(),
  uplineDepth: z.coerce.number().int().min(0).max(10),
  requireApprovedBooking: z.boolean(),
  requireKycVerified: z.boolean(),
  requireActiveBroker: z.boolean(),
  notes: optionalText(2000),
  rates: z
    .array(commissionLevelRateSchema)
    .length(3, 'Configure rates for P1, P2 and P3')
    .refine((r) => new Set(r.map((x) => x.level)).size === 3, 'Each level must appear exactly once'),
});
export type CommissionConfigInput = z.infer<typeof commissionConfigSchema>;

export const commissionDecisionSchema = z.object({
  ids: z.array(uuid).min(1).max(500),
  decision: z.enum(['APPROVED', 'REJECTED']),
  remarks: optionalText(1000),
});

export const commissionPaySchema = z.object({
  ids: z.array(uuid).min(1).max(500),
  payoutReference: z.string().trim().min(1, 'Payout reference is required').max(100),
  paidDate: z.coerce.date().optional(),
});

// ---------- Promotion config ----------
export const promotionRuleSchema = z.object({
  targetLevel: z.enum(['P2', 'P3']),
  personalSalesTarget: moneySchema,
  teamSalesTarget: moneySchema,
  minTeamMembers: z.coerce.number().int().min(0).max(10000),
  minQualifyingTransactions: z.coerce.number().int().min(0).max(10000),
  requiresApproval: z.boolean(),
  isActive: z.boolean(),
});
export type PromotionRuleInput = z.infer<typeof promotionRuleSchema>;

export const promotionDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  remarks: optionalText(1000),
});

// ---------- Reports ----------
export const reportQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  projectId: uuid.optional(),
  brokerId: uuid.optional(),
  status: z.string().trim().optional(),
  format: z.enum(['json', 'pdf', 'xlsx']).default('json'),
});

// ---------- Settings ----------
export const settingsSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  companyAddress: optionalText(500),
  companyPhone: optionalText(20),
  companyEmail: z.string().trim().email().optional().or(z.literal('').transform(() => undefined)),
  gstin: optionalText(20),
  receiptPrefix: z.string().trim().min(1).max(10),
  bookingHoldDays: z.coerce.number().int().min(1).max(365),
});
export type SettingsInput = z.infer<typeof settingsSchema>;
