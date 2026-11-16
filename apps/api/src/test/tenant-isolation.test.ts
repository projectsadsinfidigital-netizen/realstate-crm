/** API-level tenant isolation: Company A (sunrise) vs Company B (greenfield). */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, hostFor, seeded, tokenAs } from './helpers.js';
import { db } from '../shared/db.js';

let s: Awaited<ReturnType<typeof seeded>>;
let tokenA: string;
let companyBUserIds: Set<string>;

beforeAll(async () => {
  s = await seeded();
  tokenA = await tokenAs('sunrise', 'COMPANY_ADMIN');
  companyBUserIds = new Set(
    (await db.system((tx) => tx.user.findMany({ where: { companyId: s.greenfield.id }, select: { id: true } }))).map((u) => u.id),
  );
});

const asA = (method: 'get' | 'post', path: string) =>
  api()[method](`/api/v1${path}`).set('Host', hostFor('sunrise')).set('Authorization', `Bearer ${tokenA}`);

describe('Company A cannot reach Company B data through the API', () => {
  it('user list contains only Company A users', async () => {
    const res = await asA('get', '/users?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.data.some((u: { id: string }) => companyBUserIds.has(u.id))).toBe(false);
    expect(res.body.data.some((u: { email: string }) => u.email.startsWith('sunrise.'))).toBe(true);
  });

  it('fetching a Company B user by id returns 404 (existence not revealed)', async () => {
    const bUser = s.users.find((u) => u.companyId === s.greenfield.id)!;
    const res = await asA('get', `/users/${bUser.id}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('a companyId query parameter is ignored', async () => {
    const res = await asA('get', `/users?companyId=${s.greenfield.id}&pageSize=100`);
    expect(res.status).toBe(200);
    expect(res.body.data.some((u: { id: string }) => companyBUserIds.has(u.id))).toBe(false);
  });

  it('role list contains only Company A roles', async () => {
    const res = await asA('get', '/roles');
    const bRoleIds = await db.system((tx) => tx.role.findMany({ where: { companyId: s.greenfield.id }, select: { id: true } }));
    const ids = new Set(res.body.data.map((r: { id: string }) => r.id));
    expect(res.status).toBe(200);
    expect(bRoleIds.some((r) => ids.has(r.id))).toBe(false);
  });

  it('a companyId in the request body is ignored – the role is created in Company A', async () => {
    // Roles are managed by the owner.
    const res = await api()
      .post('/api/v1/roles')
      .set('Host', hostFor('sunrise'))
      .set('Authorization', `Bearer ${await tokenAs('sunrise', 'OWNER')}`)
      .send({
      companyId: s.greenfield.id,
      key: 'ISOLATION_PROBE',
      name: 'Isolation probe',
      permissions: ['projects:read'],
    });
    expect(res.status).toBe(201);
    const role = await db.system((tx) => tx.role.findUniqueOrThrow({ where: { id: res.body.id } }));
    expect(role.companyId).toBe(s.sunrise.id);
  });

  it('audit log shows only Company A entries', async () => {
    await db.system((tx) =>
      tx.auditLog.create({ data: { companyId: s.greenfield.id, action: 'B_SECRET_EVENT', entityType: 'Test' } }),
    );
    const res = await asA('get', '/audit-logs?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.data.some((e: { action: string }) => e.action === 'B_SECRET_EVENT')).toBe(false);
  });

  it('Company B admin sees Company B data only', async () => {
    const tokenB = await tokenAs('greenfield', 'COMPANY_ADMIN');
    const res = await api()
      .get('/api/v1/users?pageSize=100')
      .set('Host', hostFor('greenfield'))
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    expect(res.body.data.every((u: { email: string }) => u.email.startsWith('greenfield.'))).toBe(true);
  });

  it('platform-only endpoints are not reachable on a company host', async () => {
    const res = await asA('get', '/companies');
    expect(res.status).toBe(404);
  });
});
