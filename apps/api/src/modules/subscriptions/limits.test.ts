/**
 * Phase C: package limits – per-plan values, per-company overrides (Super Admin, audited),
 * atomic enforcement under concurrency, clear error codes, usage reporting.
 * Uses overrides on Greenfield so the shared plans stay unlimited for the other suites.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, seeded, superAdminToken } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

type C = Awaited<ReturnType<typeof client>>;
let sa: C;
let owner: C;
let companyId: string;

const setLimit = (key: string, max: number | null, reason = 'Test override') => sa.patch(`/companies/${companyId}/limits`).send({ action: 'SET', key, max, reason });
const clearLimit = (key: string) => sa.patch(`/companies/${companyId}/limits`).send({ action: 'CLEAR', key, reason: 'Test cleanup' });
const usage = async () => (await owner.get('/subscriptions')).body.usage;

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
  owner = await client('greenfield', 'OWNER');
  companyId = (await seeded()).greenfield.id;
});

afterAll(async () => {
  await db.system((tx) => tx.tenantLimitOverride.deleteMany({ where: { companyId } }));
});

describe('Usage and limits', () => {
  it('reports usage, plan limits, overrides and effective limits; the owner is not counted as an admin', async () => {
    const u = await usage();
    expect(u.planName).toBe('Basic');
    expect(Object.keys(u.limits).sort()).toEqual(['admins', 'brokers', 'customers', 'projects', 'properties', 'storageMb']);
    expect(u.planLimits.projects).toBeNull();
    // Greenfield demo team: admin, manager, assistant, accountant (+ owner, not counted).
    expect(u.used.admins).toBe(4);
    expect(u.used.brokers).toBe(1);
  });
});

describe('Atomic enforcement', () => {
  it('five simultaneous project creations with one slot left: exactly one succeeds', async () => {
    const used = (await usage()).used.projects as number;
    expect((await setLimit('projects', used + 1)).status).toBe(200);
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => owner.post('/projects').send({ projectName: `Race ${i}`, projectCode: `RACE-${i}`, projectType: 'OTHER' })),
    );
    const ok = results.filter((r) => r.status === 201);
    const refused = results.filter((r) => r.status === 403);
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(4);
    for (const r of refused) {
      expect(r.body.error.code).toBe('PROJECT_LIMIT_REACHED');
      expect(r.body.error.details).toMatchObject({ limit: 'projects', max: used + 1 });
    }
    expect((await usage()).used.projects).toBe(used + 1);
  });

  it('customers too: simultaneous creates never exceed the limit', async () => {
    const used = (await usage()).used.customers as number;
    await setLimit('customers', used + 2);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => owner.post('/customers').send({ fullName: `Race Buyer ${i}`, mobile: `95550000${String(i).padStart(2, '0')}` })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 403).every((r) => r.body.error.code === 'CUSTOMER_LIMIT_REACHED')).toBe(true);
    expect((await usage()).used.customers).toBe(used + 2);
  });
});

describe('Overrides', () => {
  it('0 means not included; null means unlimited even if the plan has a number', async () => {
    await setLimit('brokers', 0);
    const res = await owner.post('/brokers').send({ fullName: 'No Broker', email: 'nobroker@example.com', password: 'Secret@123', joiningDate: '2026-01-01' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BROKER_LIMIT_REACHED');
    expect(res.body.error.message).toMatch(/not included/);

    await setLimit('brokers', null, 'Unlimited for this customer');
    expect((await usage()).limits.brokers).toBeNull();
  });

  it('lowering a limit below current use keeps existing data and only blocks new records', async () => {
    await setLimit('projects', 0);
    const list = await owner.get('/projects');
    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThan(0);
    const res = await owner.post('/projects').send({ projectName: 'Blocked', projectCode: 'BLK', projectType: 'OTHER' });
    expect(res.body.error.code).toBe('PROJECT_LIMIT_REACHED');
  });

  it('clearing an override brings back the plan value; every change is audited as cross-tenant', async () => {
    expect((await clearLimit('projects')).status).toBe(200);
    const u = await usage();
    expect(u.limits.projects).toBe(u.planLimits.projects);
    expect(u.overrides.projects).toBeUndefined();
    // The company sees the override and reason, but not which platform admin set it…
    expect(u.overrides.brokers).toMatchObject({ max: null, reason: 'Unlimited for this customer', setBy: null });
    // …the Super Admin does.
    const detail = await sa.get(`/companies/${companyId}`);
    expect(detail.body.usage.overrides.brokers).toMatchObject({ setBy: 'superadmin@example.com' });

    expect((await clearLimit('projects')).body.error.code).toBe('NO_CHANGE');

    const history = await sa.get(`/companies/${companyId}/limits/history`);
    expect(history.status).toBe(200);
    expect(history.body.data[0]).toMatchObject({ action: 'TENANT_LIMIT_OVERRIDE_CLEARED', actorEmail: 'superadmin@example.com' });
    const audit = await db.system((tx) => tx.auditLog.findFirst({ where: { companyId, action: 'TENANT_LIMIT_OVERRIDE_SET' }, orderBy: { createdAt: 'desc' } }));
    expect(audit).toMatchObject({ isCrossTenant: true });
  });

  it('validates input: unknown key, negative value, missing reason', async () => {
    for (const body of [
      { action: 'SET', key: 'leads', max: 1, reason: 'x reason' },
      { action: 'SET', key: 'projects', max: -1, reason: 'x reason' },
      { action: 'SET', key: 'projects', max: 1 },
    ]) {
      expect((await sa.patch(`/companies/${companyId}/limits`).send(body)).status).toBe(400);
    }
  });

  it('companies cannot change their own limits – not through the API, not in the database', async () => {
    expect((await owner.patch(`/companies/${companyId}/limits`).send({ action: 'SET', key: 'projects', max: null, reason: 'Sneaky' })).status).toBe(404);
    await expect(
      db.tenant(companyId, (tx) => tx.tenantLimitOverride.create({ data: { companyId, limitKey: 'admins', maxValue: null, reason: 'Sneaky' } })),
    ).rejects.toThrow();
    // Plan limits are read-only for companies: RLS lets the update match no rows at all.
    await db.system(async (tx) => {
      const planId = (await tx.plan.findUniqueOrThrow({ where: { code: 'BASIC' } })).id;
      await tx.planLimit.upsert({
        where: { planId_limitKey: { planId, limitKey: 'properties' } },
        create: { planId, limitKey: 'properties', maxValue: null },
        update: {},
      });
    });
    const changed = await db.tenant(companyId, (tx) => tx.planLimit.updateMany({ data: { maxValue: 1 } }));
    expect(changed.count).toBe(0);
    expect(await db.system((tx) => tx.planLimit.count({ where: { maxValue: 1 } }))).toBe(0);
  });

  it('the plan editor writes limits per key and leaves others untouched', async () => {
    const plans = (await sa.get('/platform/plans')).body.data;
    const basic = plans.find((p: { code: string }) => p.code === 'BASIC');
    const res = await sa.patch(`/plans/${basic.id}`).send({ limits: { customers: 250 } });
    expect(res.status).toBe(200);
    expect(res.body.limits).toMatchObject({ customers: 250, projects: null });
    const back = await sa.patch(`/plans/${basic.id}`).send({ limits: { customers: null } });
    expect(back.body.limits.customers).toBeNull();
  });
});
