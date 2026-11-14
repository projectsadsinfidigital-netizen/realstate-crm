import type { AuditLog, Database, Notification } from './types';

const STORAGE_KEY = 'estatepro.db.v1';
export const SCHEMA_VERSION = 1;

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
  };
}

function runSeed() {
  if (!seedFn) throw new Error('Seed not registered');
  db = emptyDatabase();
  seeding = true;
  try {
    seedFn();
  } finally {
    seeding = false;
  }
  persist(db);
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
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
  runSeed();
}

export const isSeeding = () => seeding;

function persist(d: Database) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
  } catch {
    /* quota exceeded – the session keeps working in memory */
  }
}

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

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function resetDatabase() {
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

export function notify(d: Database, audience: string, title: string, body: string, link?: string) {
  const n: Notification = { id: uid(), audience, title, body, link, createdAt: now(), read: false };
  d.notifications.unshift(n);
}
