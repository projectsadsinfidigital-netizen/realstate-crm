import { loginSchema } from '@estatepro/shared';
import { ApiError, audit, mutate, now, read } from '../db';
import { ctx, setSessionUserId } from '../session';
import { validate } from './common';

/**
 * PROTOTYPE ONLY: demo passwords per role. The real backend verifies bcrypt hashes
 * and issues a JWT; no credential ever lives in frontend code in production.
 */
export const DEMO_PASSWORDS = {
  SUPER_ADMIN: 'Admin@123',
  BROKER: 'Broker@123',
  ASSISTANT: 'Broker@123',
  CUSTOMER: 'Customer@123',
} as const;

export function login(input: unknown) {
  const { email, password } = validate(loginSchema, input);
  const user = read().users.find((u) => u.email === email);
  if (!user || DEMO_PASSWORDS[user.role] !== password) throw new ApiError(401, 'Invalid email or password.');
  if (!user.isActive) throw new ApiError(403, 'This account has been deactivated. Contact the administrator.');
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
  return { user: c.user, broker: c.broker, customer: c.customer };
}

export function demoAccounts() {
  const d = read();
  const admin = d.users.find((u) => u.role === 'SUPER_ADMIN');
  const broker = d.users.find((u) => u.email === 'amit.kulkarni@estatepro.in');
  const customer = d.users.find((u) => u.role === 'CUSTOMER');
  return [
    admin && { label: 'Super Admin', email: admin.email, password: DEMO_PASSWORDS.SUPER_ADMIN },
    broker && { label: 'Broker (P2)', email: broker.email, password: DEMO_PASSWORDS.BROKER },
    customer && { label: 'Customer', email: customer.email, password: DEMO_PASSWORDS.CUSTOMER },
  ].filter(Boolean) as { label: string; email: string; password: string }[];
}
