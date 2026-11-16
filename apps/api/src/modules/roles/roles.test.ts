import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, hostFor, seeded, tokenAs, tokenFor } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

const host = hostFor('sunrise');
const call = (method: 'get' | 'post', path: string, token: string) =>
  api()[method](`/api/v1${path}`).set('Host', host).set('Authorization', `Bearer ${token}`);

describe('RBAC on built-in roles (server-side enforcement)', () => {
  const cases: [role: string, method: 'get' | 'post', path: string, status: number][] = [
    ['COMPANY_ADMIN', 'get', '/users', 200],
    ['COMPANY_ADMIN', 'get', '/roles', 200],
    ['COMPANY_ADMIN', 'get', '/audit-logs', 200],
    ['MANAGER', 'get', '/users', 200],
    ['MANAGER', 'get', '/roles', 403],
    ['MANAGER', 'get', '/audit-logs', 403],
    ['BROKER', 'get', '/users', 403],
    ['ASSISTANT', 'get', '/users', 403],
    ['ACCOUNTANT', 'get', '/users', 403],
    ['CUSTOMER', 'get', '/users', 403],
    ['CUSTOMER', 'get', '/roles', 403],
    ['CUSTOMER', 'get', '/permissions', 403],
  ];
  for (const [role, method, path, status] of cases) {
    it(`${role} ${method.toUpperCase()} ${path} → ${status}`, async () => {
      const res = await call(method, path, await tokenAs('sunrise', role));
      expect(res.status).toBe(status);
    });
  }

  it('MANAGER cannot create roles', async () => {
    const res = await call('post', '/roles', await tokenAs('sunrise', 'MANAGER')).send({
      key: 'MGR_ROLE',
      name: 'Test role',
      permissions: ['projects:read'],
    });
    expect(res.status).toBe(403);
  });
});

describe('POST /roles – custom roles (owner only)', () => {
  let admin: string;
  beforeAll(async () => {
    admin = await tokenAs('sunrise', 'OWNER');
  });

  it('a Company Admin cannot create roles', async () => {
    const res = await call('post', '/roles', await tokenAs('sunrise', 'COMPANY_ADMIN')).send({
      key: 'ADMIN_MADE',
      name: 'Admin made',
      permissions: ['projects:read'],
    });
    expect(res.status).toBe(403);
  });

  it('creates a role and writes an audit record', async () => {
    const res = await call('post', '/roles', admin).send({
      key: 'site_supervisor',
      name: 'Site Supervisor',
      permissions: ['projects:read', 'inventory:read', 'inventory:read'],
    });
    expect(res.status).toBe(201);
    expect(res.body.key).toBe('SITE_SUPERVISOR');

    const list = await call('get', '/roles', admin);
    const created = list.body.data.find((r: { key: string }) => r.key === 'SITE_SUPERVISOR');
    expect(created).toMatchObject({ isSystem: false, permissions: ['inventory:read', 'projects:read'], userCount: 0 });

    const audit = await db.system((tx) => tx.auditLog.findFirst({ where: { action: 'ROLE_CREATED', entityId: res.body.id } }));
    expect(audit).not.toBeNull();
  });

  it('rejects duplicate keys with 409', async () => {
    const body = { key: 'DUP_ROLE', name: 'Dup', permissions: ['projects:read'] };
    expect((await call('post', '/roles', admin).send(body)).status).toBe(201);
    expect((await call('post', '/roles', admin).send(body)).status).toBe(409);
  });

  it('rejects built-in role keys', async () => {
    const res = await call('post', '/roles', admin).send({ key: 'MANAGER', name: 'Test role', permissions: ['projects:read'] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RESERVED_ROLE_KEY');
  });

  it('rejects platform and unknown permissions', async () => {
    for (const perm of ['platform:companies:manage', 'leads:read']) {
      const res = await call('post', '/roles', admin).send({ key: 'BAD_PERM', name: 'Test role', permissions: [perm] });
      expect(res.status).toBe(400);
    }
  });

  it('validates input', async () => {
    const res = await call('post', '/roles', admin).send({ key: '1x', name: '', permissions: [] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('roles:manage cannot be given to another role', async () => {
    const res = await call('post', '/roles', admin).send({ key: 'CO_OWNER', name: 'Co-owner', permissions: ['roles:manage', 'roles:read'] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OWNER_ONLY_PERMISSION');
  });

  it('a role row holding roles:manage gives a non-owner nothing (owner-only is enforced at sign-in)', async () => {
    // Simulates a tampered / legacy role written straight into the database.
    const s = await seeded();
    const authUserId = '33333333-3333-4333-8333-333333333333';
    await db.system(async (tx) => {
      const perms = await tx.permission.findMany({ where: { key: { in: ['roles:read', 'roles:manage'] } } });
      const role = await tx.role.create({
        data: {
          companyId: s.sunrise.id,
          key: 'ROLE_MANAGER_ONLY',
          name: 'Role manager',
          scope: 'COMPANY',
          permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
        },
      });
      const user = await tx.user.create({
        data: { companyId: s.sunrise.id, authUserId, email: 'sunrise.rolemgr@example.com', fullName: 'Role Mgr' },
      });
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
    });

    const token = await tokenFor(authUserId);
    expect((await call('get', '/roles', token)).status).toBe(200);
    const res = await call('post', '/roles', token).send({ key: 'READER', name: 'Test role', permissions: ['roles:read'] });
    expect(res.status).toBe(403);
    expect((await call('get', '/auth/me', token)).body.permissions).not.toContain('roles:manage');
  });
});

describe('Subscription access (read-only when lapsed)', () => {
  let subId: string;
  afterAll(() => db.system((tx) => tx.subscription.update({ where: { id: subId }, data: { status: 'ACTIVE' } })));

  it('blocks writes with 402 but keeps reads when the subscription is EXPIRED', async () => {
    const s = await seeded();
    const sub = await db.system((tx) => tx.subscription.findFirstOrThrow({ where: { companyId: s.sunrise.id } }));
    subId = sub.id;
    await db.system((tx) => tx.subscription.update({ where: { id: sub.id }, data: { status: 'EXPIRED' } }));

    const admin = await tokenAs('sunrise', 'COMPANY_ADMIN');
    expect((await call('get', '/roles', admin)).status).toBe(200);
    const write = await call('post', '/roles', admin).send({ key: 'AFTER_EXPIRY', name: 'Test role', permissions: ['projects:read'] });
    expect(write.status).toBe(402);
    expect(write.body.error.code).toBe('SUBSCRIPTION_INACTIVE');

    const me = await call('get', '/auth/me', admin);
    expect(me.body.subscription).toMatchObject({ status: 'EXPIRED', access: 'READ_ONLY' });
  });

  it('a company on a running trial has full access', async () => {
    const res = await api()
      .get('/api/v1/auth/me')
      .set('Host', hostFor('greenfield'))
      .set('Authorization', `Bearer ${await tokenAs('greenfield', 'COMPANY_ADMIN')}`);
    expect(res.body.subscription).toMatchObject({ status: 'TRIAL', access: 'FULL' });
  });
});
