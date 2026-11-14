import type { z } from 'zod';
import { ApiError } from '../db';
import type { Database } from '../types';

export function validate<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of r.error.issues) {
      const k = issue.path.join('.') || '_';
      if (!fieldErrors[k]) fieldErrors[k] = issue.message;
    }
    throw new ApiError(422, 'Please correct the highlighted fields.', fieldErrors);
  }
  return r.data;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export function paginate<T>(all: T[], page = 1, pageSize = 20): Page<T> {
  const start = (page - 1) * pageSize;
  return { items: all.slice(start, start + pageSize), total: all.length, page, pageSize };
}

export function lookups(d: Database) {
  const project = new Map(d.projects.map((p) => [p.id, p]));
  const plot = new Map(d.plots.map((p) => [p.id, p]));
  const customer = new Map(d.customers.map((c) => [c.id, c]));
  const broker = new Map(d.brokers.map((b) => [b.id, b]));
  const booking = new Map(d.bookings.map((b) => [b.id, b]));
  const tx = new Map(d.transactions.map((t) => [t.id, t]));
  return { project, plot, customer, broker, booking, tx };
}

export function notFound(what: string): never {
  throw new ApiError(404, `${what} not found.`);
}

export function matches(q: string | undefined, ...fields: (string | undefined)[]) {
  if (!q) return true;
  const s = q.toLowerCase();
  return fields.some((f) => f?.toLowerCase().includes(s));
}

/** Calendar day (YYYY-MM-DD) in the viewer's time zone – ISO strings are UTC, so slicing them is wrong in IST. */
export const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA');

export function inRange(iso: string, from?: Date, to?: Date) {
  const t = new Date(iso).getTime();
  if (from && t < from.getTime()) return false;
  if (to) {
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    if (t > end.getTime()) return false;
  }
  return true;
}
