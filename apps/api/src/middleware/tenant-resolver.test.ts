import { afterAll, describe, expect, it } from 'vitest';
import { classifyHost, normalizeHost } from './tenant-resolver.js';
import { api, hostFor, ROOT, seeded, tokenAs } from '../test/helpers.js';
import { db } from '../shared/db.js';

describe('classifyHost (pure)', () => {
  it('maps the root domain to the platform', () => {
    expect(classifyHost(ROOT, undefined)).toEqual({ kind: 'platform' });
    expect(classifyHost(`www.${ROOT}`, undefined)).toEqual({ kind: 'platform' });
    // Super Admin panel host: always the platform, never a company named "admin", dev header ignored.
    expect(classifyHost(`admin.${ROOT}`, undefined)).toEqual({ kind: 'platform' });
    expect(classifyHost(`admin.${ROOT}`, 'sunrise')).toEqual({ kind: 'platform' });
  });
  it('maps a single-label subdomain to a slug', () => {
    expect(classifyHost(`sunrise.${ROOT}`, undefined)).toEqual({ kind: 'slug', slug: 'sunrise' });
  });
  it('treats deeper subdomains and foreign hosts as custom domains', () => {
    expect(classifyHost(`a.b.${ROOT}`, undefined)).toEqual({ kind: 'domain', hostname: `a.b.${ROOT}` });
    expect(classifyHost('crm.acme.in', undefined)).toEqual({ kind: 'domain', hostname: 'crm.acme.in' });
  });
  it('only honours the dev tenant header on the platform host', () => {
    expect(classifyHost(ROOT, 'Sunrise')).toEqual({ kind: 'slug', slug: 'sunrise' });
    expect(classifyHost(`greenfield.${ROOT}`, 'sunrise')).toEqual({ kind: 'slug', slug: 'greenfield' });
  });
  it('normalises case and trailing dots', () => {
    expect(normalizeHost('SunRise.REMS.test.')).toBe('sunrise.rems.test');
  });
});

describe('tenant resolution (HTTP)', () => {
  it('rejects unknown subdomains with 404 TENANT_NOT_FOUND', async () => {
    const res = await api().get('/api/v1/auth/me').set('Host', hostFor('does-not-exist'));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('TENANT_NOT_FOUND');
  });

  it('rejects malformed slugs from the dev header', async () => {
    const res = await api().get('/api/v1/auth/me').set('Host', ROOT).set('X-Tenant-Slug', '../etc');
    expect(res.status).toBe(404);
  });

  it('resolves a company through the dev header on the platform host', async () => {
    const token = await tokenAs('sunrise', 'COMPANY_ADMIN');
    const res = await api()
      .get('/api/v1/auth/me')
      .set('Host', ROOT)
      .set('X-Tenant-Slug', 'sunrise')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.company.slug).toBe('sunrise');
  });

  describe('custom domains', () => {
    const hostname = 'crm.sunrise-custom.test';
    afterAll(() => db.system((tx) => tx.domain.deleteMany({ where: { hostname } })));

    it('resolves only verified custom domains', async () => {
      const { sunrise } = await seeded();
      await db.system((tx) =>
        tx.domain.create({ data: { companyId: sunrise.id, hostname, type: 'CUSTOM', verifiedAt: null } }),
      );
      const token = await tokenAs('sunrise', 'COMPANY_ADMIN');
      const unverified = await api().get('/api/v1/auth/me').set('Host', hostname).set('Authorization', `Bearer ${token}`);
      expect(unverified.status).toBe(404);

      await db.system((tx) => tx.domain.update({ where: { hostname }, data: { verifiedAt: new Date() } }));
      const verified = await api().get('/api/v1/auth/me').set('Host', hostname).set('Authorization', `Bearer ${token}`);
      expect(verified.status).toBe(200);
      expect(verified.body.company.slug).toBe('sunrise');
    });
  });

  describe('company status', () => {
    afterAll(() => db.system((tx) => tx.company.update({ where: { slug: 'greenfield' }, data: { status: 'ACTIVE' } })));

    it('blocks a suspended company with 403 TENANT_INACTIVE but keeps its data', async () => {
      await db.system((tx) => tx.company.update({ where: { slug: 'greenfield' }, data: { status: 'SUSPENDED' } }));
      const token = await tokenAs('greenfield', 'COMPANY_ADMIN');
      const res = await api().get('/api/v1/auth/me').set('Host', hostFor('greenfield')).set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('TENANT_INACTIVE');

      const users = await db.system((tx) => tx.user.count({ where: { company: { slug: 'greenfield' } } }));
      expect(users).toBeGreaterThan(0);
    });
  });
});
