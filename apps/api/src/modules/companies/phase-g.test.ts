/**
 * Phase G: subdomain management, subscription extension / plan change, temporary capacity,
 * platform reports. Uses its own companies so the demo companies stay untouched.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, client, clientFor, ROOT } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { authAdmin, type FakeAuthAdmin } from '../../shared/auth-admin.js';
import { runSubscriptionLifecycle } from '../subscriptions/billing.service.js';

const DAY = 86_400_000;
type C = Awaited<ReturnType<typeof client>>;
let sa: C;

const register = (slug: string) =>
  api()
    .post('/api/v1/auth/register')
    .set('Host', ROOT)
    .send({ companyName: `Company ${slug}`, slug, adminName: 'Owner Person', email: `${slug}.owner@example.com`, password: 'Secret@123', planCode: 'BASIC', billingCycle: 'MONTHLY' });
const companyBySlug = (slug: string) => db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug } }));
const ownerOf = async (slug: string) => clientFor(slug, (await (authAdmin() as FakeAuthAdmin).findUserIdByEmail(`${slug}.owner@example.com`))!);

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN');
});

describe('Subdomains', () => {
  let id: string;
  beforeAll(async () => {
    expect((await register('g-move-co')).status).toBe(201);
    id = (await companyBySlug('g-move-co')).id;
  });

  it('checks availability: free, taken, built-in, malformed', async () => {
    const check = async (slug: string) => (await sa.get(`/platform/subdomains/check?slug=${slug}&companyId=${id}`)).body;
    expect(await check('g-new-home')).toMatchObject({ available: true, problem: null });
    expect((await check('sunrise')).problem).toMatch(/Already used by/);
    expect((await check('admin')).problem).toMatch(/Reserved/);
    expect((await check('Bad_Name')).available).toBe(false);
    expect((await check('g-move-co')).problem).toMatch(/already the company/);
  });

  it('only the Super Admin can change an address; a reason is required', async () => {
    const owner = await ownerOf('g-move-co');
    expect((await owner.patch(`/companies/${id}/subdomain`).send({ slug: 'g-new-home', reason: 'mine' })).status).toBeGreaterThanOrEqual(403);
    expect((await sa.patch(`/companies/${id}/subdomain`).send({ slug: 'g-new-home' })).status).toBe(400);
    expect((await sa.patch(`/companies/${id}/subdomain`).send({ slug: 'sunrise', reason: 'Clash' })).status).toBe(409);
  });

  it('moves the workspace; the old address stops working and stays reserved for this company', async () => {
    const res = await sa.patch(`/companies/${id}/subdomain`).send({ slug: 'g-new-home', reason: 'Rebranded' });
    expect(res.status).toBe(200);
    expect(res.body.slug).toBe('g-new-home');
    expect((await api().get('/api/v1/plans').set('Host', `g-new-home.${ROOT}`)).status).toBe(200);
    expect((await api().get('/api/v1/plans').set('Host', `g-move-co.${ROOT}`)).body.error.code).toBe('TENANT_NOT_FOUND');

    // Nobody else can register the old address.
    const taken = await register('g-move-co');
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('SLUG_TAKEN');

    const list = (await sa.get('/platform/subdomains')).body;
    expect(list.companies.find((c: { companyId: string }) => c.companyId === id).previous).toEqual(['g-move-co']);
    expect(list.reserved.find((r: { label: string }) => r.label === 'admin').builtIn).toBe(true);

    // The company itself may move back; that releases the reservation.
    expect((await sa.patch(`/companies/${id}/subdomain`).send({ slug: 'g-move-co', reason: 'Back again' })).status).toBe(200);
    const after = (await sa.get('/platform/subdomains')).body.companies.find((c: { companyId: string }) => c.companyId === id);
    expect(after).toMatchObject({ slug: 'g-move-co', previous: ['g-new-home'] });
    const audit = await db.system((tx) => tx.auditLog.count({ where: { companyId: id, action: 'COMPANY_SUBDOMAIN_CHANGED' } }));
    expect(audit).toBe(2);
  });

  it('reserved list: add, refuse duplicates and used names, release (never built-ins)', async () => {
    expect((await sa.post('/platform/subdomains/reserved').send({ label: 'g-partner', reason: 'Partner launch' })).status).toBe(201);
    expect((await sa.post('/platform/subdomains/reserved').send({ label: 'g-partner', reason: 'again' })).status).toBe(409);
    expect((await sa.post('/platform/subdomains/reserved').send({ label: 'sunrise', reason: 'take' })).status).toBe(409);
    expect((await register('g-partner')).body.error.code).toBe('SLUG_TAKEN');
    expect((await sa.post('/platform/subdomains/reserved/admin/release').send({ reason: 'try' })).status).toBe(409);
    expect((await sa.post('/platform/subdomains/reserved/g-partner/release').send({ reason: 'Launch cancelled' })).status).toBe(200);
    expect((await register('g-partner')).status).toBe(201);
  });

  it('a company user cannot read or manage the reserved list', async () => {
    const owner = await client('sunrise', 'OWNER');
    expect((await owner.get('/platform/subdomains')).status).toBeGreaterThanOrEqual(403);
    await expect(db.tenant(id, (tx) => tx.reservedSubdomain.findMany())).resolves.toEqual([]);
  });
});

describe('Subscription: extend and change plan', () => {
  let id: string;
  beforeAll(async () => {
    expect((await register('g-sub-co')).status).toBe(201);
    id = (await companyBySlug('g-sub-co')).id;
  });
  const sub = () => db.system((tx) => tx.subscription.findFirstOrThrow({ where: { companyId: id }, orderBy: { createdAt: 'desc' }, include: { plan: true } }));

  it('extends a running trial from its end date', async () => {
    const before = await sub();
    const res = await sa.post(`/companies/${id}/subscription/extend`).send({ days: 10, reason: 'Sales promise' });
    expect(res.status).toBe(200);
    const after = await sub();
    expect(after.status).toBe('TRIAL');
    expect(after.currentPeriodEnd.getTime() - before.currentPeriodEnd.getTime()).toBe(10 * DAY);
    expect(after.trialEndsAt!.getTime()).toBe(after.currentPeriodEnd.getTime());
  });

  it('an expired company gets access back, counted from today', async () => {
    const past = new Date(Date.now() - 5 * DAY);
    await db.system((tx) => tx.subscription.updateMany({ where: { companyId: id }, data: { currentPeriodStart: new Date(Date.now() - 20 * DAY), currentPeriodEnd: past, trialEndsAt: past } }));
    await runSubscriptionLifecycle();
    expect((await sub()).status).toBe('EXPIRED');
    const owner = await ownerOf('g-sub-co');
    expect((await owner.post('/projects').send({ projectName: 'Pilot', projectCode: 'GSUB-1', projectType: 'OTHER' })).status).toBe(402);

    const t0 = Date.now();
    expect((await sa.post(`/companies/${id}/subscription/extend`).send({ days: 7, reason: 'Goodwill' })).status).toBe(200);
    const after = await sub();
    expect(after.status).toBe('TRIAL');
    expect(Math.abs(after.currentPeriodEnd.getTime() - (t0 + 7 * DAY))).toBeLessThan(60_000);
    expect((await owner.post('/projects').send({ projectName: 'Pilot', projectCode: 'GSUB-1', projectType: 'OTHER' })).status).toBe(201);
  });

  it('validates days and reason; company users cannot extend', async () => {
    expect((await sa.post(`/companies/${id}/subscription/extend`).send({ days: 0, reason: 'x x' })).status).toBe(400);
    expect((await sa.post(`/companies/${id}/subscription/extend`).send({ days: 5 })).status).toBe(400);
    const owner = await ownerOf('g-sub-co');
    expect((await owner.post(`/companies/${id}/subscription/extend`).send({ days: 5, reason: 'free time' })).status).toBeGreaterThanOrEqual(403);
  });

  it('changes plan and cycle now: price snapshot follows, limits follow, owner notified', async () => {
    const ent = await db.system((tx) => tx.plan.findUniqueOrThrow({ where: { code: 'ENTERPRISE' } }));
    const res = await sa.post(`/companies/${id}/subscription/plan`).send({ planCode: 'enterprise', billingCycle: 'ANNUAL', reason: 'Upgrade agreed by phone' });
    expect(res.status).toBe(200);
    expect(res.body.subscription.plan.code).toBe('ENTERPRISE');
    const after = await sub();
    expect(after.billingCycle).toBe('ANNUAL');
    expect(after.priceSnapshot.toFixed(2)).toBe(ent.annualPrice.toFixed(2));
    expect(res.body.usage.planName).toBe('Enterprise');
    const note = await db.system((tx) => tx.notification.count({ where: { companyId: id, title: 'Plan changed' } }));
    expect(note).toBeGreaterThan(0);
    expect((await sa.post(`/companies/${id}/subscription/plan`).send({ planCode: 'ENTERPRISE', billingCycle: 'ANNUAL', reason: 'same' })).status).toBe(409);
    expect((await sa.post(`/companies/${id}/subscription/plan`).send({ planCode: 'NOPE', billingCycle: 'ANNUAL', reason: 'bad plan' })).status).toBe(404);
    // No payment was created by a manual change.
    expect(await db.system((tx) => tx.subscriptionPayment.count({ where: { companyId: id } }))).toBe(0);
  });
});

describe('Temporary capacity', () => {
  let id: string;
  beforeAll(async () => {
    expect((await register('g-cap-co')).status).toBe(201);
    id = (await companyBySlug('g-cap-co')).id;
  });

  it('an override with an end date applies until that day, then the plan value is back', async () => {
    const tomorrow = new Date(Date.now() + DAY + 6 * 3_600_000).toISOString().slice(0, 10);
    const res = await sa.patch(`/companies/${id}/limits`).send({ action: 'SET', key: 'projects', max: 1, reason: 'Short pilot', until: tomorrow });
    expect(res.status).toBe(200);
    expect(res.body.usage.limits.projects).toBe(1);
    expect(res.body.usage.overrides.projects).toMatchObject({ max: 1, until: tomorrow });

    // Simulate the end date passing.
    await db.system((tx) => tx.tenantLimitOverride.update({ where: { companyId_limitKey: { companyId: id, limitKey: 'projects' } }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    const after = (await sa.get(`/companies/${id}`)).body.usage;
    expect(after.limits.projects).toBeNull();
    expect(after.overrides.projects).toBeUndefined();
  });

  it('refuses an end date in the past', async () => {
    const res = await sa.patch(`/companies/${id}/limits`).send({ action: 'SET', key: 'brokers', max: 5, reason: 'Old', until: '2020-01-01' });
    expect(res.status).toBe(400);
  });
});

describe('Platform reports', () => {
  it('only platform users with reports access; totals match the payments table', async () => {
    const owner = await client('sunrise', 'OWNER');
    expect((await owner.get('/platform/reports')).status).toBeGreaterThanOrEqual(403);
    const r = await sa.get('/platform/reports?from=2026-01-01&to=2026-12-31');
    expect(r.status).toBe(200);
    expect(r.body.revenueByMonth).toHaveLength(12);
    const sum = await db.system((tx) =>
      tx.subscriptionPayment.aggregate({ where: { status: 'SUCCESS', paidAt: { gte: new Date('2026-01-01'), lt: new Date('2027-01-01') } }, _sum: { totalAmount: true }, _count: true }),
    );
    expect(r.body.totals.collected).toBe((sum._sum.totalAmount ?? 0).toFixed(2));
    expect(r.body.totals.payments).toBe(sum._count);
    expect(r.body.totals.newCompanies).toBeGreaterThanOrEqual(3);
    expect(r.body.byPlan.length).toBeGreaterThan(0);
    expect((await sa.get('/platform/reports?from=2026-12-01&to=2026-01-01')).status).toBe(400);
  });
});
