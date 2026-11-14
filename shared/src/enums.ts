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
