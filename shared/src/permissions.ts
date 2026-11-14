import type { RoleName } from './enums';

export const PERMISSIONS = [
  'dashboard:admin',
  'projects:read',
  'projects:write',
  'plots:read',
  'plots:write',
  'customers:read',
  'customers:write',
  'brokers:read',
  'brokers:write',
  'network:read',
  'bookings:read',
  'bookings:create',
  'bookings:approve',
  'transactions:read',
  'transactions:write',
  'transactions:verify',
  'commissions:read',
  'commissions:configure',
  'commissions:approve',
  'commissions:pay',
  'promotions:read',
  'promotions:configure',
  'promotions:approve',
  'reports:read',
  'settings:write',
  'audit:read',
  'documents:upload',
  'self:broker',
  'self:customer',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * Default role → permission mapping. Seeded into the roles/permissions tables;
 * the database is the source of truth at runtime.
 * Broker/assistant permissions are additionally scoped to own + downline data in services.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  SUPER_ADMIN: PERMISSIONS.filter((p) => !p.startsWith('self:')) as Permission[],
  BROKER: [
    'self:broker',
    'projects:read',
    'plots:read',
    'customers:read',
    'customers:write',
    'network:read',
    'bookings:read',
    'bookings:create',
    'transactions:read',
    'commissions:read',
    'promotions:read',
    'documents:upload',
  ],
  ASSISTANT: [
    'self:broker',
    'projects:read',
    'plots:read',
    'customers:read',
    'customers:write',
    'bookings:read',
    'bookings:create',
    'transactions:read',
    'commissions:read',
    'promotions:read',
    'documents:upload',
  ],
  CUSTOMER: ['self:customer'],
};
