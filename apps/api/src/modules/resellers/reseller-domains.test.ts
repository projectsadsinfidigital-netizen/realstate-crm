/**
 * Reseller module – Phase 4: branding (white label) and custom domains.
 * DNS and Vercel are replaced by in-memory fakes; everything else is the real API + database.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { authAdmin } from '../../shared/auth-admin.js';
import { db } from '../../shared/db.js';
import { FakeHostingDomains, FakeTxtResolver, setHostingDomains, setTxtResolver } from '../../shared/domain-providers.js';
import { api, client, hostFor, ROOT, superAdminToken, tokenFor } from '../../test/helpers.js';
import { expireDomainClaims } from './domains.service.js';

const dns = new FakeTxtResolver();
const hosting = new FakeHostingDomains();
setTxtResolver(dns);
setHostingDomains(hosting);

const tag = Date.now().toString(36);
const PARTNERS = `partners.${ROOT}`;
type Method = 'get' | 'post' | 'put' | 'delete';
async function portal(authUserId: string, host = PARTNERS) {
  const t = await tokenFor(authUserId);
  const make = (m: Method) => (path: string) => api()[m](`/api/v1${path}`).set('Host', host).set('Authorization', `Bearer ${t}`);
  return { get: make('get'), post: make('post'), put: make('put'), delete: make('delete') };
}

type C = Awaited<ReturnType<typeof client>>;
let sa: C;
const A = { id: '', auth: '', staffAuth: '', companySlug: `dm-a-${tag}` };
const B = { id: '', auth: '' };

async function mkReseller(name: string, email: string) {
  const res = await sa.post('/platform/resellers').send({ businessName: name, contactName: 'Domain Admin', email, password: 'Password#123', planCode: 'PARTNER_20', startWithTrial: false });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id as string, auth: (await authAdmin().findUserIdByEmail(email))! };
}

/** Pretend the cooldown has passed (verification fields are writable by the server only). */
const skipCooldown = (hostname: string) =>
  db.system((tx) => tx.resellerDomain.update({ where: { hostname }, data: { lastCheckedAt: new Date(Date.now() - 3_600_000) } }));

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
  Object.assign(A, await mkReseller(`Metro Brand ${tag}`, `domains.a.${tag}@example.com`));
  Object.assign(B, await mkReseller(`Rival Brand ${tag}`, `domains.b.${tag}@example.com`));
  const p = await portal(A.auth);
  expect(
    (await p.post('/companies').send({ companyName: 'Branded Builder', slug: A.companySlug, ownerName: 'Bb Owner', ownerEmail: `bb.${tag}@example.com`, ownerPassword: 'Password#123' })).status,
  ).toBe(201);
  expect(
    (await p.post('/team').send({ fullName: 'Dm Staff', email: `domains.staff.${tag}@example.com`, password: 'Password#123', role: 'SUB_RESELLER_ADMIN' })).status,
  ).toBe(201);
  A.staffAuth = (await authAdmin().findUserIdByEmail(`domains.staff.${tag}@example.com`))!;
});

// ------------------------------------------------------------------------------------------------
describe('Branding', () => {
  it('partner admins edit their branding; input is validated', async () => {
    const p = await portal(A.auth);
    expect((await p.put('/branding').send({ primaryColor: 'teal' })).status).toBe(400);
    expect((await p.put('/branding').send({ websiteUrl: 'javascript:alert(1)' })).status).toBe(400);
    const res = await p.put('/branding').send({
      displayName: 'Metro Homes CRM', primaryColor: '#0F766E', accentColor: '#f59e0b', supportEmail: 'HELP@METRO.IN',
      supportPhone: '+91 90000 11111', supportWhatsapp: '+91 90000 22222', websiteUrl: 'https://metro.in', reraNumber: 'A51800012345',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ name: 'Metro Homes CRM', primaryColor: '#0F766E', supportEmail: 'help@metro.in', reraNumber: 'A51800012345', showPoweredBy: true });
    expect((await p.get('/branding')).body.displayName).toBe('Metro Homes CRM');
  });

  it('staff can read but not change it (API and database)', async () => {
    const staff = await portal(A.staffAuth);
    expect((await staff.get('/branding')).status).toBe(200);
    expect((await staff.put('/branding').send({ displayName: 'Hijacked' })).status).toBe(403);
    const staffId = (await db.system((tx) => tx.resellerUser.findUniqueOrThrow({ where: { authUserId: A.staffAuth } }))).id;
    const n = await db.reseller(staffId, (tx) => tx.resellerBranding.updateMany({ data: { displayName: 'Hijacked' } }));
    expect(n.count).toBe(0);
  });

  it("the builder's pages show who provides them; direct companies show nothing", async () => {
    const b = await api().get('/api/v1/site/branding').set('Host', hostFor(A.companySlug));
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({
      kind: 'COMPANY',
      company: { slug: A.companySlug },
      partner: { name: 'Metro Homes CRM', primaryColor: '#0F766E', reraNumber: 'A51800012345', showPoweredBy: true, supportPhone: '+91 90000 11111' },
    });
    const direct = await api().get('/api/v1/site/branding').set('Host', hostFor('sunrise'));
    expect(direct.body).toMatchObject({ kind: 'COMPANY', partner: null });
    expect((await api().get('/api/v1/site/branding').set('Host', ROOT)).body).toMatchObject({ kind: 'PLATFORM', partner: null });
    expect((await api().get('/api/v1/site/branding').set('Host', PARTNERS)).body.partner).toBeNull();

    await (await portal(A.auth)).put('/branding').send({ showPoweredBy: false });
    expect((await api().get('/api/v1/site/branding').set('Host', hostFor(A.companySlug))).body.partner.showPoweredBy).toBe(false);
    await (await portal(A.auth)).put('/branding').send({ showPoweredBy: true });
  });
});

// ------------------------------------------------------------------------------------------------
describe('Custom domains', () => {
  const host = `crm.metro-${tag}.in`;

  it('rejects platform, IP, reserved-looking and malformed host names', async () => {
    const p = await portal(A.auth);
    for (const hostname of [`crm.${ROOT}`, ROOT, PARTNERS, '10.0.0.1', 'https://crm.x.in/login', 'crm.localhost', 'no-dot', 'a..b.in']) {
      const res = await p.post('/domains').send({ hostname });
      expect(res.status, hostname).toBe(400);
    }
    expect((await (await portal(A.staffAuth)).post('/domains').send({ hostname: `staff.${tag}.in` })).status).toBe(403);
    expect((await (await portal(A.staffAuth)).get('/domains')).status).toBe(403);
  });

  it('a claim gets a server token, TXT instructions and a 72-hour expiry', async () => {
    const res = await (await portal(A.auth)).post('/domains').send({ hostname: host.toUpperCase() + '.' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ hostname: host, status: 'PENDING', txtRecordName: `_rems-verify.${host}`, isPrimary: false, verifiedAt: null });
    expect(res.body.txtRecordValue).toMatch(/^[0-9a-f]{64}$/);
    const hours = (new Date(res.body.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71.9);
    expect(hours).toBeLessThan(72.1);
  });

  it('the same host cannot be claimed by another tenant', async () => {
    const dup = await (await portal(B.auth)).post('/domains').send({ hostname: host });
    expect(dup.status).toBe(409);
    const sunrise = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    await expect(db.system((tx) => tx.domain.create({ data: { companyId: sunrise.id, hostname: host, type: 'CUSTOM' } }))).rejects.toThrow(/HOSTNAME_TAKEN/);
  });

  it('verification: server-side TXT lookup, cooldown between checks, then verified + attached', async () => {
    const p = await portal(A.auth);
    const d = (await p.get('/domains')).body.data.find((x: { hostname: string }) => x.hostname === host);

    const missing = await p.post(`/domains/${d.id}/verify`).send({});
    expect(missing.status).toBe(200);
    expect(missing.body).toMatchObject({ status: 'PENDING', checkCount: 1, lastError: expect.stringContaining('not found') });
    expect(missing.body.nextCheckAt).toBeTruthy();

    const tooSoon = await p.post(`/domains/${d.id}/verify`).send({});
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('DOMAIN_CHECK_COOLDOWN');

    await skipCooldown(host);
    dns.records.set(`_rems-verify.${host}`, ['not-the-token']);
    const wrong = await p.post(`/domains/${d.id}/verify`).send({});
    expect(wrong.body).toMatchObject({ status: 'PENDING', checkCount: 2, lastError: expect.stringContaining('does not match') });

    await skipCooldown(host);
    dns.records.set(`_rems-verify.${host}`, ['some-other-record', d.txtRecordValue]);
    const ok = await p.post(`/domains/${d.id}/verify`).send({});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'VERIFIED', isPrimary: true, expiresAt: null, lastError: null, sslStatus: 'ATTACHED' });
    expect(hosting.attached.has(host)).toBe(true);
    // Verified domains are not checked again.
    expect((await p.post(`/domains/${d.id}/verify`).send({})).body.status).toBe('VERIFIED');
  });

  it('another reseller cannot verify (or see) the domain', async () => {
    const d = await db.system((tx) => tx.resellerDomain.findUniqueOrThrow({ where: { hostname: host } }));
    expect((await (await portal(B.auth)).post(`/domains/${d.id}/verify`).send({})).status).toBe(404);
    expect((await (await portal(B.auth)).get('/domains')).body.data.some((x: { id: string }) => x.id === d.id)).toBe(false);
  });

  it('the verified host opens that reseller’s portal only, branded', async () => {
    const mine = await (await portal(A.auth, host)).get('/me');
    expect(mine.status).toBe(200);
    expect(mine.body.resellerId).toBe(A.id);
    const other = await (await portal(B.auth, host)).get('/me');
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('NOT_A_PARTNER');
    const saThere = await api().get('/api/v1/me').set('Host', host).set('Authorization', `Bearer ${await superAdminToken()}`);
    expect(saThere.status).toBe(403);
    const branding = await api().get('/api/v1/site/branding').set('Host', host);
    expect(branding.body).toMatchObject({ kind: 'RESELLER', partner: { name: 'Metro Homes CRM' } });
    // Company endpoints are not served on a reseller domain.
    expect((await (await portal(A.auth, host)).get('/projects')).status).toBe(404);
  });

  it('CORS allows verified custom domains only', async () => {
    const yes = await api().options('/api/v1/site/branding').set('Host', host).set('Origin', `https://${host}`).set('Access-Control-Request-Method', 'GET');
    expect(yes.headers['access-control-allow-origin']).toBe(`https://${host}`);
    const no = await api().options('/api/v1/site/branding').set('Host', ROOT).set('Origin', `https://unverified-${tag}.in`).set('Access-Control-Request-Method', 'GET');
    expect(no.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('squatting protection: an unverified claim expires after 72 hours and can be taken', async () => {
    const squat = `brand-${tag}.in`;
    expect((await (await portal(B.auth)).post('/domains').send({ hostname: squat })).status).toBe(201);
    expect((await (await portal(A.auth)).post('/domains').send({ hostname: squat })).status).toBe(409);
    await db.system((tx) => tx.resellerDomain.update({ where: { hostname: squat }, data: { expiresAt: new Date(Date.now() - 60_000) } }));
    // The squatter can no longer verify it…
    const bDomain = await db.system((tx) => tx.resellerDomain.findUniqueOrThrow({ where: { hostname: squat } }));
    const late = await (await portal(B.auth)).post(`/domains/${bDomain.id}/verify`).send({});
    expect(late.status).toBe(410);
    expect(late.body.error.code).toBe('DOMAIN_CLAIM_EXPIRED');
    // …and the real owner can now claim it.
    const taken = await (await portal(A.auth)).post('/domains').send({ hostname: squat });
    expect(taken.status).toBe(201);
    expect(await db.system((tx) => tx.resellerDomain.count({ where: { id: bDomain.id } }))).toBe(0);
  });

  it('the expiry job marks old unverified claims as expired', async () => {
    const h = `old-${tag}.in`;
    await (await portal(B.auth)).post('/domains').send({ hostname: h });
    await db.system((tx) => tx.resellerDomain.update({ where: { hostname: h }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    expect(await expireDomainClaims()).toBeGreaterThanOrEqual(1);
    expect((await db.system((tx) => tx.resellerDomain.findUniqueOrThrow({ where: { hostname: h } }))).status).toBe('EXPIRED');
  });

  it('primary domain switch and removal (the host stops resolving)', async () => {
    const p = await portal(A.auth);
    const second = `portal.metro-${tag}.in`;
    const created = await p.post('/domains').send({ hostname: second });
    dns.records.set(`_rems-verify.${second}`, [created.body.txtRecordValue]);
    expect((await p.post(`/domains/${created.body.id}/verify`).send({})).body).toMatchObject({ status: 'VERIFIED', isPrimary: false });
    const prim = await p.post(`/domains/${created.body.id}/primary`).send({});
    expect(prim.body.isPrimary).toBe(true);
    const list = (await p.get('/domains')).body.data;
    expect(list.filter((x: { isPrimary: boolean }) => x.isPrimary).map((x: { hostname: string }) => x.hostname)).toEqual([second]);
    const pending = list.find((x: { status: string }) => x.status === 'PENDING');
    expect((await p.post(`/domains/${pending.id}/primary`).send({})).status).toBe(409);

    expect((await p.delete(`/domains/${created.body.id}`)).status).toBe(204);
    expect(hosting.attached.has(second)).toBe(false);
    const gone = await (await portal(A.auth, second)).get('/me');
    expect(gone.status).toBe(404);
    expect(gone.body.error.code).toBe('TENANT_NOT_FOUND');
  });

  it('Super Admin sees domains and branding and can remove a domain', async () => {
    const detail = await sa.get(`/platform/resellers/${A.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.branding).toMatchObject({ name: 'Metro Homes CRM' });
    const d = detail.body.domains.find((x: { hostname: string }) => x.hostname === host);
    expect(d).toMatchObject({ status: 'VERIFIED' });
    expect((await sa.delete(`/platform/resellers/${B.id}/domains/${d.id}`)).status).toBe(404); // wrong reseller
    expect((await sa.delete(`/platform/resellers/${A.id}/domains/${d.id}`)).status).toBe(204);
    expect((await (await portal(A.auth, host)).get('/me')).status).toBe(404);
  });
});
