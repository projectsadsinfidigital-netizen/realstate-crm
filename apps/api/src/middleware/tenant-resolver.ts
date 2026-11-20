/**
 * Step 1–4 of the tenant workflow: host name → company → status check.
 *
 *   yourdomain.com / localhost           → PLATFORM (Super Admin)
 *   <slug>.yourdomain.com                → company with that slug
 *   <slug>.localhost                     → same, for local development (no DNS needed)
 *   crm.customer-domain.in               → company owning that verified custom domain
 *   localhost + X-Tenant-Slug: <slug>    → development only (ALLOW_TENANT_HEADER=true)
 *
 * The company id is never read from the request body, query or headers.
 */
import type { RequestHandler } from 'express';
import { env, platformHosts } from '../config/env.js';
import { db } from '../shared/db.js';
import { cached } from '../shared/auth-cache.js';
import { AppError } from '../shared/errors.js';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const root = env.PLATFORM_ROOT_DOMAIN.toLowerCase();

export function normalizeHost(hostname: string | undefined): string {
  return (hostname ?? '').trim().toLowerCase().replace(/\.$/, '');
}

export type HostLookup =
  | { kind: 'platform' }
  | { kind: 'reseller' }
  | { kind: 'slug'; slug: string }
  | { kind: 'domain'; hostname: string };

/** Pure mapping from a host (+ optional dev header) to what must be looked up. */
export function classifyHost(host: string, devTenantSlug: string | undefined): HostLookup {
  // The Super Admin panel host is always the platform – the dev tenant header never applies there.
  if (host === `admin.${root}`) return { kind: 'platform' };
  // Reseller portal. "partners" is a reserved subdomain, so no company can claim it.
  if (host === `partners.${root}`) return { kind: 'reseller' };
  if (platformHosts.has(host)) {
    return devTenantSlug ? { kind: 'slug', slug: devTenantSlug.trim().toLowerCase() } : { kind: 'platform' };
  }
  if (host.endsWith(`.${root}`)) {
    const label = host.slice(0, -(root.length + 1));
    if (!label.includes('.')) return { kind: 'slug', slug: label };
  }
  return { kind: 'domain', hostname: host };
}

const tenantNotFound = () =>
  new AppError(404, 'TENANT_NOT_FOUND', 'No company is registered for this address.');

/** Reseller owning this VERIFIED custom domain (closed resellers do not resolve). */
export function resellerForHost(hostname: string): Promise<string | null> {
  return cached(`tenant:reseller-host:${hostname}`, () =>
    db.system((tx) =>
      tx.resellerDomain
        .findFirst({
          where: { hostname, status: 'VERIFIED', reseller: { status: { in: ['PENDING', 'ACTIVE', 'SUSPENDED'] } } },
          select: { resellerId: true },
        })
        .then((d) => d?.resellerId ?? null),
    ),
  );
}

/** Is this a VERIFIED custom domain of a company or a reseller? (CORS for custom-domain sites) */
export async function isVerifiedCustomHost(hostname: string): Promise<boolean> {
  const company = await cached(`cors:company-host:${hostname}`, () =>
    db.system((tx) => tx.domain.findFirst({ where: { hostname, verifiedAt: { not: null } }, select: { id: true } })),
  );
  return Boolean(company) || Boolean(await resellerForHost(hostname));
}

export const resolveTenant: RequestHandler = async (req, _res, next) => {
  const host = normalizeHost(req.hostname);
  const devSlug = env.ALLOW_TENANT_HEADER ? req.get('x-tenant-slug') || undefined : undefined;
  const lookup = classifyHost(host, devSlug);

  if (lookup.kind === 'platform') {
    req.tenant = { kind: 'PLATFORM' };
    return next();
  }
  if (lookup.kind === 'reseller') {
    req.tenant = { kind: 'RESELLER', resellerId: null };
    return next();
  }
  if (lookup.kind === 'slug' && !SLUG.test(lookup.slug)) throw tenantNotFound();

  const key = lookup.kind === 'slug' ? `tenant:slug:${lookup.slug}` : `tenant:host:${lookup.hostname}`;
  const company = await cached(key, () =>
    db.system((tx) =>
      lookup.kind === 'slug'
        ? tx.company.findUnique({ where: { slug: lookup.slug } })
        : tx.domain
            .findFirst({ where: { hostname: lookup.hostname, verifiedAt: { not: null } }, include: { company: true } })
            .then((d) => d?.company ?? null),
    ),
  );

  if (!company && lookup.kind === 'domain') {
    // A verified reseller domain serves that reseller's portal (host name only – never a header).
    const resellerId = await resellerForHost(lookup.hostname);
    if (resellerId) {
      req.tenant = { kind: 'RESELLER', resellerId };
      return next();
    }
  }
  if (!company) throw tenantNotFound();
  if (company.status !== 'ACTIVE') {
    throw new AppError(
      403,
      'TENANT_INACTIVE',
      company.status === 'SUSPENDED'
        ? 'This company account is suspended. Please contact support.'
        : 'This company account is not active.',
    );
  }

  req.tenant = {
    kind: 'COMPANY',
    company: { id: company.id, name: company.name, slug: company.slug, status: company.status },
  };
  next();
};
