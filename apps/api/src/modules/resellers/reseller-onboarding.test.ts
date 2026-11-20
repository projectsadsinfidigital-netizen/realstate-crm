/**
 * Reseller module – Phase 2: onboarding API with real tokens.
 *   public application → Super Admin approval (trial) → partner portal → builder companies,
 *   team, assignments, pause/resume, suspension, rejection, attach / move / detach, host isolation.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { authAdmin } from '../../shared/auth-admin.js';
import { db } from '../../shared/db.js';
import { api, client, clientFor, hostFor, ROOT, superAdminToken, tokenFor, tokenAs } from '../../test/helpers.js';

const PARTNERS = `partners.${ROOT}`;
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Reseller portal client for an auth user. */
async function partner(authUserId: string) {
  const t = await tokenFor(authUserId);
  const make = (m: Method) => (path: string) => api()[m](`/api/v1${path}`).set('Host', PARTNERS).set('Authorization', `Bearer ${t}`);
  return { get: make('get'), post: make('post'), patch: make('patch'), put: make('put'), delete: make('delete') };
}
const authIdOf = async (email: string) => (await authAdmin().findUserIdByEmail(email))!;

type C = Awaited<ReturnType<typeof client>>;
let sa: C;

const application = (n: string) => ({
  businessName: `Skyline Realty ${n}`,
  contactName: `Asha ${n}`,
  email: `apply.${n}@partner.example.com`,
  phone: '+91 98765 43210',
  password: 'Password#123',
  city: 'Pune',
  state: 'Maharashtra',
  gstin: '27ABCDE1234F1Z5',
  pan: 'ABCDE1234F',
  expectedCompanies: 25,
  message: 'We work with 30 builders in Pune.',
});

const builder = (slug: string) => ({
  companyName: `Builder ${slug}`,
  slug,
  city: 'Pune',
  ownerName: `Owner ${slug}`,
  ownerEmail: `${slug}.owner@example.com`,
  ownerPassword: 'Password#123',
});

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
});

describe('Public partner pages', () => {
  it('lists the partner packages with prices from the database', async () => {
    const res = await api().get('/api/v1/partners/plans').set('Host', ROOT);
    expect(res.status).toBe(200);
    const p20 = res.body.data.find((p: { code: string }) => p.code === 'PARTNER_20');
    expect(p20).toMatchObject({ includedCompanies: 20, monthlyPrice: '4999.00', annualPrice: '49990.00', extraCompanyPrice: '299.00', isFeatured: true });
    expect(res.body.data.map((p: { code: string }) => p.code)).toEqual(['STARTER_PARTNER', 'PARTNER_20', 'PRO_PARTNER', 'ENTERPRISE_PARTNER']);
  });

  it('is not served on company hosts', async () => {
    expect((await api().get('/api/v1/partners/plans').set('Host', hostFor('sunrise'))).status).toBe(404);
  });

  it('validates applications', async () => {
    const res = await api().post('/api/v1/partners/apply').set('Host', ROOT).send({ ...application('bad'), email: 'nope', gstin: '123', expectedCompanies: 0 });
    expect(res.status).toBe(400);
  });
});

describe('Application → approval → partner portal (trial)', () => {
  let resellerId: string;
  let adminAuth: string;

  it('an application creates a pending reseller and its first admin', async () => {
    const res = await api().post('/api/v1/partners/apply').set('Host', ROOT).send(application('one'));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.slug).toBe('skyline-realty-one');
    resellerId = res.body.id;
    adminAuth = await authIdOf('apply.one@partner.example.com');

    const again = await api().post('/api/v1/partners/apply').set('Host', ROOT).send(application('one'));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('the applicant can sign in to follow the application, nothing more', async () => {
    const p = await partner(adminAuth);
    const me = await p.get('/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ resellerStatus: 'PENDING', role: 'RESELLER_ADMIN', isOwner: true, licence: null });
    const companies = await p.get('/companies');
    expect(companies.status).toBe(403);
    expect(companies.body.error.code).toBe('RESELLER_NOT_ACTIVE');
    expect((await p.post('/companies').send(builder('sk-early'))).status).toBe(403);
    // Profile can be completed while pending.
    const prof = await p.patch('/profile').send({ address: '12 FC Road', pincode: '411004' });
    expect(prof.status).toBe(200);
    // Partial update: fields not sent are kept (regression – they used to be cleared).
    expect(prof.body).toMatchObject({ address: '12 FC Road', pincode: '411004', status: 'PENDING', phone: '+91 98765 43210', city: 'Pune', state: 'Maharashtra' });
  });

  it('the Super Admin sees pending applications', async () => {
    const res = await sa.get('/platform/resellers?status=PENDING');
    expect(res.status).toBe(200);
    expect(res.body.pendingApplications).toBeGreaterThanOrEqual(1);
    expect(res.body.data.some((r: { id: string }) => r.id === resellerId)).toBe(true);
    const detail = await sa.get(`/platform/resellers/${resellerId}`);
    expect(detail.body).toMatchObject({ status: 'PENDING', expectedCompanies: 25, gstin: '27ABCDE1234F1Z5' });
  });

  it('approval starts the 14-day trial on the chosen package', async () => {
    const res = await sa.post(`/platform/resellers/${resellerId}/approve`).send({ planCode: 'PARTNER_20' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('ACTIVE');
    expect(res.body.licence).toMatchObject({ planCode: 'PARTNER_20', status: 'TRIAL', includedCompanies: 20, companiesUsed: 0, trialCompanyLimit: 2 });
    const days = (new Date(res.body.licence.trialEndsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);
    expect((await sa.post(`/platform/resellers/${resellerId}/approve`).send({ planCode: 'PARTNER_20' })).status).toBe(409);
  });

  it('a trial partner registers up to 2 builder companies', async () => {
    const p = await partner(adminAuth);
    for (const slug of ['sk-one', 'sk-two']) {
      const res = await p.post('/companies').send(builder(slug));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ slug, status: 'ACTIVE', ownerEmail: `${slug}.owner@example.com`, usersCount: 1 });
    }
    const third = await p.post('/companies').send(builder('sk-three'));
    expect(third.status).toBe(409);
    expect(third.body.error.code).toBe('TRIAL_COMPANY_LIMIT');
    // The login created for the failed company was removed again.
    expect(await authAdmin().findUserIdByEmail('sk-three.owner@example.com')).toBeNull();

    const dash = await p.get('/dashboard');
    expect(dash.body.licence).toMatchObject({ companiesUsed: 2, extraCompanies: 0 });
    expect(dash.body.companies.total).toBe(2);
  });

  it('rejects taken or reserved company addresses', async () => {
    const p = await partner(adminAuth);
    const taken = await p.post('/companies').send(builder('sunrise'));
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('SLUG_TAKEN');
    expect((await p.post('/companies').send(builder('partners'))).status).toBe(400);
  });

  it("the builder's owner signs in with full access (billing follows the partner); the partner can open it", async () => {
    const owner = await clientFor('sk-one', await authIdOf('sk-one.owner@example.com'));
    const me = await owner.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ isOwner: true, subscription: { access: 'FULL' } });
    expect((await owner.post('/projects').send({ projectName: 'Sky Heights', projectCode: 'SK-1', projectType: 'RESIDENTIAL' })).status).toBe(201);
    expect((await (await clientFor('sk-one', adminAuth)).get('/projects')).status).toBe(200);
  });

  it('the activity log records what happened', async () => {
    const res = await (await partner(adminAuth)).get('/activity');
    expect(res.status).toBe(200);
    const actions = res.body.data.map((a: { action: string }) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['RESELLER_APPLIED', 'RESELLER_APPROVE', 'RESELLER_COMPANY_CREATED', 'PARTNER_COMPANY_ACCESS']));
  });
});

describe('A paying partner: team, assignments, pause / resume', () => {
  let resellerId: string;
  let adminAuth: string;
  let staffAuth: string;
  let staffId: string;
  const companyIds: Record<string, string> = {};

  beforeAll(async () => {
    const res = await sa.post('/platform/resellers').send({
      businessName: 'Horizon Partners',
      contactName: 'Ravi Horizon',
      email: 'horizon.admin@partner.example.com',
      password: 'Password#123',
      city: 'Nagpur',
      planCode: 'PRO_PARTNER',
      billingCycle: 'ANNUAL',
      startWithTrial: false,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.licence).toMatchObject({ status: 'ACTIVE', billingCycle: 'ANNUAL', includedCompanies: 50, trialCompanyLimit: null });
    resellerId = res.body.id;
    adminAuth = await authIdOf('horizon.admin@partner.example.com');
    const p = await partner(adminAuth);
    for (const slug of ['hz-one', 'hz-two', 'hz-three']) {
      const c = await p.post('/companies').send(builder(slug));
      expect(c.status).toBe(201);
      companyIds[slug] = c.body.id;
    }
  });

  it('admins add staff with assigned companies; staff see only those', async () => {
    const admin = await partner(adminAuth);
    const res = await admin.post('/team').send({
      fullName: 'Hz Staff',
      email: 'horizon.staff@partner.example.com',
      password: 'Password#123',
      role: 'SUB_RESELLER_ADMIN',
      companyIds: [companyIds['hz-one']],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ role: 'SUB_RESELLER_ADMIN', companyIds: [companyIds['hz-one']], isOwner: false });
    staffId = res.body.id;
    staffAuth = await authIdOf('horizon.staff@partner.example.com');

    const staff = await partner(staffAuth);
    const list = await staff.get('/companies');
    expect(list.body.data.map((c: { id: string }) => c.id)).toEqual([companyIds['hz-one']]);
    expect((await staff.get(`/companies/${companyIds['hz-two']}`)).status).toBe(404);
    expect((await (await clientFor('hz-one', staffAuth)).get('/projects')).status).toBe(200);
    expect((await (await clientFor('hz-two', staffAuth)).get('/projects')).status).toBe(403);
  });

  it('staff register companies they then work on, but cannot manage the team or see the log', async () => {
    const staff = await partner(staffAuth);
    const c = await staff.post('/companies').send(builder('hz-staff'));
    expect(c.status).toBe(201);
    expect((await staff.get('/companies')).body.data).toHaveLength(2);
    expect((await staff.post('/team').send({ fullName: 'X', email: 'x.staff@partner.example.com', password: 'Password#123', role: 'RESELLER_ADMIN' })).status).toBe(403);
    expect((await staff.get('/activity')).status).toBe(403);
    expect((await staff.post(`/companies/${companyIds['hz-one']}/status`).send({ status: 'SUSPENDED' })).status).toBe(403);
    expect((await staff.patch('/profile').send({ phone: '123456789' })).status).toBe(403);
  });

  it('nobody changes their own role, status or assignments', async () => {
    const admin = await partner(adminAuth);
    const me = (await admin.get('/me')).body.resellerUserId;
    for (const body of [{ role: 'SUB_RESELLER_ADMIN' }, { status: 'DISABLED' }]) {
      const res = await admin.patch(`/team/${me}`).send(body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('SELF_ROLE_CHANGE');
    }
    expect((await admin.put(`/team/${me}/companies`).send({ companyIds: [] })).status).toBe(403);
    // The owner cannot be demoted by another admin either.
    const res = await admin.post('/team').send({ fullName: 'Second Admin', email: 'horizon.admin2@partner.example.com', password: 'Password#123', role: 'RESELLER_ADMIN' });
    expect(res.status).toBe(201);
    const admin2 = await partner(await authIdOf('horizon.admin2@partner.example.com'));
    const demote = await admin2.patch(`/team/${me}`).send({ role: 'SUB_RESELLER_ADMIN' });
    expect(demote.status).toBe(409);
    expect(demote.body.error.code).toBe('RESELLER_OWNER_PROTECTED');
  });

  it('assignments can be changed and only for staff in this reseller', async () => {
    const admin = await partner(adminAuth);
    const res = await admin.put(`/team/${staffId}/companies`).send({ companyIds: [companyIds['hz-two'], companyIds['hz-three']] });
    expect(res.status).toBe(200);
    expect(res.body.companyIds.sort()).toEqual([companyIds['hz-two'], companyIds['hz-three']].sort());
    const sunrise = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    const foreign = await admin.put(`/team/${staffId}/companies`).send({ companyIds: [sunrise.id] });
    expect(foreign.status).toBe(409);
    expect(foreign.body.error.code).toBe('COMPANY_NOT_IN_RESELLER');
  });

  it('disabling a staff member blocks their sign-in', async () => {
    const admin = await partner(adminAuth);
    expect((await admin.patch(`/team/${staffId}`).send({ status: 'DISABLED' })).status).toBe(200);
    const me = await (await partner(staffAuth)).get('/me');
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe('ACCOUNT_INACTIVE');
    expect((await admin.patch(`/team/${staffId}`).send({ status: 'ACTIVE' })).status).toBe(200);
  });

  it('a partner admin pauses and resumes a builder', async () => {
    const admin = await partner(adminAuth);
    const res = await admin.post(`/companies/${companyIds['hz-three']}/status`).send({ status: 'SUSPENDED', reason: 'Builder has not paid' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('SUSPENDED');
    const owner = await clientFor('hz-three', await authIdOf('hz-three.owner@example.com'));
    const blocked = await owner.get('/projects');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TENANT_INACTIVE');
    expect((await admin.post(`/companies/${companyIds['hz-three']}/status`).send({ status: 'ACTIVE' })).status).toBe(200);
    expect((await owner.get('/projects')).status).toBe(200);
  });

  it("cannot touch another reseller's or a direct company", async () => {
    const admin = await partner(adminAuth);
    const sk = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sk-one' } }));
    expect((await admin.get(`/companies/${sk.id}`)).status).toBe(404);
    // Same answer as for a company that does not exist (no existence leak).
    const res = await admin.post(`/companies/${sk.id}/status`).send({ status: 'SUSPENDED' });
    expect(res.status).toBe(404);
    expect((await db.system((tx) => tx.company.findUniqueOrThrow({ where: { id: sk.id } }))).status).toBe('ACTIVE');
  });

  it('platform suspension: portal keeps profile and licence, loses companies; reactivation restores', async () => {
    expect((await sa.post(`/platform/resellers/${resellerId}/suspend`).send({ reason: 'Invoice overdue' })).status).toBe(200);
    const admin = await partner(adminAuth);
    expect((await admin.get('/me')).body).toMatchObject({ resellerStatus: 'SUSPENDED', licence: { planCode: 'PRO_PARTNER' } });
    expect((await admin.get('/companies')).status).toBe(403);
    expect((await admin.post('/companies').send(builder('hz-blocked'))).status).toBe(403);
    expect((await (await clientFor('hz-one', adminAuth)).get('/projects')).status).toBe(403);
    // The builders are read-only, not gone.
    const owner = await clientFor('hz-one', await authIdOf('hz-one.owner@example.com'));
    expect((await owner.get('/projects')).status).toBe(200);
    expect((await owner.post('/projects').send({ projectName: 'X', projectCode: 'HZ-X', projectType: 'OTHER' })).status).toBe(402);

    expect((await sa.post(`/platform/resellers/${resellerId}/reactivate`).send({})).status).toBe(200);
    expect((await admin.get('/companies')).status).toBe(200);
    expect((await owner.post('/projects').send({ projectName: 'Back', projectCode: 'HZ-B', projectType: 'OTHER' })).status).toBe(201);
  });

  it('Super Admin attaches, moves and detaches companies', async () => {
    const created = await sa.post('/companies').send({
      companyName: 'Direct Builder', slug: 'direct-builder', adminName: 'Direct Owner', email: 'direct.builder@example.com',
      password: 'Password#123', planCode: 'BASIC', billingCycle: 'MONTHLY',
    });
    expect(created.status).toBe(201);
    const companyId = created.body.companyId;
    const admin = await partner(adminAuth);

    expect((await sa.post(`/platform/resellers/${resellerId}/companies`).send({ companyId })).status).toBe(201);
    expect((await admin.get('/companies')).body.data.some((c: { id: string }) => c.id === companyId)).toBe(true);
    expect((await sa.post(`/platform/resellers/${resellerId}/companies`).send({ companyId })).body.error.code).toBe('ALREADY_LINKED');

    const sky = (await sa.get('/platform/resellers?search=Skyline')).body.data[0].id;
    const moved = await sa.post(`/platform/resellers/companies/${companyId}/move`).send({ toResellerId: sky, reason: 'Builder switched partner' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(409); // Skyline is still a trial with 2/2 companies
    expect(moved.body.error.code).toBe('TRIAL_COMPANY_LIMIT');
    expect((await admin.get('/companies')).body.data.some((c: { id: string }) => c.id === companyId)).toBe(true); // rolled back

    const det = await sa.post(`/platform/resellers/companies/${companyId}/detach`).send({ reason: 'Builder went direct' });
    expect(det.status).toBe(200);
    expect((await admin.get('/companies')).body.data.some((c: { id: string }) => c.id === companyId)).toBe(false);
    expect((await sa.post(`/platform/resellers/companies/${companyId}/detach`).send({ reason: 'again' })).body.error.code).toBe('NOT_LINKED');

    const detail = await sa.get(`/platform/resellers/${resellerId}`);
    expect(detail.body.detachedCompanies.some((c: { id: string; reason: string }) => c.id === companyId && c.reason === 'Builder went direct')).toBe(true);
  });
});

describe('Rejection', () => {
  it('a rejected applicant cannot sign in to the portal', async () => {
    const res = await api().post('/api/v1/partners/apply').set('Host', ROOT).send(application('two'));
    expect(res.status).toBe(201);
    expect((await sa.post(`/platform/resellers/${res.body.id}/reject`).send({})).status).toBe(400); // reason required
    expect((await sa.post(`/platform/resellers/${res.body.id}/reject`).send({ reason: 'Incomplete documents' })).status).toBe(200);
    const me = await (await partner(await authIdOf('apply.two@partner.example.com'))).get('/me');
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe('RESELLER_CLOSED');
  });
});

describe('Host and role isolation', () => {
  it('portal tokens do nothing on the platform host, platform tokens nothing on the portal', async () => {
    const metroAdmin = '00000000-0000-4000-8000-300000000001';
    const onPlatform = await api().get('/api/v1/platform/resellers').set('Host', ROOT).set('Authorization', `Bearer ${await tokenFor(metroAdmin)}`);
    expect(onPlatform.status).toBe(403);
    const saOnPortal = await api().get('/api/v1/me').set('Host', PARTNERS).set('Authorization', `Bearer ${await superAdminToken()}`);
    expect(saOnPortal.status).toBe(403);
    expect(saOnPortal.body.error.code).toBe('NOT_A_PARTNER');
    const companyOnPortal = await api().get('/api/v1/me').set('Host', PARTNERS).set('Authorization', `Bearer ${await tokenAs('sunrise', 'OWNER')}`);
    expect(companyOnPortal.status).toBe(403);
    // Platform / company endpoints do not exist on the portal host.
    expect((await api().get('/api/v1/auth/me').set('Host', PARTNERS).set('Authorization', `Bearer ${await superAdminToken()}`)).status).toBe(404);
    expect((await api().get('/api/v1/companies').set('Host', PARTNERS).set('Authorization', `Bearer ${await superAdminToken()}`)).status).toBe(403);
    expect((await api().get('/api/v1/me').set('Host', PARTNERS)).status).toBe(401);
  });

  it('company users cannot use reseller platform endpoints; Support can read but not manage', async () => {
    const owner = await client('sunrise', 'OWNER');
    expect((await owner.get('/platform/resellers')).status).toBe(404);

    const supportAuth = '00000000-0000-4000-8000-400000000001';
    await db.system(async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { companyId: null, key: 'SUPPORT' } });
      const u = await tx.user.create({ data: { email: 'support.staff@example.com', fullName: 'Support Staff', authUserId: supportAuth } });
      await tx.userRole.create({ data: { userId: u.id, roleId: role.id } });
    });
    const support = await client(null, 'X', await tokenFor(supportAuth));
    const list = await support.get('/platform/resellers');
    expect(list.status).toBe(200);
    const id = list.body.data[0].id;
    expect((await support.post(`/platform/resellers/${id}/suspend`).send({ reason: 'Support tries' })).status).toBe(403);
    expect((await support.post('/companies').send({})).status).toBe(403);
  });
});
