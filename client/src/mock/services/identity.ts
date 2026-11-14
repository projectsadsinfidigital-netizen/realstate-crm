import { ApiError, currentTenantId, read, withTenant } from '../db';
import { registry } from '../platform-store';

/** Login emails are unique across every company on the platform. */
export function emailUsedInAnotherCompany(email: string) {
  const here = currentTenantId();
  for (const t of registry().tenants) {
    if (t.id === here) continue;
    try {
      if (withTenant(t.id, () => read().users.some((u) => u.email === email))) return true;
    } catch {
      /* missing company data */
    }
  }
  return false;
}

export function assertLoginEmailFree(email: string, field = 'email') {
  if (emailUsedInAnotherCompany(email)) throw new ApiError(409, 'This email is already used for a login on EstatePro. Use a different email.', { [field]: 'Email already in use' });
}
