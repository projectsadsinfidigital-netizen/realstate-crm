import { describe, expect, it } from 'vitest';
import { api, hostFor, ROOT, seeded, superAdminToken, tokenAs } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

const platform = (path: string, token: string) =>
  api().get(`/api/v1${path}`).set('Host', ROOT).set('Authorization', `Bearer ${token}`);

describe('Super Admin company access (platform host)', () => {
  it('lists all companies and audits the cross-tenant read', async () => {
    // Large page: other test files register companies too (newest first).
    const res = await platform('/companies?pageSize=100', await superAdminToken());
    expect(res.status).toBe(200);
    const slugs = res.body.data.map((c: { slug: string }) => c.slug);
    expect(slugs).toEqual(expect.arrayContaining(['sunrise', 'greenfield']));
    expect(res.body.data.find((c: { slug: string }) => c.slug === 'sunrise').subscription).toMatchObject({
      planCode: 'COMMERCIAL',
    });

    const audit = await db.system((tx) =>
      tx.auditLog.findFirst({ where: { action: 'PLATFORM_COMPANIES_LISTED', requestId: res.headers['x-request-id'] } }),
    );
    expect(audit).toMatchObject({ isCrossTenant: true, actorEmail: 'superadmin@example.com' });
  });

  it('viewing one company is audited against that company and visible in its own audit log', async () => {
    const { greenfield } = await seeded();
    const res = await platform(`/companies/${greenfield.id}`, await superAdminToken());
    expect(res.status).toBe(200);
    expect(res.body.slug).toBe('greenfield');

    const companyLog = await api()
      .get('/api/v1/audit-logs?pageSize=100')
      .set('Host', hostFor('greenfield'))
      .set('Authorization', `Bearer ${await tokenAs('greenfield', 'COMPANY_ADMIN')}`);
    const entry = companyLog.body.data.find(
      (e: { action: string; entityId: string }) => e.action === 'PLATFORM_COMPANY_VIEWED' && e.entityId === greenfield.id,
    );
    expect(entry).toMatchObject({ isCrossTenant: true });
  });

  it('a failed cross-tenant read is not audited as a success (transaction rolls back)', async () => {
    const missing = '99999999-9999-4999-8999-999999999999';
    const res = await platform(`/companies/${missing}`, await superAdminToken());
    expect(res.status).toBe(404);
    const audit = await db.system((tx) => tx.auditLog.count({ where: { entityId: missing } }));
    expect(audit).toBe(0);
  });

  it('company users cannot use platform endpoints', async () => {
    const res = await platform('/companies', await tokenAs('sunrise', 'COMPANY_ADMIN'));
    expect(res.status).toBe(403);
  });

  it('platform audit log is available to the Super Admin', async () => {
    const res = await platform('/audit-logs', await superAdminToken());
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it('company endpoints are not reachable on the platform host', async () => {
    const res = await platform('/users', await superAdminToken());
    expect(res.status).toBe(404);
  });
});
