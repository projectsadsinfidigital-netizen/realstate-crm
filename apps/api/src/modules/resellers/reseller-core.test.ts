/**
 * Reseller module – Phase 1 (schema, RLS, guard triggers, partner access).
 *
 * Fixtures: reseller A = seeded "metro" (admin + staff), reseller B = "zenith" (created here).
 *   metro  → rc-alpha1, rc-alpha2   (metro staff is assigned rc-alpha2 only)
 *   zenith → rc-beta1
 *   sunrise / greenfield stay direct companies.
 * Real tokens go through the real API (host → company → token → reseller access).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_RESELLER } from '../../../../../prisma/seed.js';
import { db } from '../../shared/db.js';
import { clearAuthCache } from '../../shared/auth-cache.js';
import { runWithScope } from '../../shared/request-scope.js';
import { client, clientFor, seeded, superAdminToken, tokenFor } from '../../test/helpers.js';

type C = Awaited<ReturnType<typeof client>>;

const ids = {
  metro: '',
  metroAdmin: '',
  metroStaff: '',
  zenith: '',
  zenithAdmin: '',
  alpha1: '',
  alpha2: '',
  beta1: '',
};
const auth = {
  metroAdmin: DEMO_RESELLER.users[0]!.authUserId,
  metroStaff: DEMO_RESELLER.users[1]!.authUserId,
  zenithAdmin: randomUUID(),
};
let sa: C;
let s: Awaited<ReturnType<typeof seeded>>;

async function registerCompany(slug: string) {
  const res = await sa.post('/companies').send({
    companyName: `RC ${slug}`,
    slug,
    adminName: `${slug} Owner`,
    email: `${slug}.owner@example.com`,
    password: 'Password#123',
    planCode: 'BASIC',
    billingCycle: 'MONTHLY',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return db.system(async (tx) => {
    const c = await tx.company.findUniqueOrThrow({ where: { slug } });
    if (c.status !== 'ACTIVE') await tx.company.update({ where: { id: c.id }, data: { status: 'ACTIVE' } });
    return c.id;
  });
}

const ownerAuth = (companyId: string) =>
  db.system(async (tx) => {
    const c = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
    return (await tx.user.findUniqueOrThrow({ where: { id: c.ownerUserId! } })).authUserId;
  });

/** Reseller portal context (Phase 2 adds the HTTP routes; Phase 1 tests the database rules). */
const asReseller = <T>(resellerUserId: string, fn: Parameters<typeof db.reseller<T>>[1]) => db.reseller(resellerUserId, fn);

/** A reseller user working inside a company, as the API runs it. */
const asPartnerIn = <T>(resellerUserId: string, companyId: string, fn: Parameters<typeof db.tenant<T>>[1]) =>
  runWithScope({ brokerId: null, resellerUserId }, () => db.tenant(companyId, fn));

async function setResellerStatus(id: string, status: 'ACTIVE' | 'SUSPENDED') {
  await db.platform((tx) =>
    tx.reseller.update({ where: { id }, data: { status, suspendedAt: status === 'SUSPENDED' ? new Date() : null } }),
  );
  clearAuthCache();
}

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
  s = await seeded();
  ids.alpha1 = await registerCompany('rc-alpha1');
  ids.alpha2 = await registerCompany('rc-alpha2');
  ids.beta1 = await registerCompany('rc-beta1');

  await db.system(async (tx) => {
    const metro = await tx.reseller.findUniqueOrThrow({ where: { slug: DEMO_RESELLER.slug }, include: { users: true } });
    ids.metro = metro.id;
    ids.metroAdmin = metro.users.find((u) => u.role === 'RESELLER_ADMIN')!.id;
    ids.metroStaff = metro.users.find((u) => u.role === 'SUB_RESELLER_ADMIN')!.id;

    const plan = await tx.resellerPlan.findUniqueOrThrow({ where: { code: 'STARTER_PARTNER' } });
    const zenith = await tx.reseller.create({
      data: { slug: 'zenith', name: 'Zenith Partners', email: 'zenith@example.com', status: 'ACTIVE' },
    });
    ids.zenith = zenith.id;
    const zAdmin = await tx.resellerUser.create({
      data: { resellerId: zenith.id, authUserId: auth.zenithAdmin, email: 'zenith.admin@example.com', fullName: 'Zenith Admin', role: 'RESELLER_ADMIN' },
    });
    ids.zenithAdmin = zAdmin.id;
    await tx.reseller.update({ where: { id: zenith.id }, data: { ownerResellerUserId: zAdmin.id } });
    await tx.resellerSubscription.create({
      data: {
        resellerId: zenith.id,
        planId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    });

    await tx.resellerAgency.createMany({
      data: [
        { resellerId: ids.metro, companyId: ids.alpha1 },
        { resellerId: ids.metro, companyId: ids.alpha2 },
        { resellerId: ids.zenith, companyId: ids.beta1 },
      ],
    });
    await tx.resellerUserAgency.create({
      data: { resellerUserId: ids.metroStaff, companyId: ids.alpha2, resellerId: ids.metro },
    });
  });
});

afterAll(async () => {
  await db.platform((tx) => tx.reseller.updateMany({ where: { id: { in: [ids.metro, ids.zenith] } }, data: { status: 'ACTIVE', suspendedAt: null } }));
  clearAuthCache();
});

// ------------------------------------------------------------------------------------------------
describe('Partner access through the API (real tokens)', () => {
  const asPartner = async (slug: string, authUserId: string) => clientFor(slug, authUserId);

  it('a reseller admin opens every company of their reseller', async () => {
    for (const slug of ['rc-alpha1', 'rc-alpha2']) {
      const res = await (await asPartner(slug, auth.metroAdmin)).get('/projects');
      expect(res.status, slug).toBe(200);
    }
  });

  it("cannot open another reseller's company or a direct company", async () => {
    for (const slug of ['rc-beta1', 'sunrise', 'greenfield']) {
      const res = await (await asPartner(slug, auth.metroAdmin)).get('/projects');
      expect(res.status, slug).toBe(403);
      expect(res.body.error.code).toBe('PARTNER_NO_ACCESS');
    }
    const z = await (await asPartner('rc-alpha1', auth.zenithAdmin)).get('/projects');
    expect(z.status).toBe(403);
  });

  it('a sub-reseller admin opens only the companies assigned to them', async () => {
    expect((await (await asPartner('rc-alpha2', auth.metroStaff)).get('/projects')).status).toBe(200);
    expect((await (await asPartner('rc-alpha1', auth.metroStaff)).get('/projects')).status).toBe(403);
  });

  it('partner users get admin powers but never owner-only ones', async () => {
    const p = await asPartner('rc-alpha1', auth.metroAdmin);
    const me = await p.get('/auth/me');
    expect(me.status).toBe(200);
    const perms: string[] = me.body.permissions ?? me.body.user?.permissions ?? [];
    expect(perms).toContain('projects:manage');
    expect(perms).not.toContain('roles:manage');
    expect(perms).not.toContain('subscription:manage');
    expect((await p.post('/company/closure-request').send({ reason: 'Partner tries to close' })).status).toBe(403);
    expect(
      (await p.post('/roles').send({ key: 'PARTNER_HACK', name: 'Hack', permissionKeys: ['projects:read'] })).status,
    ).toBe(403);
  });

  it('the partner support account is hidden from, and locked for, the company team', async () => {
    const partnerUser = await db.system((tx) =>
      tx.user.findFirstOrThrow({ where: { companyId: ids.alpha1, resellerUserId: ids.metroAdmin } }),
    );
    const owner = await clientFor('rc-alpha1', await ownerAuth(ids.alpha1));
    const list = await owner.get('/users?pageSize=100');
    expect(list.status).toBe(200);
    expect(list.body.data.some((u: { id: string }) => u.id === partnerUser.id)).toBe(false);
    expect((await owner.patch(`/users/${partnerUser.id}`).send({ status: 'DISABLED' })).status).toBeGreaterThanOrEqual(403);
    // Even straight in the database, the company cannot touch it.
    await expect(
      db.tenant(ids.alpha1, (tx) => tx.user.update({ where: { id: partnerUser.id }, data: { status: 'DISABLED' } })),
    ).rejects.toThrow(/PARTNER_USER_LOCKED/);
    await expect(
      db.tenant(ids.alpha1, (tx) =>
        tx.user.create({ data: { companyId: ids.alpha1, authUserId: randomUUID(), email: 'fake.partner@example.com', fullName: 'Fake', resellerUserId: ids.zenithAdmin } }),
      ),
    ).rejects.toThrow(/PARTNER_USER_LOCKED/);
  });

  it('partner visits are audited', async () => {
    const n = await db.system((tx) =>
      tx.resellerAuditLog.count({ where: { action: 'PARTNER_COMPANY_ACCESS', companyId: ids.alpha1, actorResellerUserId: ids.metroAdmin } }),
    );
    expect(n).toBeGreaterThanOrEqual(1);
  });
});

// ------------------------------------------------------------------------------------------------
describe('RLS inside a company for reseller users (existing tenant policies, extended helper)', () => {
  it('sees the company data only while the reseller may open it', async () => {
    const allowed = await asPartnerIn(ids.metroAdmin, ids.alpha1, (tx) => tx.user.count());
    expect(allowed).toBeGreaterThan(0);
    // A forged context (reseller user + someone else's company) sees nothing at all.
    for (const companyId of [ids.beta1, s.sunrise.id]) {
      const [users, projects, company] = await asPartnerIn(ids.metroAdmin, companyId, async (tx) => [
        await tx.user.count(),
        await tx.project.count(),
        await tx.company.count(),
      ]);
      expect([users, projects, company]).toEqual([0, 0, 0]);
    }
    expect(await asPartnerIn(ids.metroStaff, ids.alpha1, (tx) => tx.user.count())).toBe(0);
  });

  it('a forged context cannot write into a company either', async () => {
    await expect(
      asPartnerIn(ids.metroAdmin, s.sunrise.id, (tx) =>
        tx.project.create({ data: { companyId: s.sunrise.id, projectName: 'Injected', projectCode: 'RC-HACK', projectType: 'OTHER' } }),
      ),
    ).rejects.toThrow(/row-level security|violates/i);
  });
});

// ------------------------------------------------------------------------------------------------
describe('RLS in the reseller portal', () => {
  it('a reseller sees only its own reseller, team and companies', async () => {
    const r = await asReseller(ids.metroAdmin, async (tx) => ({
      resellers: await tx.reseller.findMany({ select: { id: true } }),
      team: await tx.resellerUser.findMany({ select: { resellerId: true } }),
      links: await tx.resellerAgency.findMany({ select: { companyId: true } }),
      companies: await tx.company.findMany({ select: { id: true } }),
      users: await tx.user.count(),
    }));
    expect(r.resellers.map((x) => x.id)).toEqual([ids.metro]);
    expect(r.team.every((u) => u.resellerId === ids.metro)).toBe(true);
    expect(r.links.map((l) => l.companyId).sort()).toEqual([ids.alpha1, ids.alpha2].sort());
    expect(r.companies.map((c) => c.id).sort()).toEqual([ids.alpha1, ids.alpha2].sort());
    expect(r.users).toBe(0); // company tables stay closed in reseller mode
  });

  it('a sub-reseller admin sees only assigned companies and cannot manage the team', async () => {
    const r = await asReseller(ids.metroStaff, async (tx) => ({
      links: await tx.resellerAgency.findMany({ select: { companyId: true } }),
      assignments: await tx.resellerUserAgency.findMany(),
      renamed: (await tx.resellerUser.updateMany({ where: { id: ids.metroAdmin }, data: { fullName: 'Pwned' } })).count,
    }));
    expect(r.links.map((l) => l.companyId)).toEqual([ids.alpha2]);
    expect(r.assignments.every((a) => a.resellerUserId === ids.metroStaff)).toBe(true);
    expect(r.renamed).toBe(0);
  });

  it('no reseller sees another reseller’s rows', async () => {
    const z = await asReseller(ids.zenithAdmin, async (tx) => ({
      resellers: await tx.reseller.count({ where: { id: ids.metro } }),
      users: await tx.resellerUser.count({ where: { resellerId: ids.metro } }),
      links: await tx.resellerAgency.count({ where: { resellerId: ids.metro } }),
      branding: await tx.resellerBranding.count({ where: { resellerId: ids.metro } }),
      sub: await tx.resellerSubscription.count({ where: { resellerId: ids.metro } }),
    }));
    expect(z).toEqual({ resellers: 0, users: 0, links: 0, branding: 0, sub: 0 });
  });

  it('reseller mode cannot link companies or change company rows', async () => {
    await expect(
      asReseller(ids.metroAdmin, (tx) => tx.resellerAgency.create({ data: { resellerId: ids.metro, companyId: s.sunrise.id } })),
    ).rejects.toThrow(/row-level security|violates/i);
    const changed = await asReseller(ids.metroAdmin, (tx) => tx.company.updateMany({ data: { name: 'Pwned' } }));
    expect(changed.count).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Privilege escalation guards', () => {
  it('nobody changes their own reseller role or status', async () => {
    await expect(
      asReseller(ids.metroAdmin, (tx) => tx.resellerUser.update({ where: { id: ids.metroAdmin }, data: { role: 'SUB_RESELLER_ADMIN' } })),
    ).rejects.toThrow(/SELF_ROLE_CHANGE|RESELLER_OWNER_PROTECTED/);
    await expect(
      asReseller(ids.metroAdmin, (tx) => tx.resellerUserAgency.create({ data: { resellerUserId: ids.metroAdmin, companyId: ids.alpha1, resellerId: ids.metro } })),
    ).rejects.toThrow(/SELF_ROLE_CHANGE/);
  });

  it('reseller users cannot be moved to another reseller or login', async () => {
    await expect(
      db.platform((tx) => tx.resellerUser.update({ where: { id: ids.metroStaff }, data: { resellerId: ids.zenith } })),
    ).rejects.toThrow(/RESELLER_ASSIGNMENT_LOCKED|foreign key|violates/i);
  });

  it('the reseller owner stays an active admin', async () => {
    await expect(
      db.platform((tx) => tx.resellerUser.update({ where: { id: ids.metroAdmin }, data: { status: 'DISABLED' } })),
    ).rejects.toThrow(/RESELLER_OWNER_PROTECTED/);
    await expect(
      db.platform((tx) => tx.reseller.update({ where: { id: ids.zenith }, data: { ownerResellerUserId: ids.metroStaff } })),
    ).rejects.toThrow(/same reseller/);
  });

  it('a reseller admin cannot change status, slug, owner or approval of their reseller', async () => {
    for (const data of [{ status: 'ACTIVE' as const, suspendedAt: new Date() }, { slug: 'metro-new' }, { ownerResellerUserId: ids.metroStaff }, { email: 'x@example.com' }]) {
      await expect(asReseller(ids.metroAdmin, (tx) => tx.reseller.update({ where: { id: ids.metro }, data }))).rejects.toThrow(
        /RESELLER_LOCKED/,
      );
    }
    // Plain profile fields are fine.
    const ok = await asReseller(ids.metroAdmin, (tx) => tx.reseller.update({ where: { id: ids.metro }, data: { phone: '+91 98000 00000' } }));
    expect(ok.phone).toBe('+91 98000 00000');
    // The slug is locked even for the platform.
    await expect(db.platform((tx) => tx.reseller.update({ where: { id: ids.metro }, data: { slug: 'metro2' } }))).rejects.toThrow(/RESELLER_LOCKED/);
  });

  it('company and platform users cannot change their own roles (API + database)', async () => {
    const admin = await client('sunrise', 'COMPANY_ADMIN');
    const me = s.userByEmail('sunrise.admin@example.com');
    const role = await db.system((tx) => tx.role.findFirstOrThrow({ where: { companyId: s.sunrise.id, key: 'MANAGER' } }));
    const res = await admin.patch(`/users/${me.id}`).send({ roleIds: [role.id] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SELF_ROLE_CHANGE');
    await expect(
      runWithScope({ brokerId: null, actorUserId: me.id }, () =>
        db.tenant(s.sunrise.id, (tx) => tx.userRole.deleteMany({ where: { userId: me.id } })),
      ),
    ).rejects.toThrow(/SELF_ROLE_CHANGE/);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Suspension and reactivation', () => {
  let invoiceId: string;

  beforeAll(async () => {
    invoiceId = (
      await db.system((tx) =>
        tx.resellerInvoice.create({
          data: {
            resellerId: ids.metro,
            invoiceNumber: `RINV-TEST-${Date.now()}`,
            planName: 'Partner 20',
            billingCycle: 'MONTHLY',
            periodStart: new Date('2026-01-01T00:00:00Z'),
            periodEnd: new Date('2026-02-01T00:00:00Z'),
            includedCompanies: 20,
            billableCompanies: 2,
            extraCompanies: 0,
            baseAmount: '4999.00',
            subtotal: '4999.00',
            gstRate: '18',
            taxAmount: '899.82',
            totalAmount: '5898.82',
            dueDate: new Date('2026-01-08T00:00:00Z'),
          },
        }),
      )
    ).id;
    await setResellerStatus(ids.metro, 'SUSPENDED');
  });

  afterAll(() => setResellerStatus(ids.metro, 'ACTIVE'));

  it('a suspended reseller loses company access (API and database)', async () => {
    const res = await (await clientFor('rc-alpha1', auth.metroAdmin)).get('/projects');
    expect(res.status).toBe(403);
    expect(await asPartnerIn(ids.metroAdmin, ids.alpha1, (tx) => tx.user.count())).toBe(0);
    const portal = await asReseller(ids.metroAdmin, async (tx) => ({
      links: await tx.resellerAgency.count(),
      companies: await tx.company.count(),
    }));
    expect(portal).toEqual({ links: 0, companies: 0 });
  });

  it('keeps read access to its own profile and invoices, but cannot change anything', async () => {
    const r = await asReseller(ids.metroAdmin, async (tx) => ({
      me: await tx.reseller.count(),
      invoices: await tx.resellerInvoice.findMany({ select: { id: true } }),
      edited: (await tx.reseller.updateMany({ data: { phone: '1' } })).count,
    }));
    expect(r.me).toBe(1);
    expect(r.invoices.map((i) => i.id)).toContain(invoiceId);
    expect(r.edited).toBe(0);
  });

  it('its companies become read-only, not deleted', async () => {
    const owner = await clientFor('rc-alpha1', await ownerAuth(ids.alpha1));
    expect((await owner.get('/projects')).status).toBe(200);
    const write = await owner.post('/projects').send({ projectName: 'Blocked', projectCode: 'RC-BLK', projectType: 'OTHER' });
    expect(write.status).toBe(402);
    expect(write.body.error.code).toBe('SUBSCRIPTION_INACTIVE');
    // A direct company is unaffected.
    expect((await (await client('sunrise', 'COMPANY_ADMIN')).get('/projects')).status).toBe(200);
  });

  it('reactivation restores access', async () => {
    await setResellerStatus(ids.metro, 'ACTIVE');
    expect((await (await clientFor('rc-alpha1', auth.metroAdmin)).get('/projects')).status).toBe(200);
    expect(await asPartnerIn(ids.metroAdmin, ids.alpha1, (tx) => tx.user.count())).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Company links', () => {
  it('a company has one current reseller; moving = detach + new link; detach drops assignments', async () => {
    await expect(
      db.platform((tx) => tx.resellerAgency.create({ data: { resellerId: ids.zenith, companyId: ids.alpha2 } })),
    ).rejects.toThrow(/Unique|unique/);
    await expect(
      db.platform((tx) => tx.resellerAgency.updateMany({ where: { companyId: ids.alpha2, detachedAt: null }, data: { resellerId: ids.zenith } })),
    ).rejects.toThrow(/RESELLER_LINK_LOCKED/);

    await db.platform((tx) => tx.resellerAgency.updateMany({ where: { companyId: ids.alpha2, detachedAt: null }, data: { detachedAt: new Date(), detachedReason: 'move' } }));
    expect(await db.system((tx) => tx.resellerUserAgency.count({ where: { companyId: ids.alpha2 } }))).toBe(0);
    await db.platform((tx) => tx.resellerAgency.create({ data: { resellerId: ids.zenith, companyId: ids.alpha2 } }));
    expect(await asPartnerIn(ids.zenithAdmin, ids.alpha2, (tx) => tx.user.count())).toBeGreaterThan(0);
    expect(await asPartnerIn(ids.metroAdmin, ids.alpha2, (tx) => tx.user.count())).toBe(0);
    expect(await db.system((tx) => tx.resellerAgency.count({ where: { companyId: ids.alpha2 } }))).toBe(2); // history kept
  });

  it('links cannot be deleted by the application', async () => {
    await expect(db.platform((tx) => tx.resellerAgency.deleteMany({ where: { companyId: ids.alpha1 } }))).rejects.toThrow(/permission denied/i);
  });

  it('archived companies and inactive resellers cannot get links; trial accounts are capped', async () => {
    const mk = (slug: string, status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE') =>
      db.system((tx) => tx.company.create({ data: { name: slug, slug, status } }));
    const archived = await mk('rc-archived', 'ARCHIVED');
    await expect(db.platform((tx) => tx.resellerAgency.create({ data: { resellerId: ids.zenith, companyId: archived.id } }))).rejects.toThrow(
      /COMPANY_ARCHIVED/,
    );

    const plan = await db.system((tx) => tx.resellerPlan.findUniqueOrThrow({ where: { code: 'PARTNER_20' } }));
    const trial = await db.system(async (tx) => {
      const r = await tx.reseller.create({ data: { slug: 'trial-partner', name: 'Trial', email: 'trial@example.com', status: 'ACTIVE' } });
      await tx.resellerSubscription.create({
        data: { resellerId: r.id, planId: plan.id, status: 'TRIAL', currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86_400_000) },
      });
      return r;
    });
    const t1 = await mk('rc-trial1');
    const t2 = await mk('rc-trial2');
    const t3 = await mk('rc-trial3');
    await db.platform((tx) => tx.resellerAgency.createMany({ data: [t1, t2].map((c) => ({ resellerId: trial.id, companyId: c.id })) }));
    await expect(db.platform((tx) => tx.resellerAgency.create({ data: { resellerId: trial.id, companyId: t3.id } }))).rejects.toThrow(
      /TRIAL_COMPANY_LIMIT/,
    );

    const pending = await db.system((tx) => tx.reseller.create({ data: { slug: 'pending-partner', name: 'Pending', email: 'pending@example.com' } }));
    await expect(db.platform((tx) => tx.resellerAgency.create({ data: { resellerId: pending.id, companyId: t3.id } }))).rejects.toThrow(
      /RESELLER_NOT_ACTIVE/,
    );
  });
});

// ------------------------------------------------------------------------------------------------
describe('Domains', () => {
  it('verification fields can only be set by the server', async () => {
    const d = await asReseller(ids.metroAdmin, (tx) =>
      tx.resellerDomain.create({
        data: { resellerId: ids.metro, hostname: 'crm.metro-partners.in', status: 'VERIFIED', verifiedAt: new Date(), verificationToken: 'mine' },
      }),
    );
    expect(d).toMatchObject({ status: 'PENDING', verifiedAt: null });
    expect(d.verificationToken).not.toBe('mine');
    expect(d.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
    await expect(
      asReseller(ids.metroAdmin, (tx) => tx.resellerDomain.update({ where: { id: d.id }, data: { verifiedAt: new Date() } })),
    ).rejects.toThrow(/DOMAIN_VERIFICATION_SERVER_ONLY/);
    await expect(
      db.platform((tx) => tx.resellerDomain.update({ where: { id: d.id }, data: { status: 'VERIFIED' } })),
    ).rejects.toThrow(/DOMAIN_VERIFICATION_SERVER_ONLY/);
    const v = await db.system((tx) => tx.resellerDomain.update({ where: { id: d.id }, data: { status: 'VERIFIED', verifiedAt: new Date(), expiresAt: null } }));
    expect(v.status).toBe('VERIFIED');
  });

  it('a host name belongs to only one tenant', async () => {
    await expect(
      db.system((tx) => tx.domain.create({ data: { companyId: s.sunrise.id, hostname: 'crm.metro-partners.in', type: 'CUSTOM' } })),
    ).rejects.toThrow(/HOSTNAME_TAKEN/);
    await db.system((tx) => tx.domain.create({ data: { companyId: s.sunrise.id, hostname: 'crm.sunrise-rc.in', type: 'CUSTOM' } }));
    await expect(
      asReseller(ids.zenithAdmin, (tx) => tx.resellerDomain.create({ data: { resellerId: ids.zenith, hostname: 'crm.sunrise-rc.in' } })),
    ).rejects.toThrow(/HOSTNAME_TAKEN/);
    await expect(
      asReseller(ids.zenithAdmin, (tx) => tx.resellerDomain.create({ data: { resellerId: ids.zenith, hostname: 'crm.metro-partners.in' } })),
    ).rejects.toThrow(/Unique|unique/);
  });

  it('an unverified claim expires after 72 hours and can then be taken (squatting protection)', async () => {
    const squat = await db.system((tx) =>
      tx.resellerDomain.create({ data: { resellerId: ids.zenith, hostname: 'portal.squat.in', expiresAt: new Date(Date.now() - 60_000) } }),
    );
    const claimed = await asReseller(ids.metroAdmin, (tx) => tx.resellerDomain.create({ data: { resellerId: ids.metro, hostname: 'portal.squat.in' } }));
    expect(claimed.resellerId).toBe(ids.metro);
    expect(await db.system((tx) => tx.resellerDomain.count({ where: { id: squat.id } }))).toBe(0);
  });

  it('sub-reseller admins cannot add domains', async () => {
    await expect(
      asReseller(ids.metroStaff, (tx) => tx.resellerDomain.create({ data: { resellerId: ids.metro, hostname: 'staff.metro.in' } })),
    ).rejects.toThrow(/row-level security|violates/i);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Invoices and payments', () => {
  let inv: { id: string; periodStart: Date };

  beforeAll(async () => {
    inv = await db.system((tx) =>
      tx.resellerInvoice.create({
        data: {
          resellerId: ids.zenith,
          invoiceNumber: `RINV-Z-${Date.now()}`,
          planName: 'Starter Partner',
          billingCycle: 'MONTHLY',
          periodStart: new Date('2026-03-01T00:00:00Z'),
          periodEnd: new Date('2026-04-01T00:00:00Z'),
          includedCompanies: 5,
          billableCompanies: 1,
          extraCompanies: 0,
          baseAmount: '1999.00',
          subtotal: '1999.00',
          gstRate: '18',
          taxAmount: '359.82',
          totalAmount: '2358.82',
          dueDate: new Date('2026-03-08T00:00:00Z'),
        },
      }),
    );
  });

  it('amounts are consistent (check constraints)', async () => {
    await expect(
      db.system((tx) =>
        tx.resellerInvoice.create({
          data: {
            resellerId: ids.zenith, invoiceNumber: `RINV-BAD-${Date.now()}`, planName: 'x', billingCycle: 'MONTHLY',
            periodStart: new Date('2026-05-01T00:00:00Z'), periodEnd: new Date('2026-06-01T00:00:00Z'),
            includedCompanies: 5, billableCompanies: 1, extraCompanies: 0, baseAmount: '100', subtotal: '100', taxAmount: '18', totalAmount: '100',
            dueDate: new Date('2026-05-08T00:00:00Z'),
          },
        }),
      ),
    ).rejects.toThrow(/amounts_chk|check constraint/i);
  });

  it('one invoice per reseller per billing period', async () => {
    await expect(
      db.system((tx) =>
        tx.resellerInvoice.create({
          data: {
            resellerId: ids.zenith, invoiceNumber: `RINV-DUP-${Date.now()}`, planName: 'x', billingCycle: 'MONTHLY',
            periodStart: inv.periodStart, periodEnd: new Date('2026-04-01T00:00:00Z'),
            includedCompanies: 5, billableCompanies: 1, extraCompanies: 0, baseAmount: '1', subtotal: '1', totalAmount: '1',
            dueDate: new Date('2026-03-08T00:00:00Z'),
          },
        }),
      ),
    ).rejects.toThrow(/Unique|unique/);
  });

  it('issued amounts never change; invoices are never deleted', async () => {
    await expect(db.system((tx) => tx.resellerInvoice.update({ where: { id: inv.id }, data: { baseAmount: '1.00', subtotal: '1.00', taxAmount: '0', totalAmount: '1.00' } }))).rejects.toThrow(
      /INVOICE_LOCKED/,
    );
    await expect(db.system((tx) => tx.resellerInvoice.delete({ where: { id: inv.id } }))).rejects.toThrow(/permission denied|INVOICE_LOCKED/i);
  });

  it('payments are append-only, a UTR is used once, and paid invoices cannot be voided', async () => {
    const pay = (key: string, reference: string, amount = '1000.00') =>
      db.system((tx) =>
        tx.resellerPayment.create({
          data: { resellerId: ids.zenith, invoiceId: inv.id, amount, method: 'UPI', reference, idempotencyKey: key, paidOn: new Date('2026-03-05') },
        }),
      );
    const p = await pay(`idem-${randomUUID()}`, 'UTR123456789');
    await expect(pay(`idem-${randomUUID()}`, ' utr 123456789 ')).rejects.toThrow(/Unique|unique/);
    await expect(pay(p.idempotencyKey, 'UTR999999999')).rejects.toThrow(/Unique|unique/);
    await expect(db.system((tx) => tx.resellerPayment.update({ where: { id: p.id }, data: { amount: '1.00' } }))).rejects.toThrow(/permission denied|APPEND_ONLY/i);
    await expect(db.system((tx) => tx.resellerPayment.delete({ where: { id: p.id } }))).rejects.toThrow(/permission denied|APPEND_ONLY/i);

    await db.system((tx) => tx.resellerInvoice.update({ where: { id: inv.id }, data: { amountPaid: '1000.00', status: 'PARTIALLY_PAID' } }));
    await expect(db.system((tx) => tx.resellerInvoice.update({ where: { id: inv.id }, data: { amountPaid: '500.00' } }))).rejects.toThrow(/INVOICE_LOCKED/);
    await expect(db.system((tx) => tx.resellerInvoice.update({ where: { id: inv.id }, data: { status: 'VOID' } }))).rejects.toThrow(/INVOICE_LOCKED/);
    await expect(db.system((tx) => tx.resellerInvoice.update({ where: { id: inv.id }, data: { amountPaid: '9999.00' } }))).rejects.toThrow(/amounts_chk|check constraint/i);
  });

  it('the audit log is append-only', async () => {
    const log = await db.system((tx) => tx.resellerAuditLog.create({ data: { resellerId: ids.zenith, actorType: 'SYSTEM', action: 'TEST', entityType: 'Test' } }));
    await expect(db.system((tx) => tx.resellerAuditLog.update({ where: { id: log.id }, data: { action: 'X' } }))).rejects.toThrow(/permission denied|APPEND_ONLY/i);
    await expect(db.system((tx) => tx.resellerAuditLog.delete({ where: { id: log.id } }))).rejects.toThrow(/permission denied|APPEND_ONLY/i);
  });

  it('resellers cannot record payments or invoices themselves', async () => {
    await expect(
      asReseller(ids.zenithAdmin, (tx) =>
        tx.resellerPayment.create({ data: { resellerId: ids.zenith, invoiceId: inv.id, amount: '1358.82', method: 'UPI', reference: 'SELFPAID001', idempotencyKey: randomUUID(), paidOn: new Date() } }),
      ),
    ).rejects.toThrow(/row-level security|violates/i);
  });
});

// ------------------------------------------------------------------------------------------------
describe('KYC documents', () => {
  it('the platform reviews; resellers cannot approve their own documents', async () => {
    const doc = await asReseller(ids.metroAdmin, (tx) =>
      tx.resellerDocument.create({
        data: {
          resellerId: ids.metro, docType: 'GST_CERTIFICATE', title: 'GST', bucket: 'reseller-assets',
          objectKey: `${ids.metro}/kyc/gst.pdf`, originalName: 'gst.pdf', mimeType: 'application/pdf', sizeBytes: 1000,
          status: 'APPROVED',
        },
      }),
    );
    expect(doc.status).toBe('PENDING');
    await expect(asReseller(ids.metroAdmin, (tx) => tx.resellerDocument.update({ where: { id: doc.id }, data: { status: 'APPROVED' } }))).rejects.toThrow(
      /DOCUMENT_REVIEW_LOCKED/,
    );
    const ok = await db.platform((tx) => tx.resellerDocument.update({ where: { id: doc.id }, data: { status: 'APPROVED', reviewedAt: new Date() } }));
    expect(ok.status).toBe('APPROVED');
  });

  it('object keys must start with the owner id', async () => {
    await expect(
      asReseller(ids.metroAdmin, (tx) =>
        tx.resellerDocument.create({
          data: { resellerId: ids.metro, docType: 'PAN_CARD', title: 'PAN', bucket: 'reseller-assets', objectKey: `${ids.zenith}/pan.pdf`, originalName: 'pan.pdf', mimeType: 'application/pdf', sizeBytes: 10 },
        }),
      ),
    ).rejects.toThrow(/key_chk|check constraint/i);
  });

  it('agency documents: the company and its reseller see them, nobody else', async () => {
    const doc = await asReseller(ids.metroAdmin, (tx) =>
      tx.agencyDocument.create({
        data: {
          companyId: ids.alpha1, resellerId: ids.metro, docType: 'AGREEMENT', title: 'Partner agreement', bucket: 'agency-documents',
          objectKey: `${ids.alpha1}/agreement.pdf`, originalName: 'agreement.pdf', mimeType: 'application/pdf', sizeBytes: 2000,
          uploadedByResellerUserId: ids.metroAdmin,
        },
      }),
    );
    expect(await db.tenant(ids.alpha1, (tx) => tx.agencyDocument.count({ where: { id: doc.id } }))).toBe(1);
    expect(await db.tenant(s.sunrise.id, (tx) => tx.agencyDocument.count({ where: { id: doc.id } }))).toBe(0);
    expect(await asReseller(ids.zenithAdmin, (tx) => tx.agencyDocument.count({ where: { id: doc.id } }))).toBe(0);
    expect(await asReseller(ids.metroStaff, (tx) => tx.agencyDocument.count({ where: { id: doc.id } }))).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Roles from the database only', () => {
  it('a token for an unknown auth user gets nothing anywhere', async () => {
    const t = await tokenFor(randomUUID());
    const c = await client('rc-alpha1', 'X', t);
    expect((await c.get('/projects')).status).toBe(403);
  });

  it('the platform has Finance and Support roles with limited permissions', async () => {
    const roles = await db.system((tx) =>
      tx.role.findMany({ where: { companyId: null, key: { in: ['FINANCE', 'SUPPORT'] } }, include: { permissions: { include: { permission: true } } } }),
    );
    const keys = Object.fromEntries(roles.map((r) => [r.key, r.permissions.map((p) => p.permission.key)]));
    expect(keys.FINANCE).toContain('platform:reseller_billing:manage');
    expect(keys.FINANCE).not.toContain('platform:resellers:manage');
    expect(keys.SUPPORT).not.toContain('platform:reseller_billing:manage');
    expect(keys.SUPPORT).not.toContain('platform:companies:manage');
  });
});
