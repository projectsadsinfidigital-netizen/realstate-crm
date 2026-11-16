/**
 * Phase B: the five roles.
 *  - tenant owner: one per company, full access, cannot be removed / disabled / demoted
 *    (API + database triggers), ownership changes only by transfer
 *  - owner controls admin permissions (roles:manage is owner-only)
 *  - brokers see only assigned projects (API filters + RLS)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OWNER_PERMISSION_KEYS } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { client, demoUser, seeded, superAdminToken, tokenFor } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { runWithScope } from '../../shared/request-scope.js';

type Client = Awaited<ReturnType<typeof client>>;

const userId = (s: Awaited<ReturnType<typeof seeded>>, slug: string, role: string) => s.userByEmail(demoUser(slug, role).email).id;

describe('Tenant owner', () => {
  let owner: Client;
  let admin: Client;
  let s: Awaited<ReturnType<typeof seeded>>;

  beforeAll(async () => {
    owner = await client('sunrise', 'OWNER');
    admin = await client('sunrise', 'COMPANY_ADMIN');
    s = await seeded();
  });

  it('the owner has every company permission and is marked as owner', async () => {
    const me = await owner.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ isOwner: true, memberKind: 'OWNER', roles: [{ key: 'OWNER', name: 'Owner' }] });
    expect([...me.body.permissions].sort()).toEqual([...OWNER_PERMISSION_KEYS].sort());
  });

  it('each demo role maps to one of the member kinds', async () => {
    const kinds: Record<string, string> = {};
    for (const role of ['COMPANY_ADMIN', 'MANAGER', 'ACCOUNTANT', 'BROKER', 'CUSTOMER']) {
      kinds[role] = (await (await client('sunrise', role)).get('/auth/me')).body.memberKind;
    }
    expect(kinds).toEqual({ COMPANY_ADMIN: 'ADMIN', MANAGER: 'ADMIN', ACCOUNTANT: 'ADMIN', BROKER: 'BROKER', CUSTOMER: 'CUSTOMER' });
  });

  it('the user list marks the owner', async () => {
    const list = await admin.get('/users?pageSize=100');
    const ownerRow = list.body.data.find((u: { isOwner: boolean }) => u.isOwner);
    expect(ownerRow).toMatchObject({ email: demoUser('sunrise', 'OWNER').email, memberKind: 'OWNER' });
    expect(list.body.data.filter((u: { isOwner: boolean }) => u.isOwner)).toHaveLength(1);
  });

  it('an admin cannot disable, re-role or rename the owner', async () => {
    const ownerId = userId(s, 'sunrise', 'OWNER');
    const managerRole = (await admin.get('/roles')).body.data.find((r: { key: string }) => r.key === 'MANAGER');
    for (const body of [{ status: 'DISABLED' }, { roleIds: [managerRole.id] }, { fullName: 'Taken Over' }]) {
      const res = await admin.patch(`/users/${ownerId}`).send(body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('OWNER_PROTECTED');
    }
  });

  it('the owner can edit their own name but not disable or demote themself', async () => {
    const ownerId = userId(s, 'sunrise', 'OWNER');
    expect((await owner.patch(`/users/${ownerId}`).send({ fullName: 'Sunrise Owner' })).status).toBe(200);
    const roleId = (await owner.get('/roles')).body.data.find((r: { key: string }) => r.key === 'COMPANY_ADMIN').id;
    const demote = await owner.patch(`/users/${ownerId}`).send({ roleIds: [roleId] });
    expect(demote.status).toBe(409);
    expect(demote.body.error.code).toBe('OWNER_PROTECTED');
  });

  it('nobody can be given the OWNER role through user management', async () => {
    const ownerRole = (await owner.get('/roles')).body.data.find((r: { key: string }) => r.key === 'OWNER');
    const res = await owner.patch(`/users/${userId(s, 'sunrise', 'MANAGER')}`).send({ roleIds: [ownerRole.id] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OWNER_ROLE_RESERVED');
  });

  it('broker and customer roles cannot be combined with other roles', async () => {
    const roles = (await owner.get('/roles')).body.data as { id: string; key: string }[];
    const id = (k: string) => roles.find((r) => r.key === k)!.id;
    const res = await owner.patch(`/users/${userId(s, 'sunrise', 'MANAGER')}`).send({ roleIds: [id('MANAGER'), id('BROKER')] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ROLE_COMBINATION');
  });

  it('a user with users:manage cannot change someone who has more permissions', async () => {
    const authUserId = '44444444-4444-4444-8444-444444444444';
    await db.system(async (tx) => {
      const perms = await tx.permission.findMany({ where: { key: { in: ['users:read', 'users:manage'] } } });
      const role = await tx.role.create({
        data: { companyId: s.sunrise.id, key: 'HR_DESK', name: 'HR desk', scope: 'COMPANY', permissions: { create: perms.map((p) => ({ permissionId: p.id })) } },
      });
      const user = await tx.user.create({ data: { companyId: s.sunrise.id, authUserId, email: 'sunrise.hr@example.com', fullName: 'HR Desk' } });
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
    });
    const hr = await client('sunrise', 'X', await tokenFor(authUserId));
    const res = await hr.patch(`/users/${userId(s, 'sunrise', 'COMPANY_ADMIN')}`).send({ status: 'DISABLED' });
    expect(res.status).toBe(403);
  });

  describe('database triggers (even with full database access)', () => {
    it('the owner cannot be disabled', async () => {
      await expect(
        db.system((tx) => tx.user.update({ where: { id: userId(s, 'sunrise', 'OWNER') }, data: { status: 'DISABLED' } })),
      ).rejects.toThrow(/OWNER_PROTECTED/);
    });

    it('the OWNER role cannot be removed from the owner or given to anyone else', async () => {
      const ownerRole = await db.system((tx) => tx.role.findFirstOrThrow({ where: { companyId: s.sunrise.id, key: 'OWNER' } }));
      await expect(
        db.system((tx) => tx.userRole.deleteMany({ where: { userId: userId(s, 'sunrise', 'OWNER'), roleId: ownerRole.id } })),
      ).rejects.toThrow(/OWNER_PROTECTED/);
      await expect(
        db.system((tx) => tx.userRole.create({ data: { userId: userId(s, 'sunrise', 'MANAGER'), roleId: ownerRole.id } })),
      ).rejects.toThrow(/OWNER_PROTECTED/);
    });

    it('a company cannot lose its owner or get a broker as owner', async () => {
      await expect(db.system((tx) => tx.company.update({ where: { id: s.sunrise.id }, data: { ownerUserId: null } }))).rejects.toThrow(
        /OWNER_PROTECTED/,
      );
      await expect(
        db.system((tx) => tx.company.update({ where: { id: s.sunrise.id }, data: { ownerUserId: userId(s, 'sunrise', 'BROKER') } })),
      ).rejects.toThrow(/OWNER_INVALID/);
    });

    it('the owner must be a user of the same company', async () => {
      await expect(
        db.system((tx) => tx.company.update({ where: { id: s.sunrise.id }, data: { ownerUserId: userId(s, 'greenfield', 'COMPANY_ADMIN') } })),
      ).rejects.toThrow();
    });

    it('tenant mode cannot change another company’s owner through the helper function', async () => {
      await expect(
        db.tenant(s.sunrise.id, (tx) =>
          tx.$executeRaw`SELECT app_private.set_company_owner(${s.greenfield.id}::uuid, ${userId(s, 'greenfield', 'COMPANY_ADMIN')}::uuid)`,
        ),
      ).rejects.toThrow(/another company/);
    });
  });
});

describe('Owner controls admin permissions', () => {
  let owner: Client;
  let roles: { id: string; key: string; editable: boolean; permissions: string[] }[];
  const role = (k: string) => roles.find((r) => r.key === k)!;

  beforeAll(async () => {
    owner = await client('sunrise', 'OWNER');
    roles = (await owner.get('/roles')).body.data;
  });

  afterAll(async () => {
    // Restore the Manager preset.
    const original = (await import('@rems/shared-types')).DEFAULT_ROLE_PERMISSIONS.MANAGER;
    await owner.patch(`/roles/${role('MANAGER').id}`).send({ permissions: original });
  });

  it('lists roles with their kind and whether they can be edited', () => {
    expect(roles[0]).toMatchObject({ key: 'OWNER', kind: 'OWNER', editable: false });
    expect(role('COMPANY_ADMIN')).toMatchObject({ kind: 'ADMIN', editable: true });
    expect(role('BROKER')).toMatchObject({ kind: 'BROKER', editable: false });
    expect(role('CUSTOMER')).toMatchObject({ kind: 'CUSTOMER', editable: false });
    expect(role('COMPANY_ADMIN').permissions).not.toContain('roles:manage');
  });

  it('the owner changes what managers may do – it applies on their next request', async () => {
    const manager = await client('sunrise', 'MANAGER');
    expect((await manager.get('/audit-logs')).status).toBe(403);

    const res = await owner.patch(`/roles/${role('MANAGER').id}`).send({ permissions: [...role('MANAGER').permissions, 'audit:read'] });
    expect(res.status).toBe(200);
    expect(res.body.permissions).toContain('audit:read');
    expect((await manager.get('/audit-logs')).status).toBe(200);

    const audit = await db.system((tx) => tx.auditLog.findFirst({ where: { action: 'ROLE_UPDATED', entityId: role('MANAGER').id }, orderBy: { createdAt: 'desc' } }));
    expect(audit?.metadata).toMatchObject({ added: ['audit:read'], removed: [] });
  });

  it('a Company Admin cannot edit roles', async () => {
    const admin = await client('sunrise', 'COMPANY_ADMIN');
    const res = await admin.patch(`/roles/${role('MANAGER').id}`).send({ permissions: ['users:manage', 'roles:read'] });
    expect(res.status).toBe(403);
  });

  it('owner, broker and customer roles are fixed; built-in roles cannot be renamed', async () => {
    for (const k of ['OWNER', 'BROKER', 'CUSTOMER']) {
      const res = await owner.patch(`/roles/${role(k).id}`).send({ permissions: ['projects:read'] });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ROLE_LOCKED');
    }
    expect((await owner.patch(`/roles/${role('MANAGER').id}`).send({ name: 'Boss' })).body.error.code).toBe('ROLE_LOCKED');
  });

  it('roles:manage cannot be added to an admin preset', async () => {
    const res = await owner.patch(`/roles/${role('COMPANY_ADMIN').id}`).send({ permissions: ['roles:manage'] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OWNER_ONLY_PERMISSION');
  });

  it('custom roles can be renamed and deleted while unused; built-in roles never', async () => {
    const created = await owner.post('/roles').send({ key: 'SITE_GUARD', name: 'Site guard', permissions: ['projects:read'] });
    expect(created.status).toBe(201);
    expect((await owner.patch(`/roles/${created.body.id}`).send({ name: 'Site security' })).body.name).toBe('Site security');

    const s = await seeded();
    const guardUser = await db.system(async (tx) => {
      const u = await tx.user.create({ data: { companyId: s.sunrise.id, authUserId: '55555555-5555-4555-8555-555555555555', email: 'sunrise.guard@example.com', fullName: 'Guard' } });
      await tx.userRole.create({ data: { userId: u.id, roleId: created.body.id } });
      return u;
    });
    expect((await owner.delete(`/roles/${created.body.id}`)).body.error.code).toBe('ROLE_IN_USE');
    await db.system((tx) => tx.userRole.deleteMany({ where: { userId: guardUser.id } }));
    expect((await owner.delete(`/roles/${created.body.id}`)).status).toBe(204);
    expect((await owner.delete(`/roles/${role('MANAGER').id}`)).body.error.code).toBe('ROLE_LOCKED');
  });
});

describe('Ownership transfer', () => {
  // Greenfield is used so the Sunrise owner stays put for the other suites.
  let s: Awaited<ReturnType<typeof seeded>>;
  let gOwner: Client;
  beforeAll(async () => {
    s = await seeded();
    gOwner = await client('greenfield', 'OWNER');
  });

  afterAll(async () => {
    // Put the demo owner back (Super Admin path).
    const sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { id: s.greenfield.id } }));
    if (company.ownerUserId !== userId(s, 'greenfield', 'OWNER')) {
      await sa.patch(`/companies/${s.greenfield.id}/owner`).send({ userId: userId(s, 'greenfield', 'OWNER'), reason: 'test cleanup' });
    }
  });

  it('only the owner can transfer ownership', async () => {
    const admin = await client('greenfield', 'COMPANY_ADMIN');
    const res = await admin.post('/company/owner/transfer').send({ userId: userId(s, 'greenfield', 'COMPANY_ADMIN') });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OWNER_ONLY');
  });

  it('a broker, customer or user of another company cannot become the owner', async () => {
    for (const role of ['BROKER', 'CUSTOMER']) {
      const res = await gOwner.post('/company/owner/transfer').send({ userId: userId(s, 'greenfield', role) });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('OWNER_INVALID');
    }
    expect((await gOwner.post('/company/owner/transfer').send({ userId: userId(s, 'sunrise', 'COMPANY_ADMIN') })).status).toBe(404);
  });

  it('the owner hands over to an admin; the previous owner stays on as Company Admin', async () => {
    const newOwnerId = userId(s, 'greenfield', 'COMPANY_ADMIN');
    const res = await gOwner.post('/company/owner/transfer').send({ userId: newOwnerId, reason: 'Retiring' });
    expect(res.status).toBe(200);
    expect(res.body.owner).toMatchObject({ id: newOwnerId });

    const newMe = await (await client('greenfield', 'COMPANY_ADMIN')).get('/auth/me');
    expect(newMe.body).toMatchObject({ isOwner: true, roles: [{ key: 'OWNER' }] });
    const oldMe = await gOwner.get('/auth/me');
    expect(oldMe.body).toMatchObject({ isOwner: false, memberKind: 'ADMIN', roles: [{ key: 'COMPANY_ADMIN' }] });
    expect(oldMe.body.permissions).not.toContain('roles:manage');

    const audit = await db.system((tx) => tx.auditLog.findFirst({ where: { companyId: s.greenfield.id, action: 'OWNERSHIP_TRANSFERRED' }, orderBy: { createdAt: 'desc' } }));
    expect(audit?.metadata).toMatchObject({ from: userId(s, 'greenfield', 'OWNER'), to: newOwnerId, by: 'OWNER', reason: 'Retiring' });
  });

  it('the Super Admin can see members and change the owner (audited as cross-tenant)', async () => {
    const sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
    const members = await sa.get(`/companies/${s.greenfield.id}/users`);
    expect(members.status).toBe(200);
    expect(members.body.data.filter((m: { isOwner: boolean }) => m.isOwner)).toHaveLength(1);

    const res = await sa.patch(`/companies/${s.greenfield.id}/owner`).send({ userId: userId(s, 'greenfield', 'OWNER'), reason: 'Support request' });
    expect(res.status).toBe(200);
    expect(res.body.owner.id).toBe(userId(s, 'greenfield', 'OWNER'));
    const audit = await db.system((tx) => tx.auditLog.findFirst({ where: { companyId: s.greenfield.id, action: 'OWNERSHIP_TRANSFERRED' }, orderBy: { createdAt: 'desc' } }));
    expect(audit).toMatchObject({ isCrossTenant: true });
  });

  it('a company user cannot use the Super Admin endpoint', async () => {
    const res = await gOwner.patch(`/companies/${s.greenfield.id}/owner`).send({ userId: userId(s, 'greenfield', 'OWNER') });
    expect(res.status).toBe(404);
  });
});

describe('Brokers see only assigned projects', () => {
  let owner: Client;
  let broker: Client;
  let brokerId: string;
  let p2: { id: string };
  let p2PropertyId: string;
  let s: Awaited<ReturnType<typeof seeded>>;

  beforeAll(async () => {
    s = await seeded();
    owner = await client('sunrise', 'OWNER');
    broker = await client('sunrise', 'BROKER');
    brokerId = (await db.system((tx) => tx.brokerProfile.findFirstOrThrow({ where: { userId: userId(s, 'sunrise', 'BROKER') } }))).id;
    const created = await owner.post('/projects').send({ projectName: 'Unassigned Towers', projectCode: 'SUN-UT', projectType: 'RESIDENTIAL' });
    expect(created.status).toBe(201);
    p2 = created.body;
    const area = new Prisma.Decimal('1000');
    const rate = new Prisma.Decimal('3000');
    p2PropertyId = (
      await db.system((tx) =>
        tx.property.create({
          data: {
            companyId: s.sunrise.id,
            projectId: p2.id,
            propertyCode: 'SUN-UT-101',
            propertyType: 'FLAT',
            unitNumber: '101',
            area,
            areaUnit: 'SQFT',
            ratePerUnit: rate,
            rateUnit: 'SQFT',
            totalPrice: area.mul(rate),
          },
        }),
      )
    ).id;
  });

  afterAll(async () => {
    // Properties are never hard-deleted; archiving the project is enough.
    await db.system((tx) => tx.brokerProject.deleteMany({ where: { projectId: p2.id } }));
    expect((await owner.delete(`/projects/${p2.id}`)).status).toBe(200);
  });

  const projectCodes = async (c: Client) => (await c.get('/projects?pageSize=100')).body.data.map((p: { projectCode: string }) => p.projectCode);

  it('a broker sees the assigned demo project but not a new, unassigned one', async () => {
    expect(await projectCodes(broker)).toEqual(['SUN-P1']);
    expect(await projectCodes(owner)).toContain('SUN-UT');
    expect((await broker.get(`/projects/${p2.id}`)).status).toBe(404);
    expect((await broker.get(`/properties/${p2PropertyId}`)).status).toBe(404);
    const props = (await broker.get('/properties?pageSize=100')).body.data.map((p: { projectId: string }) => p.projectId);
    expect(props).not.toContain(p2.id);
    expect(props.length).toBeGreaterThan(0);
  });

  it('the database hides unassigned projects even if the API forgets to filter', async () => {
    const count = (scopeBroker: string | null) =>
      runWithScope({ brokerId: scopeBroker }, () =>
        db.tenant(s.sunrise.id, async (tx) => ({
          // No broker filter in these queries – only RLS decides.
          project: await tx.project.count({ where: { id: p2.id } }),
          layouts: await tx.layout.count({ where: { projectId: p2.id } }),
          property: await tx.property.count({ where: { id: p2PropertyId } }),
          assigned: await tx.project.count({ where: { projectCode: 'SUN-P1' } }),
        })),
      );
    expect(await count(brokerId)).toEqual({ project: 0, layouts: 0, property: 0, assigned: 1 });
    expect(await count(null)).toMatchObject({ project: 1, property: 1, assigned: 1 });
  });

  it('a broker cannot change assignments; neither can a Manager', async () => {
    for (const c of [broker, await client('sunrise', 'MANAGER')]) {
      expect((await c.put(`/brokers/${brokerId}/projects`).send({ projectIds: [p2.id] })).status).toBe(403);
    }
  });

  it('projects of another company cannot be assigned', async () => {
    const gProject = s.projects.find((p) => p.companyId === s.greenfield.id)!;
    const res = await owner.put(`/brokers/${brokerId}/projects`).send({ projectIds: [gProject.id] });
    expect(res.status).toBe(400);
  });

  it('the owner assigns a project – the broker sees it and is notified; removing hides it again', async () => {
    const sunP1 = s.projects.find((p) => p.projectCode === 'SUN-P1')!;
    const res = await owner.put(`/brokers/${brokerId}/projects`).send({ projectIds: [sunP1.id, p2.id] });
    expect(res.status).toBe(200);
    expect(res.body.broker.assignedProjects.map((p: { projectCode: string }) => p.projectCode).sort()).toEqual(['SUN-P1', 'SUN-UT']);

    expect((await projectCodes(broker)).sort()).toEqual(['SUN-P1', 'SUN-UT']);
    expect((await broker.get(`/properties/${p2PropertyId}`)).status).toBe(200);
    const note = await db.system((tx) =>
      tx.notification.findFirst({ where: { userId: userId(s, 'sunrise', 'BROKER'), type: 'BROKER_PROJECTS_ASSIGNED' } }),
    );
    expect(note).not.toBeNull();
    const audit = await db.system((tx) => tx.auditLog.findFirst({ where: { action: 'BROKER_PROJECTS_CHANGED', entityId: brokerId }, orderBy: { createdAt: 'desc' } }));
    expect(audit?.metadata).toMatchObject({ added: [p2.id], removed: [] });

    expect((await owner.put(`/brokers/${brokerId}/projects`).send({ projectIds: [sunP1.id] })).status).toBe(200);
    expect(await projectCodes(broker)).toEqual(['SUN-P1']);
    expect((await broker.get(`/properties/${p2PropertyId}`)).status).toBe(404);
  });

  it('the broker sees their own assignments on their profile', async () => {
    const res = await broker.get(`/brokers/${brokerId}`);
    expect(res.status).toBe(200);
    expect(res.body.broker.assignedProjects.map((p: { projectCode: string }) => p.projectCode)).toEqual(['SUN-P1']);
  });
});
