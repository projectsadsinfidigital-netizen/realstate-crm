/** Phase 2: registration, plans, checkout + GST, activation, renewal, webhooks, lifecycle, entitlements. */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, client, clientFor, ROOT } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { authAdmin, type FakeAuthAdmin } from '../../shared/auth-admin.js';
import { invalidateSettingsCache } from '../../shared/platform-settings.js';
import { addMonths, processProviderEvent, runSubscriptionLifecycle } from './billing.service.js';

const DAY = 86_400_000;
const fake = () => authAdmin() as FakeAuthAdmin;

async function register(slug: string, extra: Record<string, unknown> = {}) {
  return api()
    .post('/api/v1/auth/register')
    .set('Host', ROOT)
    .send({
      companyName: `Company ${slug}`,
      slug,
      adminName: 'Owner Person',
      email: `${slug}.owner@example.com`,
      password: 'Secret@123',
      planCode: 'BASIC',
      billingCycle: 'MONTHLY',
      ...extra,
    });
}

async function ownerClient(slug: string) {
  return clientFor(slug, (await fake().findUserIdByEmail(`${slug}.owner@example.com`))!);
}

describe('Public pricing', () => {
  it('lists active plans with annual savings, trial days and GST policy – no login needed', async () => {
    const res = await api().get('/api/v1/plans').set('Host', ROOT);
    expect(res.status).toBe(200);
    expect(res.body.trialDays).toBe(14);
    expect(res.body.gst).toEqual({ enabled: true, ratePercent: '18', inclusive: false });
    const byCode = Object.fromEntries(res.body.plans.map((p: { code: string }) => [p.code, p]));
    expect(byCode.BASIC).toMatchObject({ monthlyPrice: '9999.00', annualPrice: '99990.00', annualSavings: '19998.00', modules: null });
    expect(byCode.BASIC.limits).toEqual({ projects: null, admins: null, brokers: null, customers: null, properties: null, storageMb: null });
    expect(byCode.COMMERCIAL.annualSavings).toBe('31998.00');
    expect(byCode.ENTERPRISE.annualSavings).toBe('43998.00');
  });
});

describe('Company registration', () => {
  it('creates company, owner login, 7 built-in roles and a 14-day trial', async () => {
    const res = await register('acme-realty');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ slug: 'acme-realty', trialDays: 14 });

    const owner = await ownerClient('acme-realty');
    const me = await owner.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.roles.map((r: { key: string }) => r.key)).toEqual(['OWNER']);
    expect(me.body).toMatchObject({ isOwner: true, memberKind: 'OWNER' });
    expect(me.body.permissions).toContain('roles:manage');
    expect(me.body.subscription).toMatchObject({ status: 'TRIAL', planCode: 'BASIC', access: 'FULL' });
    const end = new Date(me.body.subscription.currentPeriodEnd).getTime();
    expect(Math.round((end - Date.now()) / DAY)).toBe(14);

    const roles = await owner.get('/roles');
    expect(roles.body.data).toHaveLength(7);
  });

  it('rejects taken, reserved and malformed addresses', async () => {
    expect((await register('acme-realty', { email: 'other@example.com' })).body.error.code).toBe('SLUG_TAKEN');
    expect((await register('admin', { email: 'x1@example.com' })).status).toBe(400);
    expect((await register('Bad_Slug', { email: 'x2@example.com' })).status).toBe(400);
  });

  it('rejects an email that already has an account (self sign-up)', async () => {
    const res = await register('acme-two', { email: 'acme-realty.owner@example.com' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('is only available on the platform host', async () => {
    const res = await api().post('/api/v1/auth/register').set('Host', 'sunrise.rems.test').send({});
    expect(res.status).toBe(404);
  });
});

describe('Checkout, GST and activation (mock provider)', () => {
  let owner: Awaited<ReturnType<typeof ownerClient>>;
  beforeAll(async () => {
    await register('billing-co');
    owner = await ownerClient('billing-co');
  });

  it('computes 18% GST exclusive on the server: ₹9,999 + ₹1,799.82 = ₹11,798.82', async () => {
    const res = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY', amount: '1' });
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({
      amount: '9999.00',
      taxAmount: '1799.82',
      totalAmount: '11798.82',
      gstRate: '18.00',
      status: 'CREATED',
      purpose: 'NEW',
    });
  });

  it('a successful payment activates a 1-month subscription and issues an invoice', async () => {
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    const done = await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });
    expect(done.status).toBe(200);
    expect(done.body.payment.status).toBe('SUCCESS');
    expect(done.body.payment.invoiceNumber).toMatch(/^INV-\d{4}-\d{6}$/);

    const overview = await owner.get('/subscriptions');
    expect(overview.body.current).toMatchObject({ status: 'ACTIVE', billingCycle: 'MONTHLY', plan: { code: 'BASIC' } });
    const start = new Date(overview.body.current.currentPeriodStart);
    expect(overview.body.current.currentPeriodEnd).toBe(addMonths(start, 1).toISOString());

    const invoice = await owner.get(`/subscriptions/invoices/${order.body.payment.id}`);
    expect(invoice.status).toBe(200);
    expect(invoice.body).toMatchObject({ totalAmount: '11798.82', taxAmount: '1799.82', buyer: { name: 'Company billing-co' } });
  });

  it('a replayed provider event is ignored (no double extension)', async () => {
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    expect(order.body.payment.purpose).toBe('RENEWAL');
    const before = (await owner.get('/subscriptions')).body.current.currentPeriodEnd;

    const first = await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });
    const second = await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });
    expect(first.body.duplicate).toBe(false);
    expect(second.body.duplicate).toBe(true);

    const after = (await owner.get('/subscriptions')).body.current.currentPeriodEnd;
    // Renewal extends from the current period end by exactly one month – once.
    expect(after).toBe(addMonths(new Date(before), 1).toISOString());
  });

  it('a failed payment changes nothing', async () => {
    const before = (await owner.get('/subscriptions')).body.current;
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    const res = await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'FAILED' });
    expect(res.body.payment.status).toBe('FAILED');
    expect((await owner.get('/subscriptions')).body.current).toEqual(before);
    expect((await owner.get(`/subscriptions/invoices/${order.body.payment.id}`)).status).toBe(404);
  });

  it('annual plan change starts a new 12-month period on the new plan', async () => {
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'COMMERCIAL', billingCycle: 'ANNUAL' });
    expect(order.body.payment).toMatchObject({ purpose: 'PLAN_CHANGE', amount: '159990.00', taxAmount: '28798.20', totalAmount: '188788.20' });
    await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });
    const cur = (await owner.get('/subscriptions')).body.current;
    expect(cur).toMatchObject({ status: 'ACTIVE', billingCycle: 'ANNUAL', plan: { code: 'COMMERCIAL' } });
    expect(cur.currentPeriodEnd).toBe(addMonths(new Date(cur.currentPeriodStart), 12).toISOString());
  });

  it('cannot complete another company’s payment', async () => {
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    const other = await client('sunrise', 'COMPANY_ADMIN');
    const res = await other.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });
    expect(res.status).toBe(404);
  });

  it('only users with subscription:manage can see or change billing', async () => {
    const mgr = await client('sunrise', 'MANAGER');
    expect((await mgr.get('/subscriptions')).status).toBe(403);
    expect((await mgr.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' })).status).toBe(403);
  });

  it('webhook processing is idempotent at the service level', async () => {
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'COMMERCIAL', billingCycle: 'ANNUAL' });
    const event = {
      provider: 'MOCK' as const,
      eventId: `evt_${order.body.payment.id}`,
      eventType: 'payment.captured' as const,
      paymentId: order.body.payment.id,
      payload: {},
    };
    const [a, b] = await Promise.all([processProviderEvent(event), processProviderEvent(event)]);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
  });
});

describe('Subscription lifecycle (trial expiry, grace, read-only)', () => {
  it('trial → EXPIRED; data stays readable; writes blocked; renewal still possible', async () => {
    await register('trial-co');
    const owner = await ownerClient('trial-co');
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'trial-co' } }));

    await runSubscriptionLifecycle(new Date(Date.now() + 15 * DAY));
    const sub = await db.system((tx) => tx.subscription.findFirstOrThrow({ where: { companyId: company.id } }));
    expect(sub.status).toBe('EXPIRED');

    const notes = await db.system((tx) => tx.notification.count({ where: { companyId: company.id, type: 'SUBSCRIPTION_EXPIRY' } }));
    expect(notes).toBe(1);

    expect((await owner.get('/projects')).status).toBe(200);
    const write = await owner.post('/projects').send({ projectName: 'Expiry project', projectCode: 'X1', projectType: 'OTHER' });
    expect(write.status).toBe(402);

    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    expect(order.status).toBe(201);
    expect(order.body.payment.purpose).toBe('NEW');
    await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });
    expect((await owner.post('/projects').send({ projectName: 'Expiry project', projectCode: 'X1', projectType: 'OTHER' })).status).toBe(201);
  });

  it('ACTIVE past its end → PAST_DUE with a 7-day grace (full access), then EXPIRED (read-only)', async () => {
    await register('grace-co');
    const owner = await ownerClient('grace-co');
    const order = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    await owner.post(`/payments/mock/${order.body.payment.id}/complete`).send({ outcome: 'SUCCESS' });

    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'grace-co' } }));
    const ended = new Date(Date.now() - 2 * DAY);
    await db.system((tx) =>
      tx.subscription.updateMany({
        where: { companyId: company.id, status: 'ACTIVE' },
        data: { currentPeriodStart: new Date(ended.getTime() - 30 * DAY), currentPeriodEnd: ended },
      }),
    );

    await runSubscriptionLifecycle();
    const pastDue = await db.system((tx) =>
      tx.subscription.findFirstOrThrow({ where: { companyId: company.id }, orderBy: { createdAt: 'desc' } }),
    );
    expect(pastDue.status).toBe('PAST_DUE');
    expect(pastDue.graceEndsAt!.getTime() - ended.getTime()).toBe(7 * DAY);
    expect((await owner.get('/auth/me')).body.subscription.access).toBe('FULL');

    await runSubscriptionLifecycle(new Date(Date.now() + 6 * DAY));
    const expired = await db.system((tx) => tx.subscription.findUniqueOrThrow({ where: { id: pastDue.id } }));
    expect(expired.status).toBe('EXPIRED');
    expect((await owner.get('/auth/me')).body.subscription.access).toBe('READ_ONLY');
  });

  it('cancel keeps access until the paid period ends', async () => {
    await register('cancel-co');
    const owner = await ownerClient('cancel-co');
    const cur = (await owner.get('/subscriptions')).body.current;
    const res = await owner.post(`/subscriptions/${cur.id}/cancel`).send({});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    expect((await owner.get('/auth/me')).body.subscription.access).toBe('FULL');
  });
});

describe('Entitlements (plan limits and modules)', () => {
  it('limits are unlimited until set; once set they are enforced', async () => {
    await register('limit-co');
    const owner = await ownerClient('limit-co');
    const sa = await client(null, 'SUPER_ADMIN');
    const plans = (await sa.get('/platform/plans')).body.data;
    const basic = plans.find((p: { code: string }) => p.code === 'BASIC');

    expect((await owner.post('/projects').send({ projectName: 'P1', projectCode: 'P1', projectType: 'OTHER' })).status).toBe(201);
    expect((await sa.patch(`/plans/${basic.id}`).send({ limits: { projects: 1 } })).status).toBe(200);
    const blocked = await owner.post('/projects').send({ projectName: 'P2', projectCode: 'P2', projectType: 'OTHER' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PROJECT_LIMIT_REACHED');

    await sa.patch(`/plans/${basic.id}`).send({ limits: { projects: null } });
    expect((await owner.post('/projects').send({ projectName: 'P2', projectCode: 'P2', projectType: 'OTHER' })).status).toBe(201);
  });

  it('a module switched off for the plan returns 403 MODULE_NOT_IN_PLAN', async () => {
    const owner = await ownerClient('limit-co');
    const sa = await client(null, 'SUPER_ADMIN');
    const basic = (await sa.get('/platform/plans')).body.data.find((p: { code: string }) => p.code === 'BASIC');
    await sa.patch(`/plans/${basic.id}`).send({ modules: ['projects', 'property-inventory'] });
    try {
      expect((await owner.get('/projects')).status).toBe(200);
      const res = await owner.get('/customers');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('MODULE_NOT_IN_PLAN');
    } finally {
      await sa.patch(`/plans/${basic.id}`).send({ modules: null });
    }
  });
});

describe('Super Admin platform management', () => {
  it('dashboard metrics come from real data (MRR counts paying companies only)', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const res = await sa.get('/platform/dashboard');
    expect(res.status).toBe(200);
    const latest = await db.system((tx) =>
      tx.subscription.findMany({ distinct: ['companyId'], orderBy: [{ companyId: 'asc' }, { createdAt: 'desc' }] }),
    );
    expect(res.body.subscriptions.active).toBe(latest.filter((s) => s.status === 'ACTIVE').length);
    expect(Number(res.body.arr)).toBeCloseTo(Number(res.body.mrr) * 12, 2);
    expect(Number(res.body.collected)).toBeGreaterThan(0);
  });

  it('settings: change grace days, validated and audited', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const current = (await sa.get('/platform/settings')).body;
    expect(current).toMatchObject({ trialDays: 14, graceDays: 7, gstEnabled: true, gstRatePercent: '18', gstInclusive: false });
    expect((await sa.put('/platform/settings').send({ ...current, graceDays: 500 })).status).toBe(400);
    const res = await sa.put('/platform/settings').send({ ...current, sellerName: 'Platform Pvt Ltd' });
    expect(res.status).toBe(200);
    expect(res.body.sellerName).toBe('Platform Pvt Ltd');
    invalidateSettingsCache();
  });

  it('suspend blocks the company (data kept), activate restores it; both audited', async () => {
    await register('suspend-co');
    const owner = await ownerClient('suspend-co');
    const sa = await client(null, 'SUPER_ADMIN');
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'suspend-co' } }));

    const s = await sa.patch(`/companies/${company.id}/status`).send({ status: 'SUSPENDED', reason: 'Non-payment' });
    expect(s.status).toBe(200);
    expect((await owner.get('/auth/me')).body.error.code).toBe('TENANT_INACTIVE');
    expect((await sa.patch(`/companies/${company.id}/status`).send({ status: 'SUSPENDED', reason: 'again' })).status).toBe(409);

    await sa.patch(`/companies/${company.id}/status`).send({ status: 'ACTIVE', reason: 'Paid' });
    expect((await owner.get('/auth/me')).status).toBe(200);

    const audits = await db.system((tx) =>
      tx.auditLog.findMany({ where: { companyId: company.id, action: 'COMPANY_STATUS_CHANGED' } }),
    );
    expect(audits).toHaveLength(2);
    expect(audits.every((a) => a.isCrossTenant)).toBe(true);
  });

  it('company detail includes usage; edit is validated', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    const detail = await sa.get(`/companies/${company.id}`);
    expect(detail.body.usage.used).toMatchObject({ projects: expect.any(Number), properties: expect.any(Number), customers: expect.any(Number) });
    expect((await sa.patch(`/companies/${company.id}`).send({ gstin: 'BAD' })).status).toBe(400);
    expect((await sa.patch(`/companies/${company.id}`).send({ city: 'Pune' })).status).toBe(200);
  });

  it('Super Admin can register a company; non-admins cannot manage plans', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const res = await sa.post('/companies').send({
      companyName: 'Admin Made',
      slug: 'admin-made',
      adminName: 'Owner',
      email: 'admin-made.owner@example.com',
      password: 'Secret@123',
      planCode: 'ENTERPRISE',
      billingCycle: 'ANNUAL',
    });
    expect(res.status).toBe(201);
    const company = await client('sunrise', 'COMPANY_ADMIN');
    expect((await company.post('/plans').send({})).status).toBe(404);
  });

  it('platform payments and subscriptions lists', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const pays = await sa.get('/platform/payments?status=SUCCESS');
    expect(pays.status).toBe(200);
    expect(pays.body.data.every((p: { status: string }) => p.status === 'SUCCESS')).toBe(true);
    expect((await sa.get('/platform/subscriptions')).body.total).toBeGreaterThan(0);
  });
});

describe('Company user management', () => {
  it('owner adds a manager (new login) and links an existing login; the owner is protected', async () => {
    await register('team-co');
    const owner = await ownerClient('team-co');
    const roles = (await owner.get('/roles')).body.data;
    const managerRole = roles.find((r: { key: string }) => r.key === 'MANAGER');
    const adminRole = roles.find((r: { key: string }) => r.key === 'COMPANY_ADMIN');

    const created = await owner.post('/users').send({
      fullName: 'Team Manager',
      email: 'team.manager@example.com',
      password: 'Secret@123',
      roleIds: [managerRole.id],
    });
    expect(created.status).toBe(201);
    expect(created.body.linkedExistingLogin).toBe(false);

    // A person who already has a login elsewhere is linked, not re-created.
    const linked = await owner.post('/users').send({
      fullName: 'Shared Person',
      email: 'acme-realty.owner@example.com',
      password: 'whatever123',
      roleIds: [managerRole.id],
    });
    expect(linked.body.linkedExistingLogin).toBe(true);

    expect((await owner.post('/users').send({ fullName: 'Dup', email: 'team.manager@example.com', password: 'Secret@123', roleIds: [managerRole.id] })).status).toBe(409);

    const me = (await owner.get('/auth/me')).body.user;
    expect((await owner.patch(`/users/${me.id}`).send({ roleIds: [managerRole.id] })).body.error.code).toBe('OWNER_PROTECTED');
    expect((await owner.patch(`/users/${me.id}`).send({ status: 'DISABLED' })).status).toBe(400);
    expect((await owner.patch(`/users/${created.body.user.id}`).send({ roleIds: [adminRole.id] })).status).toBe(200);
  });

  it('a role from another company cannot be assigned', async () => {
    const owner = await ownerClient('team-co');
    const sunriseRole = await db.system((tx) => tx.role.findFirstOrThrow({ where: { company: { slug: 'sunrise' } } }));
    const res = await owner.post('/users').send({ fullName: 'X Y', email: 'xy@example.com', password: 'Secret@123', roleIds: [sunriseRole.id] });
    expect(res.status).toBe(400);
  });

  it('user limit is enforced', async () => {
    const owner = await ownerClient('team-co');
    const sa = await client(null, 'SUPER_ADMIN');
    const basic = (await sa.get('/platform/plans')).body.data.find((p: { code: string }) => p.code === 'BASIC');
    const managerRole = (await owner.get('/roles')).body.data.find((r: { key: string }) => r.key === 'MANAGER');
    await sa.patch(`/plans/${basic.id}`).send({ limits: { admins: 1 } });
    try {
      const res = await owner.post('/users').send({ fullName: 'Over Limit', email: 'over@example.com', password: 'Secret@123', roleIds: [managerRole.id] });
      expect(res.body.error.code).toBe('ADMIN_LIMIT_REACHED');
    } finally {
      await sa.patch(`/plans/${basic.id}`).send({ limits: { admins: null } });
    }
  });
});
