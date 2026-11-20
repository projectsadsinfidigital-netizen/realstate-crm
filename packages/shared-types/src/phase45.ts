/** Bookings, finance, brokers and commission – enums, request schemas and DTOs (Phases 4–5). */
import { z } from 'zod';
import { moneySchema, paginationQuerySchema } from './schemas.js';

// ------------------------------------------------------------------ enums
export const BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BOOKING_PAYMENT_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID'] as const;
export type BookingPaymentStatus = (typeof BOOKING_PAYMENT_STATUSES)[number];
export const TRANSACTION_TYPES = ['PAYMENT', 'REFUND'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];
export const PAYMENT_CATEGORIES = ['BOOKING_AMOUNT', 'DOWN_PAYMENT', 'INSTALLMENT', 'ADDITIONAL', 'OTHER'] as const;
export const TRANSACTION_CATEGORIES = [...PAYMENT_CATEGORIES, 'REFUND'] as const;
export type TransactionCategory = (typeof TRANSACTION_CATEGORIES)[number];
export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const TRANSACTION_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'REVERSED'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const REFUND_STATUSES = ['PENDING', 'PAID', 'CANCELLED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const BROKER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type BrokerStatus = (typeof BROKER_STATUSES)[number];
export const COMMISSION_BASES = ['COLLECTED_AMOUNT', 'BOOKING_AMOUNT', 'AGREED_PRICE'] as const;
export type CommissionBasis = (typeof COMMISSION_BASES)[number];
export const COMMISSION_BASIS_LABELS: Record<CommissionBasis, string> = {
  COLLECTED_AMOUNT: 'Each successful payment (on money actually collected)',
  BOOKING_AMOUNT: 'Booking amount, once it has been collected',
  AGREED_PRICE: 'Full agreed price, once fully collected',
};
export const COMMISSION_KINDS = ['DIRECT', 'UPLINE', 'REVERSAL', 'ADJUSTMENT'] as const;
export type CommissionKind = (typeof COMMISSION_KINDS)[number];
export const COMMISSION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PAYABLE', 'PAID', 'REVERSED'] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];
export const PAYOUT_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'PAID', 'CANCELLED'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export const UPLINE_MODES = ['STACKED', 'SPLIT'] as const;
export type UplineMode = (typeof UPLINE_MODES)[number];

// ------------------------------------------------------------------ helpers
const dateString = z.iso.date('Use YYYY-MM-DD.');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' || v === undefined ? null : v));
/** Signed money, e.g. "-5000" or "1200.50" (non-zero). */
export const signedMoneySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals.'))
  .refine((v) => Number(v) !== 0, 'Must not be zero.');
const positiveMoney = moneySchema.refine((v) => Number(v) > 0, 'Must be greater than 0.');
/** Percent with up to 3 decimals (0–100). */
export const rateSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,3}(\.\d{1,3})?$/, 'Up to 3 decimals.'))
  .refine((v) => Number(v) <= 100, 'At most 100.');

// ------------------------------------------------------------------ bookings
export const createBookingSchema = z.object({
  propertyId: z.uuid(),
  customerId: z.uuid(),
  brokerId: z.uuid().nullable().optional(),
  bookingDate: dateString,
  agreedPrice: positiveMoney,
  bookingAmount: moneySchema,
  referenceNumber: optionalText(60),
  notes: optionalText(2000),
});
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

export const bookingListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(BOOKING_STATUSES).optional(),
  projectId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  brokerId: z.uuid().optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  /** csv = complete details of every matching booking for Excel. */
  format: z.enum(['json', 'csv']).optional(),
});

export const cancellationRequestSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  refundAmount: moneySchema,
});
export const cancellationDecisionSchema = z.object({
  approve: z.boolean(),
  remarks: z.string().trim().min(3).max(1000),
  /** The approver may change the refund amount when approving. */
  refundAmount: moneySchema.optional(),
});
export const adjustmentSchema = z.object({ amount: signedMoneySchema, reason: z.string().trim().min(3).max(500) });
export const decisionSchema = z.object({ approve: z.boolean(), remarks: optionalText(500) });

// ------------------------------------------------------------------ payments & installments
export const recordPaymentSchema = z
  .object({
    bookingId: z.uuid(),
    category: z.enum(PAYMENT_CATEGORIES),
    amount: positiveMoney,
    paymentMethod: z.enum(PAYMENT_METHODS),
    transactionReference: optionalText(80),
    paymentDate: dateString,
    notes: optionalText(1000),
  })
  .refine((v) => v.paymentMethod === 'CASH' || !!v.transactionReference, {
    path: ['transactionReference'],
    message: 'A reference (UTR, cheque no., UPI ref) is required for non-cash payments.',
  });
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const verifyTransactionSchema = z.object({
  outcome: z.enum(['SUCCESS', 'FAILED']),
  reason: optionalText(500),
});
export const reverseTransactionSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export const refundTransactionSchema = z.object({ amount: positiveMoney, reason: z.string().trim().min(3).max(500) });
export const payRefundSchema = z
  .object({
    paymentMethod: z.enum(PAYMENT_METHODS),
    transactionReference: optionalText(80),
    paymentDate: dateString,
  })
  .refine((v) => v.paymentMethod === 'CASH' || !!v.transactionReference, {
    path: ['transactionReference'],
    message: 'A reference is required for non-cash refunds.',
  });

export const transactionListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TRANSACTION_STATUSES).optional(),
  type: z.enum(TRANSACTION_TYPES).optional(),
  bookingId: z.uuid().optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
});

export const installmentSchema = z.object({
  bookingId: z.uuid(),
  dueDate: dateString,
  dueAmount: positiveMoney,
  description: optionalText(200),
});
export const generateScheduleSchema = z.object({
  bookingId: z.uuid(),
  count: z.number().int().min(1).max(120),
  firstDueDate: dateString,
  intervalMonths: z.number().int().min(1).max(12).default(1),
});
export const installmentListQuerySchema = paginationQuerySchema.extend({
  bookingId: z.uuid().optional(),
  due: z.enum(['upcoming', 'overdue', 'all']).default('all'),
});
export const installmentPaymentSchema = z
  .object({
    amount: positiveMoney,
    paymentMethod: z.enum(PAYMENT_METHODS),
    transactionReference: optionalText(80),
    paymentDate: dateString,
    notes: optionalText(1000),
  })
  .refine((v) => v.paymentMethod === 'CASH' || !!v.transactionReference, {
    path: ['transactionReference'],
    message: 'A reference is required for non-cash payments.',
  });

// ------------------------------------------------------------------ plot grid
export const propertyPositionSchema = z.object({
  layoutRow: z.number().int().min(0).max(999).nullable(),
  layoutCol: z.number().int().min(0).max(99).nullable(),
});

// ------------------------------------------------------------------ brokers
export const createBrokerSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  phone: optionalText(20),
  password: z.string().min(8).max(72),
  /** Upline by id (admin) or by referral code (referral registration). */
  uplineBrokerId: z.uuid().nullable().optional(),
  referralCode: optionalText(20),
  joiningDate: dateString,
});
export type CreateBrokerInput = z.infer<typeof createBrokerSchema>;
export const changeUplineSchema = z.object({ uplineBrokerId: z.uuid().nullable(), reason: z.string().trim().min(3).max(500) });
export const brokerStatusSchema = z.object({ status: z.enum(BROKER_STATUSES), reason: z.string().trim().min(3).max(500) });
export const manualLevelSchema = z.object({ levelId: z.uuid(), effectiveDate: dateString, reason: z.string().trim().min(3).max(500) });
export const brokerListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(BROKER_STATUSES).optional(),
  levelId: z.uuid().optional(),
});

// ------------------------------------------------------------------ commission
export const commissionRuleSchema = z.object({
  levelId: z.uuid(),
  /** null = this level earns no direct commission (not configured). */
  directRate: rateSchema.nullable(),
  uplineRate: rateSchema.nullable(),
  basis: z.enum(COMMISSION_BASES),
  capAmount: moneySchema.nullable(),
  effectiveFrom: dateString,
});
export type CommissionRuleInput = z.infer<typeof commissionRuleSchema>;

export const commissionSettingsSchema = z.object({
  approvalRequired: z.boolean(),
  uplineEnabled: z.boolean(),
  uplineDepth: z.number().int().min(0).max(10),
  /** STACKED: uplines earn their upline rate on top. SPLIT: upline amounts are taken out of the seller's direct commission. */
  uplineMode: z.enum(UPLINE_MODES),
  requireConfirmedBooking: z.boolean(),
  requireKycVerified: z.boolean(),
  requireActiveBroker: z.boolean(),
});
export type CommissionSettings = z.infer<typeof commissionSettingsSchema>;

export const commissionListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(COMMISSION_STATUSES).optional(),
  kind: z.enum(COMMISSION_KINDS).optional(),
  brokerId: z.uuid().optional(),
  bookingId: z.uuid().optional(),
});
export const commissionAdjustmentSchema = z.object({
  brokerId: z.uuid(),
  bookingId: z.uuid().nullable().optional(),
  amount: signedMoneySchema,
  reason: z.string().trim().min(3).max(500),
});
export const commissionReverseSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export const createPayoutSchema = z.object({ brokerId: z.uuid(), notes: optionalText(500) });
export const markPayoutPaidSchema = z
  .object({ method: z.enum(PAYMENT_METHODS), reference: optionalText(80), paidDate: dateString })
  .refine((v) => v.method === 'CASH' || !!v.reference, { path: ['reference'], message: 'Reference required for non-cash payouts.' });

const optionalMoneyCriterion = moneySchema.nullable();
export const promotionRuleSchema = z
  .object({
    targetLevelId: z.uuid(),
    minPersonalBookingValue: optionalMoneyCriterion,
    minPersonalCollected: optionalMoneyCriterion,
    minTeamBookings: z.number().int().min(0).nullable(),
    minTeamCollected: optionalMoneyCriterion,
    minActiveTeamMembers: z.number().int().min(0).nullable(),
    requiresApproval: z.boolean(),
    isActive: z.boolean(),
  })
  .refine(
    (v) =>
      [v.minPersonalBookingValue, v.minPersonalCollected, v.minTeamBookings, v.minTeamCollected, v.minActiveTeamMembers].some(
        (x) => x !== null,
      ),
    { message: 'Set at least one promotion criterion.', path: ['minPersonalCollected'] },
  );
export const promotionDecisionSchema = z.object({
  approve: z.boolean(),
  effectiveDate: dateString.optional(),
  remarks: optionalText(500),
});

// ------------------------------------------------------------------ DTOs
type Money = string;

export interface BookingSummary {
  agreedPrice: Money;
  approvedAdjustments: Money;
  payable: Money;
  collected: Money;
  refunded: Money;
  netCollected: Money;
  pendingVerification: Money;
  outstanding: Money;
}

export interface BookingDto {
  id: string;
  bookingNumber: string;
  bookingDate: string;
  status: BookingStatus;
  paymentStatus: BookingPaymentStatus;
  agreedPrice: Money;
  bookingAmount: Money;
  referenceNumber: string | null;
  notes: string | null;
  project: { id: string; projectName: string };
  property: { id: string; propertyCode: string; propertyType: string; status: string };
  customer: { id: string; fullName: string; customerCode: string; mobile: string };
  broker: { id: string; brokerCode: string; fullName: string } | null;
  summary: BookingSummary;
  createdAt: string;
}

export interface InstallmentDto {
  id: string;
  bookingId: string;
  bookingNumber?: string;
  /** Present in cross-booking lists (installments page, dashboard). */
  bookingStatus?: BookingStatus;
  customerId?: string;
  customerName?: string;
  installmentNumber: number;
  dueDate: string;
  dueAmount: Money;
  amountPaid: Money;
  outstanding: Money;
  status: 'PAID' | 'PARTIALLY_PAID' | 'PENDING' | 'OVERDUE';
  description: string | null;
}

export interface TransactionDto {
  id: string;
  transactionNumber: string;
  bookingId: string;
  bookingNumber: string;
  customerName: string;
  type: TransactionType;
  category: TransactionCategory;
  amount: Money;
  paymentMethod: PaymentMethod;
  transactionReference: string | null;
  paymentDate: string;
  status: TransactionStatus;
  statusReason: string | null;
  notes: string | null;
  receiptNumber: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface RefundDto {
  id: string;
  refundNumber: string;
  bookingId: string;
  amount: Money;
  reason: string;
  status: RefundStatus;
  paidAt: string | null;
  createdAt: string;
}

export interface BookingDetailDto extends BookingDto {
  installments: InstallmentDto[];
  transactions: TransactionDto[];
  adjustments: { id: string; amount: Money; reason: string; status: ApprovalStatus; createdAt: string }[];
  cancellation: {
    id: string;
    reason: string;
    refundAmount: Money;
    status: ApprovalStatus;
    decisionRemarks: string | null;
    createdAt: string;
    decidedAt: string | null;
  } | null;
  refunds: RefundDto[];
  allotment: { allotmentNumber: string; issuedAt: string } | null;
  commissions: CommissionDto[];
  property: BookingDto['property'] & {
    area: string;
    areaUnit: string;
    plotNumber: string | null;
    unitNumber: string | null;
    block: string | null;
    layoutName: string | null;
  };
  customer: BookingDto['customer'] & { email: string | null; address: string | null };
  company: { name: string; legalName: string | null; address: string | null; gstin: string | null; phone: string | null };
}

export interface ReceiptDto {
  receiptNumber: string;
  issuedAt: string;
  transaction: TransactionDto;
  booking: { bookingNumber: string; agreedPrice: Money; outstandingAfter: Money };
  property: { propertyCode: string; projectName: string };
  customer: { fullName: string; customerCode: string; mobile: string; address: string | null };
  company: { name: string; legalName: string | null; address: string | null; gstin: string | null; phone: string | null };
}

export interface LayoutGridDto {
  layout: { id: string; layoutName: string; layoutCode: string; gridColumns: number; projectId: string; projectName: string };
  plots: {
    id: string;
    propertyCode: string;
    plotNumber: string | null;
    area: string;
    areaUnit: string;
    totalPrice: Money;
    status: string;
    row: number;
    col: number;
    placed: boolean;
    facing: string | null;
    bookingId: string | null;
    customerName: string | null;
  }[];
  rows: number;
}

export interface BrokerDto {
  id: string;
  brokerCode: string;
  referralCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  userId: string;
  level: { id: string; code: string; name: string };
  upline: { id: string; brokerCode: string; fullName: string } | null;
  status: BrokerStatus;
  joiningDate: string;
  directDownline: number;
  /** Projects this broker may see and sell. */
  assignedProjects: { id: string; projectName: string; projectCode: string }[];
  createdAt: string;
}

export interface BrokerMetrics {
  personalBookings: number;
  personalBookingValue: Money;
  personalCollected: Money;
  teamBookings: number;
  teamCollected: Money;
  activeTeamMembers: number;
  teamSize: number;
}

export interface NetworkNode {
  id: string;
  brokerCode: string;
  fullName: string;
  levelCode: string;
  status: BrokerStatus;
  personalCollected: Money;
  teamCollected: Money;
  teamSize: number;
  children: NetworkNode[];
}

export interface CommissionLevelDto {
  id: string;
  code: string;
  name: string;
  rank: number;
  currentRule: CommissionRuleDto | null;
  brokerCount: number;
}

export interface CommissionRuleDto {
  id: string;
  levelId: string;
  levelCode: string;
  directRate: string | null;
  uplineRate: string | null;
  basis: CommissionBasis;
  capAmount: Money | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

export interface CommissionConfigDto {
  levels: CommissionLevelDto[];
  rules: CommissionRuleDto[];
  settings: CommissionSettings;
}

export interface CommissionDto {
  id: string;
  commissionNumber: string;
  kind: CommissionKind;
  status: CommissionStatus;
  broker: { id: string; brokerCode: string; fullName: string };
  bookingId: string | null;
  bookingNumber: string | null;
  transactionNumber: string | null;
  levelSnapshot: string;
  rateSnapshot: string;
  basis: CommissionBasis | null;
  uplineGeneration: number | null;
  eligibleAmount: Money;
  amount: Money;
  remarks: string | null;
  payoutNumber: string | null;
  createdAt: string;
  decidedAt: string | null;
  paidAt: string | null;
}

export interface CommissionSummary {
  pending: Money;
  approved: Money;
  payable: Money;
  paid: Money;
  reversed: Money;
}

export interface PayoutDto {
  id: string;
  payoutNumber: string;
  broker: { id: string; brokerCode: string; fullName: string };
  totalAmount: Money;
  status: PayoutStatus;
  method: PaymentMethod | null;
  reference: string | null;
  notes: string | null;
  commissionCount: number;
  createdAt: string;
  approvedAt: string | null;
  paidAt: string | null;
}

export interface PromotionRuleDto {
  id: string;
  targetLevel: { id: string; code: string };
  minPersonalBookingValue: Money | null;
  minPersonalCollected: Money | null;
  minTeamBookings: number | null;
  minTeamCollected: Money | null;
  minActiveTeamMembers: number | null;
  requiresApproval: boolean;
  isActive: boolean;
}

export interface PromotionDto {
  id: string;
  broker: { id: string; brokerCode: string; fullName: string };
  fromLevelCode: string;
  toLevelCode: string;
  status: ApprovalStatus;
  metrics: BrokerMetrics;
  recommendedAt: string;
  decidedAt: string | null;
  effectiveDate: string | null;
  remarks: string | null;
}

export interface NotificationDto {
  id: string;
  title: string;
  message: string;
  type: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface BrokerDashboardDto {
  broker: BrokerDto;
  metrics: BrokerMetrics;
  commission: CommissionSummary;
  recentBookings: BookingDto[];
  nextLevel: { code: string; rule: PromotionRuleDto | null } | null;
}

export interface CustomerPortalDto {
  customer: { fullName: string; customerCode: string; mobile: string; email: string | null };
  bookings: (BookingDto & { installments: InstallmentDto[]; transactions: TransactionDto[] })[];
  ownership: { propertyCode: string; projectName: string; percentage: string; startDate: string }[];
}

export interface FinanceDashboardDto {
  bookings: { total: number; confirmed: number; pending: number; completed: number; cancelled: number; confirmedValue: Money };
  collected: Money;
  outstanding: Money;
  refundsPending: Money;
  commission: CommissionSummary;
  brokers: { total: number; active: number };
  monthly: { month: string; bookings: number; bookingValue: Money; collected: Money }[];
  recentBookings: BookingDto[];
  recentPayments: TransactionDto[];
  /** Overdue and due within 30 days, oldest first (max 10). */
  upcomingInstallments: InstallmentDto[];
  /** All unpaid installments past their due date. */
  overdue: { amount: Money; installments: number; customers: number };
  /** Payments recorded but not yet verified (not counted as collected). */
  pendingVerification: { count: number; amount: Money };
  /** Reminder emails sent (or recorded) in the last 7 days. */
  remindersLast7Days: number;
  topBrokers: { id: string; fullName: string; brokerCode: string; bookings: number; collected: Money }[];
}

/**
 * Customer account statement: every booking with its installment schedule, every payment and
 * refund, and totals. Only verified money counts as received; pending payments are listed
 * separately and never reduce the balance.
 */
export interface CustomerStatementDto {
  company: { name: string; legalName: string | null; address: string | null; gstin: string | null; phone: string | null };
  customer: { id: string; customerCode: string; fullName: string; mobile: string; email: string | null; address: string | null };
  generatedAt: string;
  totals: {
    bookings: number;
    payable: Money;
    netCollected: Money;
    refunded: Money;
    pendingVerification: Money;
    outstanding: Money;
    /** Unpaid amount of installments whose due date has passed. */
    overdue: Money;
  };
  bookings: {
    id: string;
    bookingNumber: string;
    bookingDate: string;
    status: BookingStatus;
    paymentStatus: BookingPaymentStatus;
    projectName: string;
    propertyCode: string;
    summary: BookingSummary;
    installments: InstallmentDto[];
  }[];
  /** Payments and refunds of all bookings, oldest first (failed / reversed attempts are left out). */
  transactions: TransactionDto[];
}

/** One unpaid EMI (installment) as shown on the EMI dashboard. */
export interface EmiItem {
  id: string;
  installmentNumber: number;
  description: string | null;
  dueDate: string;
  dueAmount: Money;
  amountPaid: Money;
  outstanding: Money;
  status: InstallmentDto['status'];
  /** > 0 when past due. */
  daysOverdue: number;
  booking: { id: string; bookingNumber: string; status: BookingStatus; projectName: string; propertyCode: string };
  customer: { id: string; fullName: string; mobile: string; email: string | null };
  lastReminderAt: string | null;
}

export interface EmiBucket {
  count: number;
  amount: Money;
}

/** EMI (installment) collection overview. Only verified payments count as paid. */
export interface EmiDashboardDto {
  asOf: string;
  dueToday: EmiBucket;
  /** Today and the next 6 days. */
  dueThisWeek: EmiBucket;
  overdue: EmiBucket & { customers: number };
  /** EMIs with a due date in the current calendar month. */
  thisMonth: { due: Money; paid: Money; outstanding: Money; count: number; paidCount: number };
  /** Unpaid amount per day for the next 14 days (today first). */
  next14Days: { date: string; count: number; amount: Money }[];
  /** Overdue (oldest first) followed by EMIs due in the next 30 days. */
  items: EmiItem[];
}
