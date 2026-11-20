import { OWNER_ONLY_PERMISSIONS, type CompanyRoleKey, type PlatformRoleKey } from './roles.js';

export type PermissionScope = 'PLATFORM' | 'COMPANY';

interface PermissionDef {
  key: string;
  module: string;
  scope: PermissionScope;
  description: string;
}

/**
 * Permission catalogue. Seeded into the `permissions` table; the database is the
 * source of truth at runtime. Keys for modules not built yet are declared now so
 * role definitions stay stable across phases.
 *
 * `self:*` permissions mark roles whose data access is limited to their own records
 * (broker: own bookings / hierarchy / commission, customer: own properties & payments).
 */
export const PERMISSION_CATALOG = [
  // ---------- platform (Super Admin) ----------
  { key: 'platform:companies:read', module: 'companies', scope: 'PLATFORM', description: 'View registered companies' },
  { key: 'platform:companies:manage', module: 'companies', scope: 'PLATFORM', description: 'Register, edit, activate and suspend companies' },
  { key: 'platform:plans:manage', module: 'plans', scope: 'PLATFORM', description: 'Configure subscription plans and limits' },
  { key: 'platform:subscriptions:manage', module: 'subscriptions', scope: 'PLATFORM', description: 'Manage company subscriptions' },
  { key: 'platform:payments:read', module: 'payments', scope: 'PLATFORM', description: 'View platform subscription payments' },
  { key: 'platform:domains:manage', module: 'domains', scope: 'PLATFORM', description: 'Manage company subdomains and custom domains' },
  { key: 'platform:admins:manage', module: 'platform-admins', scope: 'PLATFORM', description: 'Manage platform administrators' },
  { key: 'platform:support:manage', module: 'support', scope: 'PLATFORM', description: 'Handle support tickets' },
  { key: 'platform:reports:read', module: 'reports', scope: 'PLATFORM', description: 'View platform revenue and usage reports' },
  { key: 'platform:audit:read', module: 'audit-logs', scope: 'PLATFORM', description: 'View platform audit logs' },
  { key: 'platform:settings:manage', module: 'settings', scope: 'PLATFORM', description: 'Manage platform settings' },
  { key: 'platform:resellers:read', module: 'resellers', scope: 'PLATFORM', description: 'View resellers, their companies and documents' },
  { key: 'platform:resellers:manage', module: 'resellers', scope: 'PLATFORM', description: 'Approve, suspend and edit resellers; add, move and detach companies' },
  { key: 'platform:reseller_billing:manage', module: 'resellers', scope: 'PLATFORM', description: 'Partner packages, licence invoices and reseller payments' },

  // ---------- company ----------
  { key: 'dashboard:view', module: 'dashboard', scope: 'COMPANY', description: 'View the company dashboard' },
  { key: 'users:read', module: 'users', scope: 'COMPANY', description: 'View company users' },
  { key: 'users:manage', module: 'users', scope: 'COMPANY', description: 'Invite, edit and disable company users' },
  { key: 'roles:read', module: 'roles', scope: 'COMPANY', description: 'View roles and permissions' },
  { key: 'roles:manage', module: 'roles', scope: 'COMPANY', description: 'Create and edit custom roles' },
  { key: 'settings:read', module: 'settings', scope: 'COMPANY', description: 'View company settings' },
  { key: 'settings:manage', module: 'settings', scope: 'COMPANY', description: 'Change company settings' },
  { key: 'subscription:manage', module: 'subscriptions', scope: 'COMPANY', description: "Manage the company's own subscription" },
  { key: 'projects:read', module: 'projects', scope: 'COMPANY', description: 'View projects' },
  { key: 'projects:manage', module: 'projects', scope: 'COMPANY', description: 'Create, edit and archive projects' },
  { key: 'inventory:read', module: 'property-inventory', scope: 'COMPANY', description: 'View layouts and properties' },
  { key: 'inventory:manage', module: 'property-inventory', scope: 'COMPANY', description: 'Create and edit layouts and properties' },
  { key: 'customers:read', module: 'customers', scope: 'COMPANY', description: 'View customers' },
  { key: 'customers:create', module: 'customers', scope: 'COMPANY', description: 'Register purchaser information' },
  { key: 'customers:manage', module: 'customers', scope: 'COMPANY', description: 'Edit customer records' },
  { key: 'kyc:read', module: 'customers', scope: 'COMPANY', description: 'View customer KYC documents' },
  { key: 'ownership:read', module: 'ownership', scope: 'COMPANY', description: 'View ownership records' },
  { key: 'ownership:manage', module: 'ownership', scope: 'COMPANY', description: 'Create and transfer ownership' },
  { key: 'bookings:read', module: 'bookings', scope: 'COMPANY', description: 'View bookings' },
  { key: 'bookings:manage', module: 'bookings', scope: 'COMPANY', description: 'Create and confirm bookings' },
  { key: 'bookings:cancel', module: 'bookings', scope: 'COMPANY', description: 'Request booking cancellation' },
  { key: 'cancellations:approve', module: 'bookings', scope: 'COMPANY', description: 'Approve or reject cancellations and refund amounts' },
  { key: 'adjustments:approve', module: 'transactions', scope: 'COMPANY', description: 'Approve price adjustments on bookings' },
  { key: 'promotions:manage', module: 'brokers', scope: 'COMPANY', description: 'Evaluate, approve and reject broker promotions' },
  { key: 'transactions:read', module: 'transactions', scope: 'COMPANY', description: 'View transactions' },
  { key: 'transactions:manage', module: 'transactions', scope: 'COMPANY', description: 'Record payments, refunds and adjustments' },
  { key: 'installments:read', module: 'installments', scope: 'COMPANY', description: 'View installment schedules' },
  { key: 'installments:manage', module: 'installments', scope: 'COMPANY', description: 'Create and update installment schedules' },
  { key: 'receipts:generate', module: 'transactions', scope: 'COMPANY', description: 'Generate receipts' },
  { key: 'brokers:read', module: 'brokers', scope: 'COMPANY', description: 'View brokers and hierarchy' },
  { key: 'brokers:manage', module: 'brokers', scope: 'COMPANY', description: 'Register brokers and edit hierarchy' },
  { key: 'commissions:read', module: 'commissions', scope: 'COMPANY', description: 'View commissions' },
  { key: 'commissions:configure', module: 'commissions', scope: 'COMPANY', description: 'Configure commission levels, rules and promotions' },
  { key: 'commissions:approve', module: 'commissions', scope: 'COMPANY', description: 'Approve, reject and reverse commissions' },
  { key: 'payouts:manage', module: 'commissions', scope: 'COMPANY', description: 'Record commission payouts' },
  { key: 'documents:read', module: 'documents', scope: 'COMPANY', description: 'View documents' },
  { key: 'documents:manage', module: 'documents', scope: 'COMPANY', description: 'Upload and archive documents' },
  { key: 'expenses:read', module: 'expenses', scope: 'COMPANY', description: 'View expenses' },
  { key: 'expenses:manage', module: 'expenses', scope: 'COMPANY', description: 'Record, edit and void expenses' },
  { key: 'reports:read', module: 'reports', scope: 'COMPANY', description: 'View operational reports' },
  { key: 'reports:financial', module: 'reports', scope: 'COMPANY', description: 'View financial reports' },
  { key: 'audit:read', module: 'audit-logs', scope: 'COMPANY', description: 'View company audit logs' },
  { key: 'notifications:read', module: 'notifications', scope: 'COMPANY', description: 'View own notifications' },
  { key: 'self:broker', module: 'brokers', scope: 'COMPANY', description: 'Broker self-service (own records only)' },
  { key: 'self:customer', module: 'customers', scope: 'COMPANY', description: 'Customer self-service (own records only)' },
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSION_CATALOG)[number]['key'];

export const PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key) as PermissionKey[];
export const COMPANY_PERMISSION_KEYS = PERMISSION_CATALOG.filter((p) => p.scope === 'COMPANY').map(
  (p) => p.key,
) as PermissionKey[];
export const PLATFORM_PERMISSION_KEYS = PERMISSION_CATALOG.filter((p) => p.scope === 'PLATFORM').map(
  (p) => p.key,
) as PermissionKey[];

/** Everything a company can do. The owner always has all of it (also permissions added in later versions). */
export const OWNER_PERMISSION_KEYS = COMPANY_PERMISSION_KEYS.filter((k) => !k.startsWith('self:'));
const companyAdmin = OWNER_PERMISSION_KEYS.filter((k) => !(OWNER_ONLY_PERMISSIONS as readonly string[]).includes(k));

/**
 * What a reseller user may do inside one of the reseller's companies: Company Admin powers, never
 * the owner-only ones (roles, ownership transfer, closure – guarded by isOwner as well) and not the
 * platform subscription checkout (reseller-managed companies are billed by their reseller).
 */
export const PARTNER_COMPANY_PERMISSIONS: PermissionKey[] = companyAdmin.filter((k) => k !== 'subscription:manage');

/** Default permissions per built-in role. Copied into each company's roles when the company is created. */
export const DEFAULT_ROLE_PERMISSIONS: Record<PlatformRoleKey | CompanyRoleKey, PermissionKey[]> = {
  SUPER_ADMIN: PLATFORM_PERMISSION_KEYS,
  FINANCE: [
    'platform:companies:read',
    'platform:payments:read',
    'platform:reports:read',
    'platform:resellers:read',
    'platform:reseller_billing:manage',
  ],
  SUPPORT: ['platform:companies:read', 'platform:support:manage', 'platform:resellers:read'],
  OWNER: OWNER_PERMISSION_KEYS,
  COMPANY_ADMIN: companyAdmin,
  MANAGER: [
    'dashboard:view',
    'users:read',
    'projects:read',
    'projects:manage',
    'inventory:read',
    'inventory:manage',
    'customers:read',
    'customers:create',
    'customers:manage',
    'ownership:read',
    'bookings:read',
    'bookings:manage',
    'bookings:cancel',
    'transactions:read',
    'installments:read',
    'brokers:read',
    'commissions:read',
    'documents:read',
    'documents:manage',
    'expenses:read',
    'reports:read',
    'reports:financial',
    'notifications:read',
  ],
  BROKER: [
    'self:broker',
    'dashboard:view',
    'projects:read',
    'inventory:read',
    'customers:create',
    'bookings:read',
    'brokers:read',
    'commissions:read',
    'notifications:read',
  ],
  ASSISTANT: [
    'dashboard:view',
    'projects:read',
    'inventory:read',
    'inventory:manage',
    'customers:read',
    'customers:create',
    'customers:manage',
    'bookings:read',
    'documents:read',
    'documents:manage',
    'notifications:read',
  ],
  ACCOUNTANT: [
    'dashboard:view',
    'customers:read',
    'bookings:read',
    'transactions:read',
    'transactions:manage',
    'installments:read',
    'installments:manage',
    'receipts:generate',
    'commissions:read',
    'payouts:manage',
    'expenses:read',
    'expenses:manage',
    'reports:read',
    'reports:financial',
    'notifications:read',
  ],
  CUSTOMER: ['self:customer', 'notifications:read'],
};

export function isPermissionKey(value: string): value is PermissionKey {
  return (PERMISSION_KEYS as string[]).includes(value);
}
