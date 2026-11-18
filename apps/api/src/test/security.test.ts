/**
 * Security checks that are not covered elsewhere: request limiting, forged tokens,
 * HTTP security headers, CORS, body limits, error leakage, injection-style input,
 * privilege escalation and mass assignment.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { api, client, demoUser, hostFor, tokenFor } from './helpers.js';
import { db } from '../shared/db.js';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const host = hostFor('sunrise');
const me = (token: string) => api().get('/api/v1/auth/me').set('Host', host).set('Authorization', `Bearer ${token}`);

describe('Request limiting', () => {
  it('blocks an address after the per-minute limit with 429 RATE_LIMITED', async () => {
    const limited = createApp({ rateLimit: true, rateLimitPerMinute: 5 });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await request(limited).get('/api/v1/health')).status);
    expect(statuses.slice(0, 5).every((s) => s !== 429)).toBe(true);
    const res = await request(limited).get('/api/v1/health');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['ratelimit-policy'] ?? res.headers['ratelimit']).toBeTruthy();
  });

  it('counts failed logins too: unauthenticated requests are limited the same way', async () => {
    const limited = createApp({ rateLimit: true, rateLimitPerMinute: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(limited).get('/api/v1/auth/me').set('Host', host).set('Authorization', 'Bearer bad')).status);
    expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
    expect(codes.slice(3)).toEqual([429, 429]);
  });
});

describe('Forged and tampered tokens', () => {
  const admin = demoUser('sunrise', 'COMPANY_ADMIN');
  const owner = demoUser('sunrise', 'OWNER');

  it('rejects an unsigned token (alg "none")', async () => {
    const real = await tokenFor(admin.authUserId);
    const payload = JSON.parse(Buffer.from(real.split('.')[1]!, 'base64url').toString());
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.`;
    expect((await me(forged)).status).toBe(401);
  });

  it('rejects a token whose user id was changed after signing', async () => {
    const [h, p, s] = (await tokenFor(admin.authUserId)).split('.');
    const payload = { ...JSON.parse(Buffer.from(p!, 'base64url').toString()), sub: owner.authUserId };
    expect((await me(`${h}.${b64(payload)}.${s}`)).status).toBe(401);
  });

  it('rejects a token with a switched algorithm header', async () => {
    const [, p, s] = (await tokenFor(admin.authUserId)).split('.');
    expect((await me(`${b64({ alg: 'HS512', typ: 'JWT' })}.${p}.${s}`)).status).toBe(401);
  });
});

describe('HTTP hardening', () => {
  it('sends security headers and hides the server technology', async () => {
    const res = await api().get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeTruthy();
    expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(res.headers['strict-transport-security']).toMatch(/max-age=/);
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('CORS: unknown websites get no permission, company subdomains do', async () => {
    const evil = await api().get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const lookalike = await api().get('/api/v1/health').set('Origin', 'http://rems.test.evil.example');
    expect(lookalike.headers['access-control-allow-origin']).toBeUndefined();
    const ok = await api().get('/api/v1/health').set('Origin', `http://${host}`);
    expect(ok.headers['access-control-allow-origin']).toBe(`http://${host}`);
    expect(ok.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('rejects oversized and malformed bodies cleanly', async () => {
    const a = await client('sunrise', 'COMPANY_ADMIN');
    const big = await a.post('/customers').set('Content-Type', 'application/json').send(`{"fullName":"${'x'.repeat(1_100_000)}"}`);
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    const bad = await a.post('/customers').set('Content-Type', 'application/json').send('{"fullName":');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });

  it('error responses never contain stack traces or SQL', async () => {
    const a = await client('sunrise', 'COMPANY_ADMIN');
    for (const res of [await a.get('/customers/not-a-uuid'), await a.get('/nope'), await a.post('/customers').send({})]) {
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/at \w+ \(|node_modules|SELECT |prisma|stack/i);
      expect(res.body.error.requestId).toBeTruthy();
    }
  });
});

describe('Injection-style input', () => {
  it('search text with SQL / wildcard characters is treated as plain text', async () => {
    const a = await client('sunrise', 'COMPANY_ADMIN');
    // No digits in these inputs: customer search also matches phone numbers by their digits.
    for (const s of ["' OR 'a'='a' --", '%', '_', "'; DROP TABLE customers; --", '\\']) {
      const res = await a.get(`/customers?search=${encodeURIComponent(s)}`);
      expect(res.status).toBe(200);
      expect({ s, total: res.body.total, rows: res.body.data.map((c: Record<string, unknown>) => [c.fullName, c.email, c.phone, c.customerCode]) }).toEqual({ s, total: 0, rows: [] });
    }
    expect(await db.system((tx) => tx.customer.count())).toBeGreaterThan(0);
  });
});

describe('Privilege escalation and mass assignment', () => {
  it('a broker or customer cannot use admin endpoints', async () => {
    for (const role of ['BROKER', 'CUSTOMER']) {
      const c = await client('sunrise', role);
      expect((await c.get('/users')).status).toBe(403);
      expect((await c.post('/roles').send({ name: 'Hacker', permissions: ['users:manage'] })).status).toBe(403);
      expect((await c.get('/audit-logs')).status).toBe(403);
      expect((await c.post('/company/closure-request').send({ reason: 'Take over' })).status).toBe(403);
    }
  });

  it('a company admin cannot change its own status, subdomain or owner through the profile', async () => {
    const a = await client('sunrise', 'COMPANY_ADMIN');
    const before = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    const res = await a.patch('/company').send({ name: before.name, slug: 'hijacked', status: 'ARCHIVED', ownerUserId: null, id: crypto.randomUUID() });
    expect([200, 400]).toContain(res.status);
    const after = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { id: before.id } }));
    expect(after).toMatchObject({ slug: 'sunrise', status: before.status, ownerUserId: before.ownerUserId });
  });

  it('a company user cannot reach Super Admin company actions', async () => {
    const o = await client('sunrise', 'OWNER');
    const id = (await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'greenfield' } }))).id;
    for (const res of [
      await o.post(`/companies/${id}/archive`).send({ reason: 'Competitor' }),
      await o.patch(`/companies/${id}/status`).send({ status: 'SUSPENDED', reason: 'Competitor' }),
      await o.patch(`/companies/${id}/limits`).send({ action: 'SET', key: 'projects', max: null, reason: 'Free' }),
    ]) {
      expect(res.status).toBeGreaterThanOrEqual(403);
      expect(res.status).toBeLessThan(500);
    }
    expect((await db.system((tx) => tx.company.findUniqueOrThrow({ where: { id } }))).status).toBe('ACTIVE');
  });
});
