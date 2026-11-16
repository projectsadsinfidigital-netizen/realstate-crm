/**
 * Short-lived in-memory cache for the per-request identity lookups (host → company, token → user,
 * roles, permissions, subscription). Without it every API call pays several extra database round
 * trips before doing any real work – painful when the database is far away.
 *
 * Safety:
 *  - entries expire after AUTH_CACHE_TTL_MS (default 30 s), so changes made by another API instance
 *    or a background job are picked up within that time;
 *  - every non-GET request clears the whole cache before and after it runs, so role, user, company
 *    and subscription changes made through this instance take effect immediately;
 *  - the token itself is still verified on every request.
 */
import type { RequestHandler } from 'express';
import { env } from '../config/env.js';

const MAX_ENTRIES = 5_000;
const store = new Map<string, { value: unknown; expires: number }>();

export async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const ttl = env.AUTH_CACHE_TTL_MS;
  if (ttl <= 0) return load();
  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  const value = await load();
  // Never cache "not found": a company / user created or verified a moment later must work at once.
  if (value === null || value === undefined) return value;
  if (store.size >= MAX_ENTRIES) store.clear();
  store.set(key, { value, expires: Date.now() + ttl });
  return value;
}

export function clearAuthCache() {
  store.clear();
}

/** Clears the cache around every write request. */
export const invalidateAuthCacheOnWrite: RequestHandler = (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    clearAuthCache();
    res.on('finish', clearAuthCache);
  }
  next();
};
