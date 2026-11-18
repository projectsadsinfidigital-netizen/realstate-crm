import type { FinanceDashboardDto } from './phase45.js';
import type { LimitKey, Limits } from './limits.js';
import type {
  AreaUnit,
  BillingCycle,
  CompanyStatus,
  CustomerStatus,
  DocumentCategory,
  KycStatus,
  LayoutStatus,
  OwnershipVerificationStatus,
  PaymentPurpose,
  PlanModule,
  PlanStatus,
  ProjectStatus,
  ProjectType,
  PropertyStatus,
  PropertyType,
  SubscriptionPaymentStatus,
  SubscriptionStatus,
} from './enums.js';

/** Money values travel as decimal strings ("15999.00"). */
export type Money = string;

// ------------------------------------------------------------------ SaaS
export interface PlanDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: Money;
  annualPrice: Money;
  annualSavings: Money;
  currency: string;
  /** null = unlimited, 0 = not included. */
  limits: Limits;
  supportLevel: string | null;
  status: PlanStatus;
  sortOrder: number;
  /** null = all modules */
  modules: PlanModule[] | null;
}

export interface PublicPricing {
  plans: PlanDto[];
  trialDays: number;
  gst: { enabled: boolean; ratePercent: string; inclusive: boolean };
}

export interface SubscriptionDto {
  id: string;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  priceSnapshot: Money;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  cancelledAt: string | null;
  plan: { id: string; code: string; name: string };
  createdAt: string;
}

export interface SubscriptionPaymentDto {
  id: string;
  companyId: string;
  companyName?: string;
  planCode: string;
  planName: string;
  billingCycle: BillingCycle;
  purpose: PaymentPurpose;
  amount: Money;
  taxAmount: Money;
  totalAmount: Money;
  gstRate: string;
  gstInclusive: boolean;
  status: SubscriptionPaymentStatus;
  provider: string;
  providerOrderId: string | null;
  invoiceNumber: string | null;
  paidAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface CheckoutResponse {
  payment: SubscriptionPaymentDto;
  /** Mock provider only: the dev UI can call POST /payments/mock/:id/complete. */
  provider: 'MOCK';
}

export interface LimitOverrideDto {
  /** null = unlimited for this company. */
  max: number | null;
  reason: string;
  setBy: string | null;
  setAt: string;
  /** Temporary limit: last day it applies (YYYY-MM-DD), or null if permanent. */
  until: string | null;
}

export interface UsageDto {
  planName: string | null;
  /** Current use per limit (storageMb in MB, rounded up). */
  used: Record<LimitKey, number>;
  storageBytes: number;
  /** What applies to this company: override if set, else the plan value. */
  limits: Limits;
  planLimits: Limits;
  overrides: Partial<Record<LimitKey, LimitOverrideDto>>;
}

export interface BillingOverview {
  current: SubscriptionDto | null;
  access: 'FULL' | 'READ_ONLY';
  usage: UsageDto;
  payments: SubscriptionPaymentDto[];
}

export interface InvoiceDto {
  invoiceNumber: string;
  issuedAt: string;
  seller: { name: string; gstin: string; address: string };
  buyer: { name: string; legalName: string | null; gstin: string | null; address: string | null };
  line: { description: string; periodStart: string | null; periodEnd: string | null };
  amount: Money;
  gstRate: string;
  taxAmount: Money;
  totalAmount: Money;
  gstInclusive: boolean;
  paymentId: string;
}

export interface CompanyDetailDto {
  id: string;
  name: string;
  slug: string;
  legalName: string | null;
  email: string | null;
  phone: string | null;
  gstin: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  status: CompanyStatus;
  createdAt: string;
  owner: { id: string; fullName: string; email: string } | null;
  subscription: SubscriptionDto | null;
  usage: UsageDto;
  archivedAt: string | null;
  archiveReason: string | null;
  /** The most recent request from the owner to close the company (any status), if any. */
  closureRequest: ClosureRequestDto | null;
}

export type ClosureRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ClosureRequestDto {
  id: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  status: ClosureRequestStatus;
  reason: string;
  requestedBy: { id: string; fullName: string; email: string };
  decidedByEmail: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface PlatformDashboardDto {
  companies: { total: number; active: number; suspended: number; trial: number };
  subscriptions: { active: number; expired: number; pastDue: number; monthly: number; annual: number };
  mrr: Money;
  arr: Money;
  collected: Money;
  failedPayments: number;
}

// ------------------------------------------------------------------ real estate
export interface ProjectDto {
  id: string;
  projectName: string;
  projectCode: string;
  developerName: string | null;
  projectType: ProjectType;
  location: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  description: string | null;
  startDate: string | null;
  completionDate: string | null;
  status: ProjectStatus;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  inventory: Record<PropertyStatus, number> & { total: number; totalValue: Money };
  layoutCount: number;
}

export interface LayoutDto {
  id: string;
  projectId: string;
  projectName: string;
  layoutName: string;
  layoutCode: string;
  totalPlots: number | null;
  status: LayoutStatus;
  propertyCount: number;
  createdAt: string;
}

export interface PropertyDto {
  id: string;
  projectId: string;
  projectName: string;
  layoutId: string | null;
  layoutName: string | null;
  buildingId: string | null;
  propertyCode: string;
  propertyType: PropertyType;
  plotNumber: string | null;
  unitNumber: string | null;
  block: string | null;
  floorNumber: number | null;
  area: string;
  areaUnit: AreaUnit;
  carpetArea: string | null;
  builtUpArea: string | null;
  ratePerUnit: Money;
  rateUnit: AreaUnit;
  totalPrice: Money;
  facing: string | null;
  commercialUsage: string | null;
  description: string | null;
  status: PropertyStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerDto {
  id: string;
  customerCode: string;
  fullName: string;
  mobile: string;
  alternateMobile: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  dateOfBirth: string | null;
  panNumber: string | null;
  aadhaarLast4: string | null;
  kycStatus: KycStatus;
  notes: string | null;
  status: CustomerStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OwnershipDto {
  id: string;
  propertyId: string;
  propertyCode: string;
  projectName: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  percentage: string;
  startDate: string;
  endDate: string | null;
  verificationStatus: OwnershipVerificationStatus;
  createdByTransferId: string | null;
  endedByTransferId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface OwnershipTransferDto {
  id: string;
  transferNumber: string;
  propertyId: string;
  transferDate: string;
  reason: string;
  approvedByName: string | null;
  from: { customerName: string; percentage: string }[];
  to: { customerName: string; percentage: string }[];
  createdAt: string;
}

export interface DocumentDto {
  id: string;
  title: string;
  category: DocumentCategory;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface HistoryEntryDto {
  id: string;
  action: string;
  actorEmail: string | null;
  metadata: unknown;
  createdAt: string;
}

export interface CompanyDashboardDto {
  totals: {
    projects: number;
    layouts: number;
    properties: number;
    customers: number;
    owners: number;
    totalPropertyValue: Money;
    availableValue: Money;
  };
  byStatus: Record<PropertyStatus, number>;
  byType: { propertyType: PropertyType; count: number }[];
  projects: { id: string; projectName: string; total: number; available: number; sold: number; booked: number; reserved: number; blocked: number; value: Money }[];
  recentProperties: { id: string; propertyCode: string; projectName: string; status: PropertyStatus; totalPrice: Money; createdAt: string }[];
  recentCustomers: { id: string; customerCode: string; fullName: string; createdAt: string }[];
  /** Bookings / collections / commission – null when the user may not see financial data. */
  finance: FinanceDashboardDto | null;
}
