/**
 * Package limits.
 *
 * Each plan has a value per limit key (table `plan_limits`); the Super Admin can override any
 * of them for one company (table `tenant_limit_overrides`). The effective limit is the override
 * if there is one, otherwise the plan value.
 *
 *   null → unlimited
 *   0    → not allowed at all
 *   n    → at most n
 *
 * Going over a limit never deletes or hides data: existing records stay, only new ones are refused.
 */
export const LIMIT_KEYS = ['projects', 'admins', 'brokers', 'customers', 'properties', 'storageMb'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type Limits = Record<LimitKey, number | null>;

export const LIMIT_INFO: Record<LimitKey, { label: string; unit: string; errorCode: string; hint: string }> = {
  projects: { label: 'Projects', unit: 'projects', errorCode: 'PROJECT_LIMIT_REACHED', hint: 'Active (not archived) projects' },
  admins: {
    label: 'Admin users',
    unit: 'admin users',
    errorCode: 'ADMIN_LIMIT_REACHED',
    hint: 'Active team members other than the owner (brokers and customers not counted)',
  },
  brokers: { label: 'Brokers', unit: 'brokers', errorCode: 'BROKER_LIMIT_REACHED', hint: 'Broker logins that are not disabled' },
  customers: { label: 'Customers', unit: 'customers', errorCode: 'CUSTOMER_LIMIT_REACHED', hint: 'Active customer records' },
  properties: { label: 'Properties', unit: 'properties', errorCode: 'PROPERTY_LIMIT_REACHED', hint: 'Plots and units that are not cancelled' },
  storageMb: { label: 'Document storage', unit: 'MB', errorCode: 'STORAGE_LIMIT_REACHED', hint: 'Uploaded documents that are not archived' },
};

export const UNLIMITED: Limits = { projects: null, admins: null, brokers: null, customers: null, properties: null, storageMb: null };

/** Example values from the product spec. Editable; not applied automatically. */
export const SAMPLE_PLAN_LIMITS: Record<'STARTER' | 'BUSINESS' | 'ENTERPRISE', Limits> = {
  STARTER: { projects: 5, admins: 1, brokers: 5, customers: 100, properties: null, storageMb: null },
  BUSINESS: { projects: 20, admins: 3, brokers: 20, customers: 500, properties: null, storageMb: null },
  ENTERPRISE: { projects: null, admins: 10, brokers: 100, customers: null, properties: null, storageMb: null },
};

export function isLimitKey(v: string): v is LimitKey {
  return (LIMIT_KEYS as readonly string[]).includes(v);
}

/** "3 / 5", "3 / Unlimited", "Not included". */
export function limitText(used: number, max: number | null, unit = '') {
  if (max === null) return `${used.toLocaleString('en-IN')} / Unlimited`;
  if (max === 0) return 'Not included';
  return `${used.toLocaleString('en-IN')} / ${max.toLocaleString('en-IN')}${unit ? ` ${unit}` : ''}`;
}
