/**
 * Domain types. These mirror the DTOs the future REST backend should return,
 * so the mock layer in `src/api` can be swapped for HTTP calls without touching pages.
 * Money fields end in `Paise` (integers). Percentages end in `PctUnits` (1 unit = 0.0001 %).
 */
import type {
  BookingStatus,
  BrokerLevel,
  CommissionApprovalStatus,
  CommissionBase,
  CommissionCategory,
  CommissionPaymentStatus,
  DocumentEntityType,
  KycStatus,
  PaymentMethod,
  PlotStatus,
  ProjectStatus,
  PromotionRequestStatus,
  RoleName,
  TransactionType,
  VerificationStatus,
} from '@estatepro/shared';

export interface User {
  id: string;
  email: string;
  name: string;
  role: RoleName;
  brokerId?: string;
  customerId?: string;
  isActive: boolean;
  lastLoginAt?: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  location: string;
  description?: string;
  totalLandAreaSqFt: number;
  status: ProjectStatus;
  layoutCols: number;
  createdAt: string;
  archivedAt?: string;
}

export interface Plot {
  id: string;
  projectId: string;
  plotNumber: string;
  areaSqFt: number;
  pricePerSqFtPaise: number;
  totalPricePaise: number;
  status: PlotStatus;
  customerId?: string;
  brokerId?: string;
  bookingId?: string;
  bookingDate?: string;
  facing?: string;
  notes?: string;
  layoutRow: number;
  layoutCol: number;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  code: string;
  fullName: string;
  mobile: string;
  email?: string;
  address?: string;
  panNumber?: string;
  kycStatus: KycStatus;
  assignedBrokerId?: string;
  registeredById: string; // user id
  registeredAt: string;
  hasPortalLogin: boolean;
}

export interface Broker {
  id: string;
  code: string;
  fullName: string;
  mobile: string;
  email: string;
  address?: string;
  role: 'BROKER' | 'ASSISTANT';
  level: BrokerLevel;
  sponsorId: string | null;
  referralCode: string;
  joiningDate: string;
  isActive: boolean;
}

/** History of sponsor (hierarchy) changes – the "broker relationships" table. */
export interface SponsorChange {
  id: string;
  brokerId: string;
  fromSponsorId: string | null;
  toSponsorId: string | null;
  changedAt: string;
  changedBy: string;
  reason?: string;
}

export interface Booking {
  id: string;
  code: string;
  customerId: string;
  projectId: string;
  plotId: string;
  brokerId: string;
  plotPricePaise: number; // snapshot at booking time
  bookingAmountPaise: number;
  bookingDate: string;
  status: BookingStatus;
  remarks?: string;
  createdById: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionRemarks?: string;
  cancelledAt?: string;
  cancelReason?: string;
}

export interface Transaction {
  id: string;
  code: string;
  receiptNo?: string;
  bookingId: string;
  customerId: string;
  plotId: string;
  projectId: string;
  type: TransactionType;
  amountPaise: number;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  transactionDate: string;
  verificationStatus: VerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  remarks?: string;
  recordedBy: string;
  recordedAt: string;
  /** Result of the commission engine for this transaction. */
  commissionState?: 'GENERATED' | 'NOT_ELIGIBLE' | 'AWAITING_FULL_PAYMENT' | 'REVERSAL_POSTED' | 'NONE';
  commissionNote?: string;
}

export interface CommissionLevelRate {
  level: BrokerLevel;
  directPctUnits: number;
  uplinePctUnits: number;
}

export interface CommissionConfig {
  id: string;
  version: number;
  name: string;
  base: CommissionBase;
  approvalRequired: boolean;
  uplineEnabled: boolean;
  uplineDepth: number;
  requireApprovedBooking: boolean;
  requireKycVerified: boolean;
  requireActiveBroker: boolean;
  notes?: string;
  rates: CommissionLevelRate[];
  isActive: boolean;
  createdAt: string;
  createdBy: string;
}

export interface CommissionRecord {
  id: string;
  code: string;
  /** Idempotency key – guarantees a commission is never generated twice for the same event. */
  dedupeKey: string;
  transactionId: string;
  bookingId: string;
  plotId: string;
  customerId: string;
  sellingBrokerId: string;
  beneficiaryBrokerId: string;
  beneficiaryLevel: BrokerLevel; // snapshot at calculation time
  category: CommissionCategory;
  uplineGeneration?: number;
  pctUnits: number;
  eligibleAmountPaise: number;
  amountPaise: number;
  approvalStatus: CommissionApprovalStatus;
  paymentStatus: CommissionPaymentStatus;
  configId: string;
  configVersion: number;
  reversalOfId?: string;
  remarks?: string;
  createdAt: string;
  approvedAt?: string;
  approvedBy?: string;
  paidAt?: string;
  payoutReference?: string;
}

export interface PromotionRule {
  targetLevel: 'P2' | 'P3';
  personalSalesTargetPaise: number;
  teamSalesTargetPaise: number;
  minTeamMembers: number;
  minQualifyingTransactions: number;
  requiresApproval: boolean;
  isActive: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface PromotionMetrics {
  personalSalesPaise: number;
  teamSalesPaise: number;
  teamMembers: number;
  qualifyingTransactions: number;
}

export interface PromotionRequest {
  id: string;
  brokerId: string;
  fromLevel: BrokerLevel;
  toLevel: BrokerLevel;
  status: PromotionRequestStatus;
  metrics: PromotionMetrics;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  remarks?: string;
}

export interface PromotionHistory {
  id: string;
  brokerId: string;
  fromLevel: BrokerLevel;
  toLevel: BrokerLevel;
  mode: 'AUTOMATIC' | 'ADMIN_APPROVED' | 'MANUAL';
  at: string;
  by: string;
  metrics?: PromotionMetrics;
}

export interface DocumentFile {
  id: string;
  entityType: DocumentEntityType;
  entityId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  uploadedAt: string;
  uploadedBy: string;
  /** Prototype only: small files kept as data URLs so they can be downloaded again. */
  dataUrl?: string;
}

export interface Notification {
  id: string;
  /** user id, or 'ADMINS' for every super admin */
  audience: string;
  title: string;
  body: string;
  link?: string;
  createdAt: string;
  read: boolean;
}

export interface AuditLog {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  financial: boolean;
}

export interface Settings {
  companyName: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  gstin?: string;
  receiptPrefix: string;
  bookingHoldDays: number;
}

export interface Database {
  schemaVersion: number;
  counters: Record<string, number>;
  users: User[];
  projects: Project[];
  plots: Plot[];
  customers: Customer[];
  brokers: Broker[];
  sponsorChanges: SponsorChange[];
  bookings: Booking[];
  transactions: Transaction[];
  commissionConfigs: CommissionConfig[];
  commissions: CommissionRecord[];
  promotionRules: PromotionRule[];
  promotionRequests: PromotionRequest[];
  promotionHistory: PromotionHistory[];
  documents: DocumentFile[];
  notifications: Notification[];
  auditLogs: AuditLog[];
  settings: Settings;
}
