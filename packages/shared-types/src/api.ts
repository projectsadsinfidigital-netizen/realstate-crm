import type { ManagedByReseller } from './reseller.js';
import type { AccessLevel, CompanyStatus, SubscriptionStatus, UserStatus } from './enums.js';
import type { PermissionKey } from './permissions.js';
import type { MemberKind } from './roles.js';

/** Error envelope returned by every failing API call. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export interface Paginated<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SubscriptionSummary {
  status: SubscriptionStatus | null;
  planCode: string | null;
  planName: string | null;
  currentPeriodEnd: string | null;
  /** FULL = normal use, READ_ONLY = lapsed subscription (data is kept, writes are blocked). */
  access: AccessLevel;
  /** Set when a reseller provides (and bills) this company – no platform checkout then. */
  managedBy?: ManagedByReseller | null;
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    fullName: string;
    status: UserStatus;
  };
  /** null on the platform (Super Admin) host. */
  company: {
    id: string;
    name: string;
    slug: string;
    status: CompanyStatus;
  } | null;
  /** RESELLER = partner portal (partners.<root> or a partner's own domain). */
  context: 'PLATFORM' | 'COMPANY' | 'RESELLER';
  roles: { key: string; name: string }[];
  /** Company members only (null on the platform host). */
  memberKind: MemberKind | null;
  isOwner: boolean;
  permissions: PermissionKey[];
  subscription: SubscriptionSummary | null;
}

export interface UserListItem {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  roles: { key: string; name: string }[];
  memberKind: MemberKind;
  isOwner: boolean;
  createdAt: string;
}

export interface RoleListItem {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  kind: MemberKind;
  /** false for OWNER / BROKER / CUSTOMER: their permissions are fixed. */
  editable: boolean;
  permissions: PermissionKey[];
  userCount: number;
}

/** A company user as the Super Admin sees it (for picking a new owner). */
export interface CompanyMemberItem {
  id: string;
  fullName: string;
  email: string;
  status: UserStatus;
  memberKind: MemberKind;
  isOwner: boolean;
}

export interface CompanyListItem {
  id: string;
  name: string;
  slug: string;
  status: CompanyStatus;
  createdAt: string;
  userCount: number;
  subscription: { status: SubscriptionStatus; planCode: string; billingCycle: string } | null;
}

export interface AuditLogItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorEmail: string | null;
  isCrossTenant: boolean;
  metadata: unknown;
  createdAt: string;
}
