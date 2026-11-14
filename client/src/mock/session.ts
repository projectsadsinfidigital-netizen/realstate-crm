import { DEFAULT_ROLE_PERMISSIONS, type Permission } from '@estatepro/shared';
import { ApiError, currentTenantId, read, type Actor } from './db';
import { tenantRecord } from './platform-store';
import type { Broker, Customer, Database, User } from './types';
import { downlineIds } from './engine';

const SESSION_KEY = 'estatepro.session.v1';
let override: string | null = null;

export function getSessionUserId(): string | null {
  if (override) return override;
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function setSessionUserId(id: string | null) {
  try {
    if (id) localStorage.setItem(SESSION_KEY, id);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/** Used by the seed to perform operations as a specific user. */
export function runAs<T>(userId: string, fn: () => T): T {
  const prev = override;
  override = userId;
  try {
    return fn();
  } finally {
    override = prev;
  }
}

export interface Ctx {
  user: User;
  actor: Actor;
  broker?: Broker;
  customer?: Customer;
  isAdmin: boolean;
}

export function ctx(d: Database = read()): Ctx {
  const id = getSessionUserId();
  const user = id ? d.users.find((u) => u.id === id) : undefined;
  if (!user || !user.isActive) throw new ApiError(401, 'Your session has expired. Please sign in again.');
  if (tenantRecord(currentTenantId())?.status === 'SUSPENDED') throw new ApiError(401, 'This company account is suspended. Please contact EstatePro support.');
  return {
    user,
    actor: { id: user.id, name: user.name },
    broker: user.brokerId ? d.brokers.find((b) => b.id === user.brokerId) : undefined,
    customer: user.customerId ? d.customers.find((c) => c.id === user.customerId) : undefined,
    isAdmin: user.role === 'SUPER_ADMIN',
  };
}

export function can(user: User, perm: Permission) {
  return DEFAULT_ROLE_PERMISSIONS[user.role].includes(perm);
}

export function requirePerm(c: Ctx, perm: Permission) {
  if (!can(c.user, perm)) throw new ApiError(403, 'You do not have permission to perform this action.');
}

/** Brokers see their own records; team leaders additionally see aggregated downline data. */
export function brokerScope(d: Database, c: Ctx) {
  if (!c.broker) return { selfId: '', downline: [] as string[] };
  return { selfId: c.broker.id, downline: c.user.role === 'BROKER' ? downlineIds(d, c.broker.id) : [] };
}

export function canSeeCustomer(c: Ctx, customer: Customer) {
  if (c.isAdmin) return true;
  if (c.customer) return c.customer.id === customer.id;
  if (c.broker) return customer.assignedBrokerId === c.broker.id || customer.registeredById === c.user.id;
  return false;
}
