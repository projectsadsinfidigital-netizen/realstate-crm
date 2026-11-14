/**
 * Platform (SaaS owner) registry: which companies exist, their status, and sales enquiries
 * from the public website. Separate from every company's own data.
 * PROTOTYPE: localStorage. BACKEND: a `tenants` + `enquiries` table and a separate owner login.
 */
import type { BillingCycle, PlanId } from '@estatepro/shared';
import { DEMO_TENANT, notifyChange } from './db';

export interface Tenant {
  id: string;
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  ownerMobile: string;
  city?: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  notes?: string;
  enquiryId?: string;
}

export interface Enquiry {
  id: string;
  name: string;
  companyName: string;
  email: string;
  mobile: string;
  city?: string;
  plan: PlanId;
  cycle: BillingCycle;
  message?: string;
  status: 'NEW' | 'CONTACTED' | 'CONVERTED' | 'CLOSED';
  createdAt: string;
  tenantId?: string;
}

export interface PlatformAdmin {
  email: string;
  name: string;
  /** PROTOTYPE ONLY */
  password: string;
}

export interface Registry {
  version: 1;
  admins: PlatformAdmin[];
  tenants: Tenant[];
  enquiries: Enquiry[];
}

const KEY = 'estatepro.platform.v1';
const SESSION = 'estatepro.platform.session';

function initial(): Registry {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  return {
    version: 1,
    admins: [{ email: 'owner@estatepro.app', name: 'Platform Owner', password: 'Owner@123' }],
    tenants: [
      {
        id: DEMO_TENANT,
        companyName: 'EstatePro Realty Pvt. Ltd. (demo)',
        ownerName: 'System Administrator',
        ownerEmail: 'admin@estatepro.in',
        ownerMobile: '9822000000',
        city: 'Nagpur',
        status: 'ACTIVE',
        createdAt: '2025-11-01T05:30:00.000Z',
        notes: 'Sample company with a year of demo data.',
      },
    ],
    enquiries: [
      { id: crypto.randomUUID(), name: 'Sachin Bhalerao', companyName: 'Shree Ganesh Developers', email: 'sachin@shreeganeshdevelopers.in', mobile: '9850123456', city: 'Pune', plan: 'COMMERCIAL', cycle: 'YEARLY', message: 'We have 3 layouts and 25 brokers. Need demo this week.', status: 'NEW', createdAt: ago(0.3) },
      { id: crypto.randomUUID(), name: 'Rekha Wankhede', companyName: 'Wankhede Land Developers', email: 'rekha.w@gmail.com', mobile: '9765004321', city: 'Amravati', plan: 'BASIC', cycle: 'MONTHLY', message: 'Single project, want to try first.', status: 'CONTACTED', createdAt: ago(2) },
    ],
  };
}

let cache: Registry | null = null;

export function registry(): Registry {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      cache = JSON.parse(raw) as Registry;
      return cache;
    }
  } catch {
    /* fall through */
  }
  cache = initial();
  saveRegistry(cache);
  return cache;
}

export function saveRegistry(r: Registry) {
  cache = r;
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    /* ignore */
  }
}

export function updateRegistry<T>(fn: (r: Registry) => T): T {
  const r = structuredClone(registry());
  const out = fn(r);
  saveRegistry(r);
  notifyChange();
  return out;
}

export const tenantRecord = (id: string) => registry().tenants.find((t) => t.id === id);

export function platformSession(): string | null {
  try {
    return localStorage.getItem(SESSION);
  } catch {
    return null;
  }
}
export function setPlatformSession(email: string | null) {
  try {
    if (email) localStorage.setItem(SESSION, email);
    else localStorage.removeItem(SESSION);
  } catch {
    /* ignore */
  }
}
