import type { Tx } from './db.js';

/** Atomically increments and returns a per-company counter (race-safe: single upsert statement). */
export async function nextCounter(tx: Tx, companyId: string, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO company_counters (company_id, key, value) VALUES (${companyId}::uuid, ${key}, 1)
    ON CONFLICT (company_id, key) DO UPDATE SET value = company_counters.value + 1
    RETURNING value`;
  return rows[0]!.value;
}

export const pad = (n: number, width = 4) => String(n).padStart(width, '0');

/** Converts Prisma Decimal / Date values for JSON DTOs. */
export const dec = (v: { toFixed(n: number): string } | null | undefined, places = 2) =>
  v === null || v === undefined ? null : v.toFixed(places);
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
/** DATE columns → "YYYY-MM-DD". */
export const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const toDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
