// Enum values mirrored from the Prisma schema so the client never imports Prisma.
export const ROLES = ['SUPER_ADMIN', 'BROKER', 'ASSISTANT', 'CUSTOMER'] as const;
export type RoleName = (typeof ROLES)[number];

export const BROKER_LEVELS = ['P1', 'P2', 'P3'] as const;
export type BrokerLevel = (typeof BROKER_LEVELS)[number];
export const LEVEL_LABELS: Record<BrokerLevel, string> = {
  P1: 'Broker',
  P2: 'Senior Broker',
  P3: 'Team Leader',
};

export const PROJECT_STATUSES = ['PLANNING', 'ACTIVE', 'COMPLETED', 'ON_HOLD', 'ARCHIVED'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PLOT_STATUSES = ['AVAILABLE', 'BOOKED', 'SOLD', 'BLOCKED'] as const;
export type PlotStatus = (typeof PLOT_STATUSES)[number];

export const KYC_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const BOOKING_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const TRANSACTION_TYPES = [
  'BOOKING_PAYMENT',
  'PARTIAL_PAYMENT',
  'FULL_PAYMENT',
  'ADDITIONAL_PAYMENT',
  'REFUND',
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const PAYMENT_METHODS = ['CASH', 'CHEQUE', 'BANK_TRANSFER', 'UPI', 'DEMAND_DRAFT', 'CARD'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const COMMISSION_CATEGORIES = ['DIRECT', 'UPLINE', 'REVERSAL'] as const;
export type CommissionCategory = (typeof COMMISSION_CATEGORIES)[number];

export const COMMISSION_APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type CommissionApprovalStatus = (typeof COMMISSION_APPROVAL_STATUSES)[number];

export const COMMISSION_PAYMENT_STATUSES = ['UNPAID', 'PAID'] as const;
export type CommissionPaymentStatus = (typeof COMMISSION_PAYMENT_STATUSES)[number];

/** What amount the commission percentage is applied to. */
export const COMMISSION_BASES = ['VERIFIED_RECEIVED_AMOUNT', 'PLOT_PRICE_ON_FULL_PAYMENT'] as const;
export type CommissionBase = (typeof COMMISSION_BASES)[number];
export const COMMISSION_BASE_LABELS: Record<CommissionBase, string> = {
  VERIFIED_RECEIVED_AMOUNT: 'Each verified payment received (pro-rata)',
  PLOT_PRICE_ON_FULL_PAYMENT: 'Full plot price, once fully paid & verified',
};

export const PROMOTION_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type PromotionRequestStatus = (typeof PROMOTION_REQUEST_STATUSES)[number];

export const DOCUMENT_ENTITY_TYPES = ['PROJECT', 'CUSTOMER', 'BOOKING', 'TRANSACTION', 'BROKER'] as const;
export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

// ---------- CRM ----------
export const LEAD_STAGES = ['NEW', 'CONTACTED', 'SITE_VISIT', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
/** Stages a lead moves through manually. WON is reached by converting the lead, LOST by marking it lost. */
export const OPEN_LEAD_STAGES = ['NEW', 'CONTACTED', 'SITE_VISIT', 'NEGOTIATION'] as const;

export const LEAD_SOURCES = ['WEBSITE', 'WALK_IN', 'REFERRAL', 'BROKER', 'FACEBOOK_ADS', 'GOOGLE_ADS', 'PROPERTY_PORTAL', 'NEWSPAPER', 'HOARDING', 'OTHER'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_TEMPERATURES = ['HOT', 'WARM', 'COLD'] as const;
export type LeadTemperature = (typeof LEAD_TEMPERATURES)[number];

export const LOST_REASONS = ['BUDGET', 'LOCATION', 'BOUGHT_ELSEWHERE', 'NOT_RESPONDING', 'NOT_INTERESTED', 'LOAN_REJECTED', 'OTHER'] as const;
export type LostReason = (typeof LOST_REASONS)[number];

export const TASK_TYPES = ['CALL', 'WHATSAPP', 'MEETING', 'EMAIL', 'DOCUMENTS', 'PAYMENT_REMINDER', 'OTHER'] as const;
export type TaskType = (typeof TASK_TYPES)[number];
export const TASK_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const SITE_VISIT_STATUSES = ['SCHEDULED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'] as const;
export type SiteVisitStatus = (typeof SITE_VISIT_STATUSES)[number];
export const VISIT_INTEREST = ['VERY_INTERESTED', 'INTERESTED', 'THINKING', 'NOT_INTERESTED'] as const;
export type VisitInterest = (typeof VISIT_INTEREST)[number];

export const ACTIVITY_TYPES = ['NOTE', 'CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'STAGE_CHANGE', 'SITE_VISIT', 'TASK', 'SYSTEM'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
/** Activity types a user can log by hand; the others are written by the system. */
export const LOGGABLE_ACTIVITY_TYPES = ['NOTE', 'CALL', 'WHATSAPP', 'EMAIL', 'MEETING'] as const;

export const REFERRAL_STATUSES = ['PENDING', 'CONVERTED', 'APPROVED', 'PAID', 'LOST'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];
export const REFERRER_TYPES = ['CUSTOMER', 'EXTERNAL'] as const;
export type ReferrerType = (typeof REFERRER_TYPES)[number];
export const REFERRAL_REWARD_MODES = ['PERCENT', 'FIXED'] as const;
export type ReferralRewardMode = (typeof REFERRAL_REWARD_MODES)[number];

// ---------- SaaS subscription ----------
export const PLAN_IDS = ['BASIC', 'COMMERCIAL', 'ENTERPRISE'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export const BILLING_CYCLES = ['MONTHLY', 'YEARLY'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export const SUBSCRIPTION_STATUSES = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const ALLOWED_UPLOAD_MIME = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function humanize(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
