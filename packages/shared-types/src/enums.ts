// Enum values mirrored from prisma/schema.prisma so the frontend never imports Prisma.
// Keep these in sync with the schema (a test in apps/api checks it).

export const COMPANY_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED'] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'DISABLED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'SUSPENDED', 'CANCELLED'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const BILLING_CYCLES = ['MONTHLY', 'ANNUAL'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const PROJECT_TYPES = ['PLOTTED_DEVELOPMENT', 'RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'OTHER'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_STATUSES = ['PLANNING', 'ACTIVE', 'COMPLETED', 'ON_HOLD', 'CANCELLED'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROPERTY_TYPES = ['LAND', 'PLOT', 'FLAT', 'APARTMENT', 'COMMERCIAL_SHOP', 'OFFICE', 'OTHER'] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const AREA_UNITS = ['SQFT', 'SQM', 'SQYD', 'ACRE'] as const;
export type AreaUnit = (typeof AREA_UNITS)[number];

export const PROPERTY_STATUSES = ['AVAILABLE', 'RESERVED', 'BOOKED', 'SOLD', 'BLOCKED', 'CANCELLED'] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];

export const LAYOUT_STATUSES = ['ACTIVE', 'INACTIVE', 'ARCHIVED'] as const;
export type LayoutStatus = (typeof LAYOUT_STATUSES)[number];

export const CUSTOMER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const KYC_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const OWNERSHIP_VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type OwnershipVerificationStatus = (typeof OWNERSHIP_VERIFICATION_STATUSES)[number];

export const PLAN_STATUSES = ['ACTIVE', 'INACTIVE', 'ARCHIVED'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const SUBSCRIPTION_PAYMENT_STATUSES = ['CREATED', 'PENDING', 'SUCCESS', 'FAILED', 'REFUNDED'] as const;
export type SubscriptionPaymentStatus = (typeof SUBSCRIPTION_PAYMENT_STATUSES)[number];

export const PAYMENT_PURPOSES = ['NEW', 'RENEWAL', 'PLAN_CHANGE'] as const;
export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

export const DOCUMENT_CATEGORIES = [
  'PROJECT',
  'LAYOUT_PLAN',
  'PROPERTY',
  'CUSTOMER_KYC',
  'CUSTOMER_OTHER',
  'BOOKING',
  'ALLOTMENT_LETTER',
  'AGREEMENT',
  'PAYMENT_RECEIPT',
  'OWNERSHIP',
  'CANCELLATION',
  'OTHER',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/** Modules a plan can switch on/off (PlanFeature.featureKey). A plan with no feature rows has every module. */
export const PLAN_MODULES = [
  'projects',
  'property-inventory',
  'customers',
  'ownership',
  'documents',
  'bookings',
  'payments',
  'brokers',
  'commissions',
  'expenses',
  'reports',
] as const;
export type PlanModule = (typeof PLAN_MODULES)[number];

/** How much of the app a company can use given its subscription. */
export const ACCESS_LEVELS = ['FULL', 'READ_ONLY'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export function humanize(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
