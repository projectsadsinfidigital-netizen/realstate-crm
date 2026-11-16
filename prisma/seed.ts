/**
 * Development seed – idempotent, safe to run repeatedly.
 *
 *   npm run db:seed
 *
 * Creates: permission catalogue, SUPER_ADMIN role + user, the three plans, and two
 * demo companies ("sunrise", "greenfield") with their own roles, users, subscription,
 * projects, inventory and customers – used for tenant-isolation testing.
 *
 * Supabase Auth users: when SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
 * SEED_DEMO_PASSWORD are set, every demo user is created (or found) in Supabase Auth
 * and linked by id. Otherwise fixed placeholder ids are used (fine for automated tests,
 * but nobody can sign in until you re-run the seed with those variables).
 */
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  COMPANY_ROLE_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_LABELS,
  type CompanyRoleKey,
} from '@rems/shared-types';
import { Prisma, PrismaClient } from '../apps/api/src/generated/prisma/client.js';

// ------------------------------------------------------------------ demo data

export const DEMO_SUPER_ADMIN = {
  email: 'superadmin@example.com',
  fullName: 'Platform Super Admin',
  authUserId: '00000000-0000-4000-8000-000000000001',
};

interface DemoUser {
  role: CompanyRoleKey;
  email: string;
  fullName: string;
  authUserId: string;
}

export interface DemoCompany {
  slug: string;
  name: string;
  city: string;
  users: DemoUser[];
}

function demoUsers(slug: string, prefix: string): DemoUser[] {
  const names: Record<CompanyRoleKey, string> = {
    OWNER: 'Owner',
    COMPANY_ADMIN: 'Admin',
    MANAGER: 'Manager',
    BROKER: 'Broker',
    ASSISTANT: 'Assistant',
    ACCOUNTANT: 'Accountant',
    CUSTOMER: 'Customer',
  };
  // Fixed order: placeholder auth ids are derived from the position (OWNER was added last).
  const order: CompanyRoleKey[] = ['COMPANY_ADMIN', 'MANAGER', 'BROKER', 'ASSISTANT', 'ACCOUNTANT', 'CUSTOMER', 'OWNER'];
  return order.map((role, i) => ({
    role,
    email: `${slug}.${role.toLowerCase().replace('company_', '')}@example.com`,
    fullName: `${slug[0]!.toUpperCase()}${slug.slice(1)} ${names[role]}`,
    authUserId: `00000000-0000-4000-8000-${prefix}${String(i + 1).padStart(10, '0')}`,
  }));
}

export const DEMO_COMPANIES: DemoCompany[] = [
  { slug: 'sunrise', name: 'Sunrise Developers', city: 'Pune', users: demoUsers('sunrise', '10') },
  { slug: 'greenfield', name: 'Greenfield Estates', city: 'Nagpur', users: demoUsers('greenfield', '20') },
];

/** Advertised plan prices (INR). Limits are intentionally left unset (null) until the Super Admin configures them. */
const PLANS = [
  { code: 'BASIC', name: 'Basic', monthlyPrice: '9999.00', annualPrice: '99990.00', sortOrder: 1 },
  { code: 'COMMERCIAL', name: 'Commercial', monthlyPrice: '15999.00', annualPrice: '159990.00', sortOrder: 2 },
  { code: 'ENTERPRISE', name: 'Enterprise', monthlyPrice: '21999.00', annualPrice: '219990.00', sortOrder: 3 },
];

// ------------------------------------------------------------------ Supabase Auth linking

interface AuthLinker {
  resolve(email: string, fallbackId: string): Promise<string>;
}

function supabaseAuthLinker(): AuthLinker | null {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!url || !key || !password) return null;
  if (password.length < 8) throw new Error('SEED_DEMO_PASSWORD must be at least 8 characters.');

  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  let existing: Map<string, string> | null = null;

  async function loadExisting() {
    existing = new Map();
    for (let page = 1; page < 50; page++) {
      const res = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=200`, { headers });
      if (!res.ok) throw new Error(`Supabase admin list users failed: ${res.status} ${await res.text()}`);
      const body = (await res.json()) as { users: { id: string; email?: string }[] };
      for (const u of body.users) if (u.email) existing.set(u.email.toLowerCase(), u.id);
      if (body.users.length < 200) break;
    }
  }

  return {
    async resolve(email) {
      if (!existing) await loadExisting();
      const found = existing!.get(email);
      if (found) return found;
      const res = await fetch(`${url}/auth/v1/admin/users`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email, password, email_confirm: true }),
      });
      if (!res.ok) throw new Error(`Supabase create user ${email} failed: ${res.status} ${await res.text()}`);
      const user = (await res.json()) as { id: string };
      existing!.set(email, user.id);
      return user.id;
    },
  };
}

// ------------------------------------------------------------------ owner

/**
 * Makes `userId` the company owner (OWNER role only). A previous owner – e.g. the first
 * Company Admin picked by the roles migration – goes back to being Company Admin.
 * Order matters: database triggers only allow the OWNER role on companies.owner_user_id.
 */
async function ensureOwner(prisma: PrismaClient, companyId: string, userId: string, roleIds: Map<string, string>) {
  const ownerRoleId = roleIds.get('OWNER')!;
  const current = (await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).ownerUserId;
  if (current !== userId) {
    await prisma.userRole.deleteMany({ where: { userId, roleId: { not: ownerRoleId } } });
    await prisma.company.update({ where: { id: companyId }, data: { ownerUserId: userId } });
    if (current) {
      await prisma.userRole.deleteMany({ where: { userId: current, roleId: ownerRoleId } });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: current, roleId: roleIds.get('COMPANY_ADMIN')! } },
        create: { userId: current, roleId: roleIds.get('COMPANY_ADMIN')! },
        update: {},
      });
    }
  }
}

// ------------------------------------------------------------------ seed

const addMonths = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export async function runSeed(prisma: PrismaClient, opts: { log?: boolean } = {}) {
  const log = opts.log ? console.log : () => {};
  const linker = supabaseAuthLinker();
  const authId = (email: string, fallback: string) => (linker ? linker.resolve(email, fallback) : fallback);
  log(linker ? 'Linking demo users to Supabase Auth.' : 'Supabase admin env not set: using placeholder auth ids.');

  // Permissions
  for (const p of PERMISSION_CATALOG) {
    await prisma.permission.upsert({
      where: { key: p.key },
      create: { key: p.key, module: p.module, scope: p.scope, description: p.description },
      update: { module: p.module, scope: p.scope, description: p.description },
    });
  }
  const permissionIds = new Map((await prisma.permission.findMany()).map((p) => [p.key, p.id]));

  async function syncRolePermissions(roleId: string, keys: string[]) {
    await prisma.rolePermission.deleteMany({ where: { roleId } });
    await prisma.rolePermission.createMany({
      data: keys.map((k) => ({ roleId, permissionId: permissionIds.get(k)! })),
    });
  }

  // Platform role + Super Admin
  const superRole =
    (await prisma.role.findFirst({ where: { companyId: null, key: 'SUPER_ADMIN' } })) ??
    (await prisma.role.create({
      data: { key: 'SUPER_ADMIN', name: ROLE_LABELS.SUPER_ADMIN, scope: 'PLATFORM', isSystem: true },
    }));
  await syncRolePermissions(superRole.id, DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN);

  const superAuthId = await authId(DEMO_SUPER_ADMIN.email, DEMO_SUPER_ADMIN.authUserId);
  const existingSuper = await prisma.user.findFirst({ where: { companyId: null, email: DEMO_SUPER_ADMIN.email } });
  const superUser = existingSuper
    ? await prisma.user.update({ where: { id: existingSuper.id }, data: { authUserId: superAuthId } })
    : await prisma.user.create({
        data: { email: DEMO_SUPER_ADMIN.email, fullName: DEMO_SUPER_ADMIN.fullName, authUserId: superAuthId },
      });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: superUser.id, roleId: superRole.id } },
    create: { userId: superUser.id, roleId: superRole.id },
    update: {},
  });

  // Platform settings – agreed starting values (only written if missing; the Super Admin edits them later).
  const SETTINGS: Record<string, Prisma.InputJsonValue> = {
    trialDays: 14,
    graceDays: 7,
    gstEnabled: true,
    gstRatePercent: '18',
    gstInclusive: false,
    sellerName: '',
    sellerGstin: '',
    sellerAddress: '',
  };
  for (const [key, value] of Object.entries(SETTINGS)) {
    await prisma.platformSetting.upsert({ where: { key }, create: { key, value }, update: {} });
  }

  // Plans
  const plans = new Map<string, string>();
  for (const p of PLANS) {
    const plan = await prisma.plan.upsert({
      where: { code: p.code },
      create: { ...p, monthlyPrice: new Prisma.Decimal(p.monthlyPrice), annualPrice: new Prisma.Decimal(p.annualPrice) },
      update: {},
    });
    plans.set(p.code, plan.id);
  }

  const now = new Date();
  for (const [index, demo] of DEMO_COMPANIES.entries()) {
    const company = await prisma.company.upsert({
      where: { slug: demo.slug },
      create: { slug: demo.slug, name: demo.name, city: demo.city, state: 'Maharashtra', status: 'ACTIVE' },
      update: {},
    });

    // Roles
    const roleIds = new Map<string, string>();
    for (const key of COMPANY_ROLE_KEYS) {
      const role = await prisma.role.upsert({
        where: { companyId_key: { companyId: company.id, key } },
        create: { companyId: company.id, key, name: ROLE_LABELS[key], scope: 'COMPANY', isSystem: true },
        update: {},
      });
      await syncRolePermissions(role.id, DEFAULT_ROLE_PERMISSIONS[key]);
      roleIds.set(key, role.id);
    }

    // Users
    const userIds = new Map<CompanyRoleKey, string>();
    for (const u of demo.users) {
      const authUserId = await authId(u.email, u.authUserId);
      const user = await prisma.user.upsert({
        where: { companyId_email: { companyId: company.id, email: u.email } },
        create: { companyId: company.id, email: u.email, fullName: u.fullName, authUserId },
        update: { authUserId },
      });
      if (u.role === 'OWNER') await ensureOwner(prisma, company.id, user.id, roleIds);
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: roleIds.get(u.role)! } },
        create: { userId: user.id, roleId: roleIds.get(u.role)! },
        update: {},
      });
      userIds.set(u.role, user.id);
    }

    // Broker levels P1–P3; only P1 has a known rate (2 % direct on collected money). P2/P3 stay unconfigured.
    const levelIds = new Map<string, string>();
    for (const [lc, rank] of [['P1', 1], ['P2', 2], ['P3', 3]] as const) {
      const level = await prisma.commissionLevel.upsert({
        where: { companyId_code: { companyId: company.id, code: lc } },
        create: { companyId: company.id, code: lc, name: lc, rank },
        update: {},
      });
      levelIds.set(lc, level.id);
    }
    if (!(await prisma.commissionRule.count({ where: { companyId: company.id, levelId: levelIds.get('P1')! } }))) {
      await prisma.commissionRule.create({
        data: {
          companyId: company.id,
          levelId: levelIds.get('P1')!,
          directRate: new Prisma.Decimal('2'),
          basis: 'COLLECTED_AMOUNT',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        },
      });
    }
    // Broker profile for the demo broker user.
    const brokerUserId = userIds.get('BROKER')!;
    const code3 = demo.slug.slice(0, 3).toUpperCase();
    await prisma.brokerProfile.upsert({
      where: { userId_companyId: { userId: brokerUserId, companyId: company.id } },
      create: {
        companyId: company.id,
        userId: brokerUserId,
        brokerCode: 'BRK-0001',
        referralCode: `${code3}10001`,
        levelId: levelIds.get('P1')!,
        joiningDate: new Date('2026-01-01T00:00:00.000Z'),
      },
      update: {},
    });
    await prisma.companyCounter.upsert({
      where: { companyId_key: { companyId: company.id, key: 'broker' } },
      create: { companyId: company.id, key: 'broker', value: 1 },
      update: {},
    });

    // Subscription: sunrise = active monthly Commercial, greenfield = trial on Basic.
    if (!(await prisma.subscription.findFirst({ where: { companyId: company.id } }))) {
      const isTrial = index === 1;
      await prisma.subscription.create({
        data: {
          companyId: company.id,
          planId: plans.get(isTrial ? 'BASIC' : 'COMMERCIAL')!,
          status: isTrial ? 'TRIAL' : 'ACTIVE',
          billingCycle: 'MONTHLY',
          priceSnapshot: new Prisma.Decimal(isTrial ? '9999.00' : '15999.00'),
          currentPeriodStart: now,
          currentPeriodEnd: isTrial ? addDays(now, 30) : addMonths(now, 1),
          trialEndsAt: isTrial ? addDays(now, 30) : null,
        },
      });
    }

    // Inventory
    const code = demo.slug.slice(0, 3).toUpperCase();
    const project = await prisma.project.upsert({
      where: { companyId_projectCode: { companyId: company.id, projectCode: `${code}-P1` } },
      create: {
        companyId: company.id,
        projectCode: `${code}-P1`,
        projectName: index === 0 ? 'Sunrise Meadows' : 'Greenfield Heights',
        projectType: index === 0 ? 'PLOTTED_DEVELOPMENT' : 'RESIDENTIAL',
        city: demo.city,
        state: 'Maharashtra',
        status: 'ACTIVE',
      },
      update: {},
    });

    // The demo broker sells the demo project.
    const brokerProfile = await prisma.brokerProfile.findUniqueOrThrow({
      where: { userId_companyId: { userId: brokerUserId, companyId: company.id } },
    });
    await prisma.brokerProject.upsert({
      where: { brokerId_projectId: { brokerId: brokerProfile.id, projectId: project.id } },
      create: { companyId: company.id, brokerId: brokerProfile.id, projectId: project.id },
      update: {},
    });

    if (index === 0) {
      const layout = await prisma.layout.upsert({
        where: { companyId_projectId_layoutCode: { companyId: company.id, projectId: project.id, layoutCode: 'A' } },
        create: { companyId: company.id, projectId: project.id, layoutName: 'Phase A', layoutCode: 'A', totalPlots: 3 },
        update: {},
      });
      for (const [n, area, rate] of [
        ['1', '1200', '2500'],
        ['2', '1500', '2500'],
        ['3', '1800', '2400'],
      ] as const) {
        const a = new Prisma.Decimal(area);
        const r = new Prisma.Decimal(rate);
        await prisma.property.upsert({
          where: { companyId_propertyCode: { companyId: company.id, propertyCode: `${code}-A-${n}` } },
          create: {
            companyId: company.id,
            projectId: project.id,
            layoutId: layout.id,
            propertyCode: `${code}-A-${n}`,
            propertyType: 'PLOT',
            plotNumber: n,
            area: a,
            areaUnit: 'SQFT',
            rateUnit: 'SQFT',
            ratePerUnit: r,
            totalPrice: a.mul(r).toDecimalPlaces(2),
          },
          update: {},
        });
      }
    } else {
      for (const [unit, floor, area, rate] of [
        ['101', 1, '950', '5200'],
        ['102', 1, '1100', '5200'],
      ] as const) {
        const a = new Prisma.Decimal(area);
        const r = new Prisma.Decimal(rate);
        await prisma.property.upsert({
          where: { companyId_propertyCode: { companyId: company.id, propertyCode: `${code}-T1-${unit}` } },
          create: {
            companyId: company.id,
            projectId: project.id,
            propertyCode: `${code}-T1-${unit}`,
            propertyType: 'FLAT',
            unitNumber: unit,
            block: 'Tower 1',
            floorNumber: floor,
            area: a,
            carpetArea: a,
            areaUnit: 'SQFT',
            rateUnit: 'SQFT',
            ratePerUnit: r,
            totalPrice: a.mul(r).toDecimalPlaces(2),
          },
          update: {},
        });
      }
    }

    await prisma.customer.upsert({
      where: { companyId_customerCode: { companyId: company.id, customerCode: `${code}-C0001` } },
      create: {
        companyId: company.id,
        customerCode: `${code}-C0001`,
        userId: userIds.get('CUSTOMER')!,
        fullName: demo.users.find((u) => u.role === 'CUSTOMER')!.fullName,
        mobile: index === 0 ? '9800000001' : '9800000002',
        email: demo.users.find((u) => u.role === 'CUSTOMER')!.email,
        city: demo.city,
      },
      update: {},
    });

    log(`Seeded company "${demo.name}" (${demo.slug}).`);
  }
}

// ------------------------------------------------------------------ CLI entry

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* use real env */
  }
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set DIRECT_URL (or DATABASE_URL) before seeding.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  runSeed(prisma, { log: true })
    .then(() => console.log('Seed complete.'))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
