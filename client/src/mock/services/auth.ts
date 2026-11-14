import { loginSchema, planHas } from '@estatepro/shared';
import { ApiError, audit, currentTenantId, DEMO_TENANT, mutate, now, read, setTenant, withTenant } from '../db';
import { registry, tenantRecord } from '../platform-store';
import { ctx, setSessionUserId } from '../session';
import type { User } from '../types';
import { validate } from './common';

/**
 * PROTOTYPE ONLY: demo passwords per role for users without their own password.
 * The real backend verifies bcrypt hashes and issues a JWT that carries the tenant id;
 * no credential ever lives in frontend code in production.
 */
export const DEMO_PASSWORDS = {
  SUPER_ADMIN: 'Admin@123',
  BROKER: 'Broker@123',
  ASSISTANT: 'Broker@123',
  CUSTOMER: 'Customer@123',
} as const;

const passwordOk = (u: User, password: string) => (u.password ? u.password === password : DEMO_PASSWORDS[u.role] === password);

/** Finds the company an email belongs to. Emails are unique across the whole platform. */
function findUser(email: string) {
  for (const t of registry().tenants) {
    try {
      const user = withTenant(t.id, () => read().users.find((u) => u.email === email));
      if (user) return { tenant: t, user };
    } catch {
      /* company data missing – skip */
    }
  }
  return null;
}

export function login(input: unknown) {
  const { email, password } = validate(loginSchema, input);
  const found = findUser(email);
  if (!found || !passwordOk(found.user, password)) throw new ApiError(401, 'Invalid email or password.');
  const { tenant, user } = found;
  if (tenant.status === 'SUSPENDED') throw new ApiError(403, `${tenant.companyName}’s account is suspended. Please contact EstatePro support.`);
  if (!user.isActive) throw new ApiError(403, 'This account has been deactivated. Contact the administrator.');
  setTenant(tenant.id);
  if (user.role === 'CUSTOMER' && !planHas(read().subscription.plan, 'customerPortal'))
    throw new ApiError(403, 'The customer portal is not included in this company’s current plan. Please contact your broker.');
  mutate((d) => {
    const u = d.users.find((x) => x.id === user.id)!;
    u.lastLoginAt = now();
    audit(d, { id: u.id, name: u.name }, 'LOGIN', 'User', u.id, `${u.name} signed in.`);
  });
  setSessionUserId(user.id);
  return me();
}

export function logout() {
  setSessionUserId(null);
}

export function me() {
  const c = ctx();
  const t = tenantRecord(currentTenantId());
  const { password: _pw, ...user } = c.user;
  return {
    user,
    broker: c.broker,
    customer: c.customer,
    tenant: { id: currentTenantId(), name: read().settings.companyName || t?.companyName || '', isDemo: currentTenantId() === DEMO_TENANT },
  };
}

/** Sample logins for the demo company only. */
export function demoAccounts() {
  return withTenant(DEMO_TENANT, () => {
    const d = read();
    const admin = d.users.find((u) => u.role === 'SUPER_ADMIN');
    const broker = d.users.find((u) => u.email === 'amit.kulkarni@estatepro.in');
    const customer = d.users.find((u) => u.role === 'CUSTOMER');
    return [
      admin && { label: 'Super Admin', email: admin.email, password: DEMO_PASSWORDS.SUPER_ADMIN },
      broker && { label: 'Broker (P2)', email: broker.email, password: DEMO_PASSWORDS.BROKER },
      customer && { label: 'Customer', email: customer.email, password: DEMO_PASSWORDS.CUSTOMER },
    ].filter(Boolean) as { label: string; email: string; password: string }[];
  });
}
