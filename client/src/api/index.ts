/**
 * API facade used by every page.
 *
 * PROTOTYPE: each method calls the in-browser mock service (src/mock/services).
 * BACKEND HAND-OFF: replace each body with the Axios call in the comment next to it
 * (see `http.ts`). Pages never import from `src/mock` directly, so nothing else changes.
 */
import '@/mock/seed';
import * as auth from '@/mock/services/auth';
import * as projects from '@/mock/services/projects';
import * as plots from '@/mock/services/plots';
import * as customers from '@/mock/services/customers';
import * as brokers from '@/mock/services/brokers';
import * as bookings from '@/mock/services/bookings';
import * as transactions from '@/mock/services/transactions';
import * as commissions from '@/mock/services/commissions';
import * as promotions from '@/mock/services/promotions';
import * as dashboard from '@/mock/services/dashboard';
import * as reports from '@/mock/services/reports';
import * as system from '@/mock/services/system';

const LATENCY_MS = 180;

type AnyFn = (...args: never[]) => unknown;
type Async<F extends AnyFn> = (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>;
type AsyncModule<M> = { [K in keyof M]: M[K] extends AnyFn ? Async<M[K]> : never };

function asyncify<M extends Record<string, unknown>>(mod: M): AsyncModule<M> {
  const out: Record<string, unknown> = {};
  for (const [k, fn] of Object.entries(mod)) {
    if (typeof fn !== 'function') continue;
    out[k] = async (...args: unknown[]) => {
      await new Promise((r) => setTimeout(r, LATENCY_MS));
      return (fn as (...a: unknown[]) => unknown)(...args);
    };
  }
  return out as AsyncModule<M>;
}

export const api = {
  auth: asyncify(auth), //          POST /auth/login · POST /auth/logout · GET /auth/me
  projects: asyncify(projects), //  GET/POST /projects · GET/PUT /projects/:id · POST /projects/:id/archive
  plots: asyncify(plots), //        GET/POST /plots · POST /plots/bulk · GET/PATCH /plots/:id
  customers: asyncify(customers), // GET/POST /customers · GET/PUT /customers/:id · PATCH /customers/:id/kyc
  brokers: asyncify(brokers), //    GET/POST /brokers · GET/PUT /brokers/:id · PATCH /brokers/:id/status|sponsor · GET /network
  bookings: asyncify(bookings), //  GET/POST /bookings · GET /bookings/:id · POST /bookings/:id/decision|cancel
  transactions: asyncify(transactions), // GET/POST /transactions · GET /transactions/:id · POST /transactions/:id/verify
  commissions: asyncify(commissions), //   GET /commissions · POST /commissions/decision|payout · GET/POST /commission-configs
  promotions: asyncify(promotions), //     GET /promotions · PUT /promotion-rules/:level · POST /promotions/evaluate · POST /promotion-requests/:id/decision
  dashboard: asyncify(dashboard), //       GET /dashboard/admin|broker|customer
  reports: asyncify(reports), //           GET /reports/:id?from&to&projectId&brokerId&status&format
  system: asyncify(system), //             GET/PUT /settings · GET /audit-logs · GET /notifications · POST /documents
};

export { REPORTS, type ReportId, type ReportResult, type ReportColumn } from '@/mock/services/reports';
export { ApiError } from '@/mock/db';
export { subscribe as subscribeToChanges } from '@/mock/db';
