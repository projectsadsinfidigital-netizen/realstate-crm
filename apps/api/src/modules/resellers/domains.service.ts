/**
 * Reseller custom domains.
 *
 *   claim   → reseller mode insert; the database forces status PENDING, a fresh token and a
 *             72-hour expiry, releases expired claims of others, and refuses host names used by
 *             another tenant (company custom domains included).
 *   verify  → the server looks up TXT <prefix>.<host> and compares it with the token. Only the
 *             server (system mode) may write the verification fields (database guard). One check
 *             per DOMAIN_CHECK_COOLDOWN_SECONDS per domain. Verified → optional Vercel attachment.
 *   resolve → a VERIFIED host serves that reseller's portal (tenant-resolver.ts).
 */
import type { Request } from 'express';
import type { ResellerDomainDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { env, platformHosts } from '../../config/env.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { clearAuthCache } from '../../shared/auth-cache.js';
import { hostingDomains, txtResolver } from '../../shared/domain-providers.js';
import { resellerOf } from './reseller-auth.js';
import { writeResellerAudit } from './reseller-common.js';

type DomainRow = Prisma.ResellerDomainGetPayload<object>;
const root = env.PLATFORM_ROOT_DOMAIN.toLowerCase();
const COOLDOWN_MS = () => env.DOMAIN_CHECK_COOLDOWN_SECONDS * 1000;

export const txtNameFor = (hostname: string) => `${env.DOMAIN_VERIFY_PREFIX}.${hostname}`;

export function toDomainDto(d: DomainRow): ResellerDomainDto {
  const next = d.lastCheckedAt ? new Date(d.lastCheckedAt.getTime() + COOLDOWN_MS()) : null;
  return {
    id: d.id,
    hostname: d.hostname,
    status: d.status,
    isPrimary: d.isPrimary,
    txtRecordName: txtNameFor(d.hostname),
    txtRecordValue: d.verificationToken,
    verifiedAt: d.verifiedAt?.toISOString() ?? null,
    lastCheckedAt: d.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: d.status === 'VERIFIED' || !next || next.getTime() <= Date.now() ? null : next.toISOString(),
    checkCount: d.checkCount,
    lastError: d.lastError,
    expiresAt: d.expiresAt?.toISOString() ?? null,
    sslStatus: d.vercelStatus,
    createdAt: d.createdAt.toISOString(),
  };
}

/** Host names a partner may not use: the platform's own, IP addresses, localhost-like names. */
export function assertClaimableHost(hostname: string) {
  if (hostname === root || hostname.endsWith(`.${root}`) || platformHosts.has(hostname)) {
    throw badRequest(`Use your own domain – addresses under ${root} are managed by the platform.`);
  }
  if (/^\d+(\.\d+){3}$/.test(hostname) || /(^|\.)(localhost|local|internal|test|example|invalid)$/.test(hostname)) {
    throw badRequest('This host name cannot be used.');
  }
}

export async function listDomains(req: Request) {
  const r = resellerOf(req);
  const rows = await db.reseller(r.resellerUserId, (tx) => tx.resellerDomain.findMany({ orderBy: { createdAt: 'asc' } }));
  return rows.map(toDomainDto);
}

export async function claimDomain(req: Request, hostname: string) {
  const r = resellerOf(req);
  assertClaimableHost(hostname);
  return db.reseller(r.resellerUserId, async (tx) => {
    const d = await tx.resellerDomain.create({ data: { resellerId: r.resellerId, hostname } });
    await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_DOMAIN_CLAIMED', entityType: 'ResellerDomain', entityId: d.id, metadata: { hostname } });
    return toDomainDto(d);
  });
}

async function ownDomain(tx: Tx, id: string) {
  const d = await tx.resellerDomain.findUnique({ where: { id } });
  if (!d) throw notFound('Domain');
  return d;
}

/** Server-side DNS check. Reads in reseller mode (ownership), writes in system mode (guarded fields). */
export async function verifyDomain(req: Request, id: string) {
  const r = resellerOf(req);
  const d = await db.reseller(r.resellerUserId, (tx) => ownDomain(tx, id));
  if (d.status === 'VERIFIED') return toDomainDto(d);
  const now = new Date();
  if (d.status === 'EXPIRED' || (d.expiresAt && d.expiresAt <= now)) {
    await db.system((tx) => tx.resellerDomain.update({ where: { id }, data: { status: 'EXPIRED' } }));
    throw new AppError(410, 'DOMAIN_CLAIM_EXPIRED', 'This claim expired after 72 hours. Remove it and add the domain again.');
  }
  if (d.lastCheckedAt && now.getTime() - d.lastCheckedAt.getTime() < COOLDOWN_MS()) {
    const wait = Math.ceil((d.lastCheckedAt.getTime() + COOLDOWN_MS() - now.getTime()) / 1000);
    throw new AppError(429, 'DOMAIN_CHECK_COOLDOWN', `Please wait ${wait} seconds before checking again.`, { retryAfterSeconds: wait });
  }

  let found: string[] = [];
  let lookupError: string | null = null;
  try {
    found = await txtResolver().resolve(txtNameFor(d.hostname));
  } catch {
    lookupError = 'DNS lookup failed. Please try again in a minute.';
  }
  const ok = found.some((v) => v.trim() === d.verificationToken);

  let updated = await db.system(async (tx) => {
    // Claim again under the row lock: a parallel check may have finished first.
    const fresh = await tx.resellerDomain.findUniqueOrThrow({ where: { id } });
    if (fresh.status === 'VERIFIED') return fresh;
    const row = await tx.resellerDomain.update({
      where: { id },
      data: ok
        ? { status: 'VERIFIED', verifiedAt: now, expiresAt: null, lastCheckedAt: now, checkCount: { increment: 1 }, lastError: null }
        : {
            status: 'PENDING',
            lastCheckedAt: now,
            checkCount: { increment: 1 },
            lastError: lookupError ?? (found.length ? 'A TXT record exists but its value does not match.' : 'TXT record not found yet. DNS changes can take up to an hour.'),
          },
    });
    // The first verified domain becomes the primary one.
    if (ok && !(await tx.resellerDomain.count({ where: { resellerId: row.resellerId, isPrimary: true } }))) {
      return tx.resellerDomain.update({ where: { id }, data: { isPrimary: true } });
    }
    return row;
  });

  if (ok) {
    const hosting = hostingDomains();
    if (hosting.enabled) {
      const res = await hosting.attach(d.hostname).catch(() => ({ attached: false, status: 'ERROR' }));
      updated = await db.system((tx) =>
        tx.resellerDomain.update({ where: { id }, data: { vercelStatus: res.status, vercelAttachedAt: res.attached ? new Date() : null } }),
      );
    }
    clearAuthCache();
    await db.reseller(r.resellerUserId, (tx) =>
      writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_DOMAIN_VERIFIED', entityType: 'ResellerDomain', entityId: id, metadata: { hostname: d.hostname } }),
    );
  }
  return toDomainDto(updated);
}

export async function setPrimary(req: Request, id: string) {
  const r = resellerOf(req);
  return db.reseller(r.resellerUserId, async (tx) => {
    const d = await ownDomain(tx, id);
    if (d.status !== 'VERIFIED') throw conflict('Only a verified domain can be the primary one.', 'DOMAIN_NOT_VERIFIED');
    await tx.resellerDomain.updateMany({ where: { isPrimary: true, id: { not: id } }, data: { isPrimary: false } });
    const row = await tx.resellerDomain.update({ where: { id }, data: { isPrimary: true } });
    await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_DOMAIN_PRIMARY', entityType: 'ResellerDomain', entityId: id, metadata: { hostname: d.hostname } });
    return toDomainDto(row);
  });
}

/** Removes a domain (the portal stops answering on it). */
export async function removeDomain(req: Request, id: string, by: 'RESELLER' | 'PLATFORM', resellerId?: string) {
  const run = <T>(fn: (tx: Tx) => Promise<T>) => (by === 'RESELLER' ? db.reseller(resellerOf(req).resellerUserId, fn) : db.platform(fn));
  const d = await run(async (tx) => {
    const row = await ownDomain(tx, id);
    if (resellerId && row.resellerId !== resellerId) throw notFound('Domain');
    await tx.resellerDomain.delete({ where: { id } });
    await writeResellerAudit(tx, req, { resellerId: row.resellerId, action: 'RESELLER_DOMAIN_REMOVED', entityType: 'ResellerDomain', entityId: id, metadata: { hostname: row.hostname, by } });
    return row;
  });
  if (d.vercelAttachedAt) await hostingDomains().detach(d.hostname);
  clearAuthCache();
}

/** Marks unverified claims older than 72 hours as EXPIRED (they are released on the next claim). */
export async function expireDomainClaims(now = new Date()) {
  const res = await db.system((tx) =>
    tx.resellerDomain.updateMany({ where: { status: { in: ['PENDING', 'FAILED'] }, expiresAt: { lte: now } }, data: { status: 'EXPIRED' } }),
  );
  return res.count;
}
