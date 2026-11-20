/**
 * Reseller module – Phase 7: live security audit.
 *
 * The real app listens on a TCP port and is called over HTTP (real request parsing, headers,
 * CORS, size limits). Every reseller-module endpoint is called as every kind of user; the audit
 * fails on any 5xx, on any access that should be refused, and on missing security headers.
 */
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { authAdmin } from '../../shared/auth-admin.js';
import { db } from '../../shared/db.js';
import { app, ROOT, superAdminToken, tokenAs, tokenFor } from '../../test/helpers.js';
import { runResellerBilling } from './billing.service.js';

const tag = Date.now().toString(36);
const PARTNERS = `partners.${ROOT}`;
let server: Server;
let base = '';

interface Res {
  status: number;
  body: unknown;
  headers: Headers;
}
/**
 * Raw HTTP request over TCP (node:http – unlike fetch it sends the Host header we set, which is
 * how the API picks the tenant). FormData bodies are encoded as real multipart.
 */
async function call(
  method: string,
  host: string,
  path: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: string | FormData; urlPath?: string } = {},
): Promise<Res> {
  const headers: Record<string, string> = { Host: host, ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: Buffer | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = Buffer.from(JSON.stringify(opts.body));
  } else if (opts.raw instanceof FormData) {
    const encoded = new Response(opts.raw);
    headers['Content-Type'] = encoded.headers.get('content-type')!;
    payload = Buffer.from(await encoded.arrayBuffer());
  } else if (typeof opts.raw === 'string') {
    payload = Buffer.from(opts.raw);
  }
  if (payload) headers['Content-Length'] = String(payload.length);
  const url = new URL(`${base}${opts.urlPath ?? `/api/v1${path}`}`);
  return new Promise<Res>((resolve, reject) => {
    const req = http.request({ host: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed: unknown = text;
        try {
          parsed = JSON.parse(text);
        } catch {
          /* not JSON */
        }
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(', ') : v);
        resolve({ status: res.statusCode ?? 0, body: parsed, headers: h });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ------------------------------------------------------------------ fixtures
const T: Record<string, string> = {};
const ids = { a: '', b: '', aCompany: '', bCompany: '', aCompanySlug: `au-a-${tag}`, bCompanySlug: `au-b-${tag}`, aInvoice: '', aDomain: '', aDoc: '', aAgencyDoc: '', aStaff: '', aNotification: '' };
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

async function mkPartner(key: 'a' | 'b') {
  const email = `audit.${key}.${tag}@example.com`;
  const sa = T.superAdmin!;
  const r = await call('POST', ROOT, '/platform/resellers', {
    token: sa,
    body: { businessName: `Audit ${key} ${tag}`, contactName: 'Audit Admin', email, password: 'Password#123', planCode: 'PARTNER_20', startWithTrial: false },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  ids[key] = (r.body as { id: string }).id;
  T[`${key}Admin`] = await tokenFor((await authAdmin().findUserIdByEmail(email))!);
  const slug = key === 'a' ? ids.aCompanySlug : ids.bCompanySlug;
  const c = await call('POST', PARTNERS, '/companies', {
    token: T[`${key}Admin`],
    body: { companyName: `Audit Builder ${key}`, slug, ownerName: 'Audit Owner', ownerEmail: `audit.owner.${key}.${tag}@example.com`, ownerPassword: 'Password#123' },
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  ids[key === 'a' ? 'aCompany' : 'bCompany'] = (c.body as { id: string }).id;
  T[`${key}Owner`] = await tokenFor((await authAdmin().findUserIdByEmail(`audit.owner.${key}.${tag}@example.com`))!);
}

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  T.superAdmin = await superAdminToken();
  T.directOwner = await tokenAs('sunrise', 'OWNER');
  T.directBroker = await tokenAs('sunrise', 'BROKER');
  for (const key of ['FINANCE', 'SUPPORT'] as const) {
    const authUserId = randomUUID();
    await db.system(async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { companyId: null, key } });
      const u = await tx.user.create({ data: { email: `audit.${key.toLowerCase()}.${tag}@example.com`, fullName: key, authUserId } });
      await tx.userRole.create({ data: { userId: u.id, roleId: role.id } });
    });
    T[key.toLowerCase()] = await tokenFor(authUserId);
  }
  await mkPartner('a');
  await mkPartner('b');

  const staffEmail = `audit.staff.${tag}@example.com`;
  const staff = await call('POST', PARTNERS, '/team', { token: T.aAdmin, body: { fullName: 'Audit Staff', email: staffEmail, password: 'Password#123', role: 'SUB_RESELLER_ADMIN' } });
  ids.aStaff = (staff.body as { id: string }).id;
  T.aStaff = await tokenFor((await authAdmin().findUserIdByEmail(staffEmail))!);

  await runResellerBilling(new Date(), ids.a);
  ids.aInvoice = (await db.system((tx) => tx.resellerInvoice.findFirstOrThrow({ where: { resellerId: ids.a } }))).id;
  ids.aNotification = (await db.system((tx) => tx.resellerNotification.findFirstOrThrow({ where: { resellerId: ids.a } }))).id;
  ids.aDomain = ((await call('POST', PARTNERS, '/domains', { token: T.aAdmin, body: { hostname: `crm.audit-${tag}.in` } })).body as { id: string }).id;

  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    f.set('file', new Blob([PDF], { type: 'application/pdf' }), 'doc.pdf');
    return f;
  };
  const doc = await call('POST', PARTNERS, '/documents', { token: T.aAdmin, raw: form({ docType: 'PAN_CARD', title: 'PAN card' }) });
  ids.aDoc = (doc.body as { id: string }).id;
  const ad = await call('POST', PARTNERS, `/companies/${ids.aCompany}/documents`, { token: T.aAdmin, raw: form({ docType: 'AGREEMENT', title: 'Agreement' }) });
  ids.aAgencyDoc = (ad.body as { id: string }).id;
  expect(ids.aDoc && ids.aAgencyDoc && ids.aDomain).toBeTruthy();
}, 120_000);

afterAll(() => new Promise<void>((r) => server.close(() => r())));

// ------------------------------------------------------------------ endpoint inventory
type Host = 'portal' | 'platform' | 'companyA';
interface Ep {
  m: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  host: Host;
  path: () => string;
  /** Roles that must be allowed (2xx / 4xx validation); everyone else must be refused (401/403/404). */
  allow: string[];
  body?: () => unknown;
}
const portalRead = ['aAdmin'];
const EPS: Ep[] = [
  // partner portal – A's own resources
  { m: 'GET', host: 'portal', path: () => '/me', allow: ['aAdmin', 'aStaff', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => '/dashboard', allow: ['aAdmin', 'aStaff', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => '/companies', allow: ['aAdmin', 'aStaff', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => `/companies/${ids.aCompany}`, allow: portalRead },
  { m: 'POST', host: 'portal', path: () => `/companies/${ids.aCompany}/status`, allow: portalRead, body: () => ({ status: 'ACTIVE' }) },
  { m: 'GET', host: 'portal', path: () => `/companies/${ids.aCompany}/documents`, allow: portalRead },
  { m: 'GET', host: 'portal', path: () => `/companies/${ids.aCompany}/documents/${ids.aAgencyDoc}/download`, allow: portalRead },
  { m: 'GET', host: 'portal', path: () => '/team', allow: ['aAdmin', 'aStaff', 'bAdmin'] },
  { m: 'PATCH', host: 'portal', path: () => `/team/${ids.aStaff}`, allow: portalRead, body: () => ({ fullName: 'Audit Staff' }) },
  { m: 'PUT', host: 'portal', path: () => `/team/${ids.aStaff}/companies`, allow: portalRead, body: () => ({ companyIds: [] }) },
  { m: 'GET', host: 'portal', path: () => '/activity', allow: ['aAdmin', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => '/invoices', allow: ['aAdmin', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => `/invoices/${ids.aInvoice}`, allow: portalRead },
  { m: 'GET', host: 'portal', path: () => `/invoices/${ids.aInvoice}/pdf`, allow: portalRead },
  { m: 'POST', host: 'portal', path: () => `/notifications/${ids.aNotification}/read`, allow: ['aAdmin', 'aStaff', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => '/domains', allow: ['aAdmin', 'bAdmin'] },
  { m: 'POST', host: 'portal', path: () => `/domains/${ids.aDomain}/primary`, allow: portalRead },
  { m: 'POST', host: 'portal', path: () => `/domains/${ids.aDomain}/verify`, allow: portalRead },
  { m: 'GET', host: 'portal', path: () => '/documents', allow: ['aAdmin', 'bAdmin'] },
  { m: 'GET', host: 'portal', path: () => `/documents/${ids.aDoc}/download`, allow: portalRead },
  { m: 'PUT', host: 'portal', path: () => '/branding', allow: ['aAdmin', 'bAdmin'], body: () => ({ footerText: 'Audit footer' }) },
  // Super Admin
  { m: 'GET', host: 'platform', path: () => '/platform/resellers', allow: ['superAdmin', 'finance', 'support'] },
  { m: 'GET', host: 'platform', path: () => `/platform/resellers/${ids.a}`, allow: ['superAdmin', 'finance', 'support'] },
  { m: 'POST', host: 'platform', path: () => `/platform/resellers/${ids.b}/suspend`, allow: ['superAdmin'], body: () => ({}) },
  { m: 'POST', host: 'platform', path: () => `/platform/resellers/companies/${ids.bCompany}/detach`, allow: ['superAdmin'], body: () => ({}) },
  { m: 'GET', host: 'platform', path: () => `/platform/resellers/${ids.a}/documents`, allow: ['superAdmin', 'finance', 'support'] },
  { m: 'POST', host: 'platform', path: () => `/platform/resellers/documents/${ids.aDoc}/review`, allow: ['superAdmin'], body: () => ({ status: 'NOPE' }) },
  { m: 'DELETE', host: 'platform', path: () => `/platform/resellers/${ids.b}/domains/${randomUUID()}`, allow: ['superAdmin'] },
  { m: 'GET', host: 'platform', path: () => '/platform/reseller-billing/invoices', allow: ['superAdmin', 'finance', 'support'] },
  { m: 'GET', host: 'platform', path: () => `/platform/reseller-billing/invoices/${ids.aInvoice}/pdf`, allow: ['superAdmin', 'finance', 'support'] },
  { m: 'POST', host: 'platform', path: () => `/platform/reseller-billing/invoices/${ids.aInvoice}/payments`, allow: ['superAdmin', 'finance'], body: () => ({}) },
  { m: 'POST', host: 'platform', path: () => `/platform/reseller-billing/invoices/${ids.aInvoice}/void`, allow: ['superAdmin', 'finance'], body: () => ({}) },
  { m: 'PATCH', host: 'platform', path: () => `/platform/reseller-billing/resellers/${ids.a}/licence`, allow: ['superAdmin', 'finance'], body: () => ({}) },
  { m: 'POST', host: 'platform', path: () => '/platform/reseller-billing/plans', allow: ['superAdmin', 'finance'], body: () => ({}) },
  { m: 'PATCH', host: 'platform', path: () => '/platform/reseller-billing/settings', allow: ['superAdmin', 'finance'], body: () => ({}) },
  // company A's own files
  { m: 'GET', host: 'companyA', path: () => '/agency-documents', allow: ['aOwner', 'aAdmin'] },
  { m: 'GET', host: 'companyA', path: () => `/agency-documents/${ids.aAgencyDoc}/download`, allow: ['aOwner', 'aAdmin'] },
];
const ROLES = ['anon', 'superAdmin', 'finance', 'support', 'aAdmin', 'aStaff', 'bAdmin', 'aOwner', 'bOwner', 'directOwner', 'directBroker'];
const hostOf = (h: Host) => (h === 'portal' ? PARTNERS : h === 'platform' ? ROOT : `${ids.aCompanySlug}.${ROOT}`);

describe('Endpoint × role matrix', () => {
  it('every endpoint answers every role without a server error, and refuses everyone not allowed', async () => {
    const problems: string[] = [];
    for (const ep of EPS) {
      for (const role of ROLES) {
        const r = await call(ep.m, hostOf(ep.host), ep.path(), { token: role === 'anon' ? undefined : T[role], body: ep.body?.() });
        const label = `${ep.m} ${ep.host}${ep.path().replace(/[0-9a-f-]{36}/g, ':id')} as ${role} → ${r.status}`;
        if (r.status >= 500) problems.push(`5xx: ${label} ${JSON.stringify(r.body)}`);
        const allowed = ep.allow.includes(role);
        const refused = r.status === 401 || r.status === 403 || r.status === 404;
        if (!allowed && !refused) problems.push(`NOT REFUSED: ${label}`);
        if (allowed && (r.status === 401 || r.status === 403)) problems.push(`WRONGLY REFUSED: ${label}`);
        if (role === 'anon' && r.status !== 401 && r.status !== 404) problems.push(`ANON: ${label}`);
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  }, 120_000);

  it('random and malformed ids never cause server errors', async () => {
    const problems: string[] = [];
    for (const ep of EPS.filter((e) => /[0-9a-f-]{36}/.test(e.path()))) {
      for (const bad of [randomUUID(), 'not-a-uuid', "1' OR '1'='1", '%00', '../../etc/passwd']) {
        const path = ep.path().replace(/[0-9a-f-]{36}/, encodeURIComponent(bad));
        const role = ep.allow[0]!;
        const r = await call(ep.m, hostOf(ep.host), path, { token: T[role], body: ep.body?.() });
        if (r.status >= 500) problems.push(`${ep.m} ${path} as ${role} → ${r.status}`);
        if (r.status < 400 && !ep.path().includes('/primary') && !ep.path().includes('/verify')) problems.push(`ACCEPTED: ${ep.m} ${path} as ${role} → ${r.status}`);
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  }, 60_000);
});

// ------------------------------------------------------------------ tokens
async function signed(claims: Record<string, unknown>, opts: { secret?: string; alg?: string; exp?: string | number } = {}) {
  return new SignJWT({ role: 'authenticated', email: 'x@example.com', session_id: randomUUID(), is_anonymous: false, ...claims })
    .setProtectedHeader({ alg: opts.alg ?? 'HS256', typ: 'JWT' })
    .setSubject(String(claims.sub ?? (await authAdmin().findUserIdByEmail(`audit.a.${tag}@example.com`))))
    .setIssuer(String(claims.iss ?? `${process.env.SUPABASE_URL}/auth/v1`))
    .setAudience(String(claims.aud ?? 'authenticated'))
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(new TextEncoder().encode(opts.secret ?? process.env.SUPABASE_JWT_SECRET!));
}

describe('Forged and invalid tokens', () => {
  it('are refused on the portal, platform and company hosts', async () => {
    const aSub = (await authAdmin().findUserIdByEmail(`audit.a.${tag}@example.com`))!;
    const good = await signed({ sub: aSub });
    const [h, p] = good.split('.');
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString());
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${p}.`;
    const tamperedPayload = `${h}.${Buffer.from(JSON.stringify({ ...payload, sub: randomUUID() })).toString('base64url')}.${good.split('.')[2]}`;
    const bad = {
      wrongSecret: await signed({ sub: aSub }, { secret: 'another-secret-with-at-least-32-characters!!' }),
      expired: await signed({ sub: aSub }, { exp: Math.floor(Date.now() / 1000) - 60 }),
      wrongIssuer: await signed({ sub: aSub, iss: 'https://evil.example/auth/v1' }),
      wrongAudience: await signed({ sub: aSub, aud: 'service_role' }),
      anonymousRole: await signed({ sub: aSub, role: 'anon' }),
      algNone: none,
      tamperedPayload,
      garbage: 'abc.def.ghi',
      empty: '',
    };
    expect((await call('GET', PARTNERS, '/me', { token: good })).status).toBe(200);
    const problems: string[] = [];
    for (const [name, token] of Object.entries(bad)) {
      for (const [host, path] of [[PARTNERS, '/me'], [ROOT, '/platform/resellers'], [`${ids.aCompanySlug}.${ROOT}`, '/projects']] as const) {
        const r = await call('GET', host, path, { token: token || undefined, headers: token ? {} : { Authorization: 'Bearer' } });
        if (r.status !== 401 && r.status !== 403) problems.push(`${name} on ${host}${path} → ${r.status}`);
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('a Host / forwarded header cannot switch tenants or reach the portal from a company host', async () => {
    // A company owner on their own host, pretending to be the partners host via X-Forwarded-Host.
    const r = await call('GET', `${ids.aCompanySlug}.${ROOT}`, '/me', { token: T.aOwner, headers: { 'X-Forwarded-Host': PARTNERS } });
    expect(r.status).toBeGreaterThanOrEqual(400);
    // The dev X-Tenant-Slug header never applies on the partners or admin hosts.
    const s = await call('GET', PARTNERS, '/me', { token: T.directOwner, headers: { 'X-Tenant-Slug': 'sunrise' } });
    expect(s.status).toBe(403);
  });
});

// ------------------------------------------------------------------ injection / mass assignment
describe('Injection and mass assignment', () => {
  it('search and filter inputs are data, never SQL', async () => {
    for (const q of ["' OR 1=1--", '%', '_', '\\', "'; DROP TABLE resellers;--", 'ä½ å¥½', 'a'.repeat(500)]) {
      const r = await call('GET', ROOT, `/platform/resellers?search=${encodeURIComponent(q)}`, { token: T.superAdmin });
      expect(r.status, q).toBeLessThan(500);
      if (r.status === 200 && (q === '%' || q === "' OR 1=1--")) expect((r.body as { total: number }).total, q).toBe(0);
    }
    expect((await call('GET', ROOT, '/platform/resellers?status=ACTIVE%27--', { token: T.superAdmin })).status).toBe(400);
    expect(await db.system((tx) => tx.reseller.count())).toBeGreaterThan(0);
  });

  it('unknown or protected fields in request bodies are ignored or refused', async () => {
    const before = await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: ids.a } }));
    const r = await call('PATCH', PARTNERS, '/profile', {
      token: T.aAdmin,
      body: { phone: '+91 90000 33333', status: 'ACTIVE', slug: 'hijack', email: 'owner@evil.example', ownerResellerUserId: ids.aStaff, suspensionKind: null, id: ids.b },
    });
    expect(r.status).toBe(200);
    const after = await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: ids.a } }));
    expect([after.slug, after.email, after.ownerResellerUserId, after.status]).toEqual([before.slug, before.email, before.ownerResellerUserId, before.status]);

    const c = await call('POST', PARTNERS, '/companies', {
      token: T.aAdmin,
      body: { companyName: 'Mass Assign', slug: `ma-${tag}`, ownerName: 'X Y', ownerEmail: `ma.${tag}@example.com`, ownerPassword: 'Password#123', resellerId: ids.b, status: 'ARCHIVED' },
    });
    expect(c.status).toBe(201);
    const link = await db.system((tx) => tx.resellerAgency.findFirstOrThrow({ where: { companyId: (c.body as { id: string }).id } }));
    expect(link.resellerId).toBe(ids.a);
    expect((c.body as { status: string }).status).toBe('ACTIVE');

    const inv = await call('POST', PARTNERS, '/team', { token: T.aStaff, body: { fullName: 'Escalate', email: `esc.${tag}@example.com`, password: 'Password#123', role: 'RESELLER_ADMIN' } });
    expect(inv.status).toBe(403);
  });

  it('host names and slugs with markup or control characters are rejected', async () => {
    for (const hostname of ['<script>.in', 'a.in\r\nX-Injected: 1', 'evil.in/../x', 'xn--.in', '*.wild.in']) {
      expect((await call('POST', PARTNERS, '/domains', { token: T.aAdmin, body: { hostname } })).status, hostname).toBe(400);
    }
    expect((await call('POST', PARTNERS, '/companies', { token: T.aAdmin, body: { companyName: 'x', slug: '<b>', ownerName: 'x', ownerEmail: 'x', ownerPassword: 'x' } })).status).toBe(400);
  });
});

// ------------------------------------------------------------------ limits
describe('Oversized and malformed requests', () => {
  it('JSON bodies over 1 MB are refused with 413; malformed JSON with 400', async () => {
    const big = JSON.stringify({ footerText: 'x'.repeat(1_100_000) });
    const r = await call('PUT', PARTNERS, '/branding', { token: T.aAdmin, raw: big, headers: { 'Content-Type': 'application/json' } });
    expect(r.status).toBe(413);
    const m = await call('PUT', PARTNERS, '/branding', { token: T.aAdmin, raw: '{"footerText":', headers: { 'Content-Type': 'application/json' } });
    expect(m.status).toBe(400);
  });

  it('uploads over the bucket limit are refused with 413, extra files and fields with 400', async () => {
    const f = new FormData();
    f.set('docType', 'OTHER');
    f.set('title', 'Too big');
    f.set('file', new Blob([Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024)])], { type: 'application/pdf' }), 'big.pdf');
    expect((await call('POST', PARTNERS, '/documents', { token: T.aAdmin, raw: f })).status).toBe(413);

    const two = new FormData();
    two.set('docType', 'OTHER');
    two.set('title', 'Two files');
    two.append('file', new Blob([PDF], { type: 'application/pdf' }), 'a.pdf');
    two.append('file', new Blob([PDF], { type: 'application/pdf' }), 'b.pdf');
    expect((await call('POST', PARTNERS, '/documents', { token: T.aAdmin, raw: two })).status).toBe(400);

    const fields = new FormData();
    for (let i = 0; i < 20; i++) fields.set(`f${i}`, 'x');
    fields.set('file', new Blob([PDF], { type: 'application/pdf' }), 'a.pdf');
    expect((await call('POST', PARTNERS, '/documents', { token: T.aAdmin, raw: fields })).status).toBe(400);
  });
});

// ------------------------------------------------------------------ signed URLs
describe('Signed download links', () => {
  it('cannot be altered, extended or replayed after expiry', async () => {
    const link = (await call('GET', PARTNERS, `/documents/${ids.aDoc}/download`, { token: T.aAdmin })).body as { url: string };
    const token = link.url.split('/').pop()!;
    const [payload, sig] = token.split('.');
    const data = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    const variants = {
      longerExpiry: `${Buffer.from(JSON.stringify({ ...data, e: data.e + 86_400_000 })).toString('base64url')}.${sig}`,
      otherBucket: `${Buffer.from(JSON.stringify({ ...data, b: 'reseller-invoices' })).toString('base64url')}.${sig}`,
      otherType: `${Buffer.from(JSON.stringify({ ...data, m: 'text/html' })).toString('base64url')}.${sig}`,
      noSignature: `${payload}.`,
      truncatedSig: `${payload}.${sig!.slice(0, 10)}`,
    };
    for (const [name, t] of Object.entries(variants)) {
      expect((await call('GET', ROOT, `/bucket-files/${t}`)).status, name).toBe(404);
    }
    const ok = await call('GET', ROOT, `/bucket-files/${token}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

// ------------------------------------------------------------------ headers / CORS
describe('Security headers and CORS', () => {
  it('API responses carry the security headers and no framework banner', async () => {
    for (const [host, path] of [[PARTNERS, '/me'], [ROOT, '/partners/plans'], [`${ids.aCompanySlug}.${ROOT}`, '/site/branding']] as const) {
      const r = await call('GET', host, path, { token: T.aAdmin });
      const h = r.headers;
      expect(h.get('x-powered-by'), path).toBeNull();
      expect(h.get('x-content-type-options'), path).toBe('nosniff');
      expect(h.get('content-security-policy'), path).toContain("default-src 'self'");
      expect(h.get('content-security-policy'), path).toContain("frame-ancestors 'self'");
      expect(h.get('strict-transport-security'), path).toMatch(/max-age=\d+/);
      expect(h.get('referrer-policy'), path).toBe('no-referrer');
      expect(h.get('cross-origin-opener-policy'), path).toBe('same-origin');
      expect(h.get('x-request-id'), path).toBeTruthy();
    }
  });

  it('errors never leak internals', async () => {
    const r = await call('POST', PARTNERS, '/companies', { token: T.aAdmin, raw: '{', headers: { 'Content-Type': 'application/json' } });
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/prisma|at \w+ \(|node_modules|SELECT |stack/i);
  });

  it('CORS: platform subdomains yes, foreign or unverified origins no', async () => {
    const pre = (origin: string) =>
      call('OPTIONS', PARTNERS, '/me', { headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
    expect((await pre(`http://${PARTNERS}`)).headers.get('access-control-allow-origin')).toBe(`http://${PARTNERS}`);
    for (const evil of ['https://evil.example', `https://${ROOT}.evil.example`, `https://evil${ROOT}`, 'null']) {
      expect((await pre(evil)).headers.get('access-control-allow-origin'), evil).toBeNull();
    }
    expect((await pre(`http://${PARTNERS}`)).headers.get('access-control-allow-credentials')).toBeNull();
  });
});
