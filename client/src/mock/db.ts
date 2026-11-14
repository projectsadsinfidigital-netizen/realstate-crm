import type { Activity, AuditLog, Database, Notification } from './types';

const STORAGE_KEY = 'estatepro.db.v1';
/** Bump when the shape changes – browsers holding an older copy are re-seeded. v2: CRM + subscription. */
export const SCHEMA_VERSION = 2;

/** Error shape the real backend will also use: HTTP-like status + message (+ field errors). */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

let db: Database | null = null;
const listeners = new Set<() => void>();
let seedFn: (() => void) | null = null;
let seeding = false;

// ---------------------------------------------------------------- multi-tenancy
/**
 * Every company (tenant) that buys a plan gets its own isolated database.
 * PROTOTYPE: each tenant is a separate localStorage entry. BACKEND: a tenantId column on
 * every table (or a schema per tenant), taken from the signed-in user's JWT – never from the client.
 */
export const DEMO_TENANT = 'demo';
const TENANT_KEY = 'estatepro.session.tenant';
const storageKey = (t: string) => (t === DEMO_TENANT ? STORAGE_KEY : `estatepro.db.t.${t}`);

function loadSessionTenant() {
  try {
    return localStorage.getItem(TENANT_KEY) ?? DEMO_TENANT;
  } catch {
    return DEMO_TENANT;
  }
}
let tenantId = loadSessionTenant();

export const currentTenantId = () => tenantId;

/** Switch the active company (on sign-in). Persisted so a page reload stays in the same company. */
export function setTenant(id: string) {
  tenantId = id;
  db = null;
  try {
    localStorage.setItem(TENANT_KEY, id);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

/** Run `fn` against another company's database without changing the signed-in company. */
export function withTenant<T>(id: string, fn: () => T): T {
  const prevTenant = tenantId;
  const prevDb = db;
  tenantId = id;
  db = null;
  try {
    return fn();
  } finally {
    tenantId = prevTenant;
    db = prevDb;
  }
}

export function tenantExists(id: string) {
  if (id === DEMO_TENANT) return true;
  try {
    return localStorage.getItem(storageKey(id)) !== null;
  } catch {
    return false;
  }
}

/** Creates and stores a brand-new company database. */
export function createTenantDatabase(id: string, build: (d: Database) => void) {
  const d = emptyDatabase();
  build(d);
  persistTo(id, d);
}

export function deleteTenantDatabase(id: string) {
  if (id === DEMO_TENANT) return;
  try {
    localStorage.removeItem(storageKey(id));
  } catch {
    /* ignore */
  }
}

/** The seed runs the real service functions against an empty database. */
export function registerSeed(fn: () => void) {
  seedFn = fn;
}

export function emptyDatabase(): Database {
  return {
    schemaVersion: SCHEMA_VERSION,
    counters: {},
    users: [],
    projects: [],
    plots: [],
    customers: [],
    brokers: [],
    sponsorChanges: [],
    bookings: [],
    transactions: [],
    commissionConfigs: [],
    commissions: [],
    promotionRules: [],
    promotionRequests: [],
    promotionHistory: [],
    documents: [],
    notifications: [],
    auditLogs: [],
    settings: { companyName: 'EstatePro Realty Pvt. Ltd.', receiptPrefix: 'RCPT', bookingHoldDays: 15 },
    leads: [],
    tasks: [],
    siteVisits: [],
    activities: [],
    referrals: [],
    referralSettings: { enabled: true, mode: 'PERCENT', pctUnits: 5_000, fixedPaise: 0, requiresApproval: true },
    subscription: {
      plan: 'COMMERCIAL',
      cycle: 'MONTHLY',
      status: 'ACTIVE',
      startedAt: new Date().toISOString(),
      currentPeriodStart: new Date().toISOString(),
      currentPeriodEnd: new Date().toISOString(),
      cancelAtPeriodEnd: false,
    },
    invoices: [],
  };
}

/** Only the demo company is seeded with sample data. */
function runSeed() {
  if (!seedFn) throw new Error('Seed not registered');
  db = emptyDatabase();
  seeding = true;
  const prev = tenantId;
  try {
    seedFn();
  } finally {
    seeding = false;
  }
  persistTo(prev, db);
}

function load() {
  try {
    const raw = localStorage.getItem(storageKey(tenantId));
    if (raw) {
      const parsed = JSON.parse(raw) as Database;
      if (parsed.schemaVersion === SCHEMA_VERSION) {
        db = parsed;
        return;
      }
    }
  } catch {
    /* storage unavailable or corrupt – fall back to seed */
  }
  if (tenantId === DEMO_TENANT) return runSeed();
  // A real company's data is never replaced with sample data.
  throw new ApiError(401, 'This company account could not be found. Please sign in again.');
}

export const isSeeding = () => seeding;

function persistTo(t: string, d: Database) {
  try {
    localStorage.setItem(storageKey(t), JSON.stringify(d));
  } catch {
    /* quota exceeded – the session keeps working in memory */
  }
}
const persist = (d: Database) => persistTo(tenantId, d);

/** Read-only access. Never mutate the returned object – use `mutate`. */
export function read(): Database {
  if (!db) load();
  return db!;
}

/**
 * Atomic write – the prototype equivalent of a database transaction.
 * The callback works on a draft copy; if it throws, nothing is committed.
 */
export function mutate<T>(fn: (draft: Database) => T): T {
  if (seeding) return fn(read()); // seed builds in place; persisted once at the end
  const draft = structuredClone(read());
  const result = fn(draft);
  db = draft;
  persist(draft);
  listeners.forEach((l) => l());
  return result;
}

/** Tell open screens to refresh (used by the platform registry, which lives outside any company DB). */
export const notifyChange = () => listeners.forEach((l) => l());

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function resetDatabase() {
  if (tenantId !== DEMO_TENANT) throw new ApiError(403, 'Only the demo company can be reset.');
  runSeed();
  listeners.forEach((l) => l());
}

export const uid = () => crypto.randomUUID();

/** Human-readable sequential codes, e.g. PLT-00042. */
export function nextCode(d: Database, prefix: string, width = 5) {
  const n = (d.counters[prefix] ?? 0) + 1;
  d.counters[prefix] = n;
  return `${prefix}-${String(n).padStart(width, '0')}`;
}

/** The clock can be overridden while seeding historical data. */
let clockOverride: Date | null = null;
export const now = () => (clockOverride ?? new Date()).toISOString();
export function withClock<T>(at: Date, fn: () => T): T {
  const prev = clockOverride;
  clockOverride = at;
  try {
    return fn();
  } finally {
    clockOverride = prev;
  }
}

export interface Actor {
  id: string;
  name: string;
}

export function audit(
  d: Database,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string | undefined,
  summary: string,
  financial = false,
) {
  const entry: AuditLog = {
    id: uid(),
    at: now(),
    actorId: actor.id,
    actorName: actor.name,
    action,
    entityType,
    entityId,
    summary,
    financial,
  };
  d.auditLogs.unshift(entry);
}

/** Append to the CRM activity timeline of a lead or customer. */
export function logActivity(d: Database, actor: Actor, entityType: 'LEAD' | 'CUSTOMER', entityId: string, type: Activity['type'], summary: string) {
  d.activities.unshift({ id: uid(), entityType, entityId, type, summary, at: now(), byUserId: actor.id, byName: actor.name });
}

export function notify(d: Database, audience: string, title: string, body: string, link?: string) {
  const n: Notification = { id: uid(), audience, title, body, link, createdAt: now(), read: false };
  d.notifications.unshift(n);
}
