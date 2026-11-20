/**
 * Built-in role keys. SUPER_ADMIN is a platform role (user has no company);
 * every other role is created per company so each company can adjust it.
 *
 * The spec's five roles map onto these keys:
 *   platform_super_admin → SUPER_ADMIN
 *   tenant_owner         → OWNER          (exactly one per company, cannot be removed)
 *   tenant_admin         → COMPANY_ADMIN, MANAGER, ASSISTANT, ACCOUNTANT and custom roles
 *                          (ready-made permission sets the owner can edit)
 *   broker               → BROKER         (sees only the projects assigned to them)
 *   customer             → CUSTOMER       (sees only their own records)
 */
/** FINANCE / SUPPORT are limited platform staff roles (reseller billing / support). */
export const PLATFORM_ROLE_KEYS = ['SUPER_ADMIN', 'FINANCE', 'SUPPORT'] as const;
export const COMPANY_ROLE_KEYS = [
  'OWNER',
  'COMPANY_ADMIN',
  'MANAGER',
  'BROKER',
  'ASSISTANT',
  'ACCOUNTANT',
  'CUSTOMER',
] as const;

export type PlatformRoleKey = (typeof PLATFORM_ROLE_KEYS)[number];
export type CompanyRoleKey = (typeof COMPANY_ROLE_KEYS)[number];
export type SystemRoleKey = PlatformRoleKey | CompanyRoleKey;

export const ROLE_LABELS: Record<SystemRoleKey, string> = {
  SUPER_ADMIN: 'Super Admin',
  FINANCE: 'Platform Finance',
  SUPPORT: 'Platform Support',
  OWNER: 'Owner',
  COMPANY_ADMIN: 'Company Admin',
  MANAGER: 'Manager',
  BROKER: 'Broker',
  ASSISTANT: 'Assistant',
  ACCOUNTANT: 'Accountant',
  CUSTOMER: 'Customer',
};

/** What kind of company member a user is. Every company user is exactly one kind. */
export type MemberKind = 'OWNER' | 'ADMIN' | 'BROKER' | 'CUSTOMER';

/** Role key → member kind. Every role that is not OWNER / BROKER / CUSTOMER is an admin (team) role. */
export function roleKind(key: string): MemberKind {
  if (key === 'OWNER' || key === 'BROKER' || key === 'CUSTOMER') return key;
  return 'ADMIN';
}

/** Roles whose permissions are fixed by the platform (nobody can edit them). */
export const LOCKED_ROLE_KEYS: readonly string[] = ['OWNER', 'BROKER', 'CUSTOMER'];

/**
 * Permissions only the owner can hold. Managing roles = deciding what admins may do,
 * which the spec gives to the owner alone.
 */
export const OWNER_ONLY_PERMISSIONS = ['roles:manage'] as const;

/** Custom role keys created by the owner must look like this (and never clash with system keys). */
export const CUSTOM_ROLE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{2,39}$/;
