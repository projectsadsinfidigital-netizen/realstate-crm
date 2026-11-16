/**
 * Database-level tenant isolation. These tests deliberately omit `where: { companyId }`
 * to prove that Row Level Security alone keeps companies apart.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { db } from '../shared/db.js';
import { seeded } from './helpers.js';

let A: { id: string };
let B: { id: string };
let bProjectId: string;
let aProjectId: string;

beforeAll(async () => {
  const s = await seeded();
  A = s.sunrise;
  B = s.greenfield;
  aProjectId = s.projects.find((p) => p.companyId === A.id)!.id;
  bProjectId = s.projects.find((p) => p.companyId === B.id)!.id;
});

describe('RLS: role switch and context', () => {
  it('runs tenant queries as the restricted app_api role', async () => {
    const [row] = await db.tenant(A.id, (tx) => tx.$queryRaw<{ current_user: string }[]>`SELECT current_user`);
    expect(row!.current_user).toBe('app_api');
  });

  it('context does not leak between transactions', async () => {
    const a = await db.tenant(A.id, (tx) => tx.project.findMany());
    const b = await db.tenant(B.id, (tx) => tx.project.findMany());
    expect(a.every((p) => p.companyId === A.id)).toBe(true);
    expect(b.every((p) => p.companyId === B.id)).toBe(true);
  });

  it('app_api with no access mode sees nothing', async () => {
    const count = await db.system(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.access_mode', '', true)`;
      return tx.project.count();
    });
    expect(count).toBe(0);
  });
});

describe('RLS: reads are scoped without a where clause', () => {
  const tables = ['project', 'property', 'layout', 'customer', 'user', 'role', 'subscription'] as const;

  for (const model of tables) {
    it(`${model}: tenant A sees only its own rows`, async () => {
      const rows = await db.tenant(A.id, (tx) =>
        (tx[model] as unknown as { findMany(): Promise<{ companyId: string | null }[]> }).findMany(),
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.companyId === A.id)).toBe(true);
    });
  }

  it('platform users and platform roles are invisible in tenant mode', async () => {
    const [users, roles] = await db.tenant(A.id, async (tx) => [
      await tx.user.count({ where: { companyId: null } }),
      await tx.role.count({ where: { companyId: null } }),
    ]);
    expect(users).toBe(0);
    expect(roles).toBe(0);
  });

  it('a tenant can read only its own company row', async () => {
    const companies = await db.tenant(A.id, (tx) => tx.company.findMany());
    expect(companies.map((c) => c.id)).toEqual([A.id]);
  });
});

describe('RLS: writes into another company are blocked', () => {
  it('cannot insert a row carrying another company id', async () => {
    await expect(
      db.tenant(A.id, (tx) =>
        tx.project.create({
          data: { companyId: B.id, projectName: 'Injected', projectCode: 'HACK-1', projectType: 'OTHER' },
        }),
      ),
    ).rejects.toThrow(/row-level security|violates/i);
  });

  it('cannot update or delete another company’s rows', async () => {
    const [updated, deleted] = await db.tenant(A.id, async (tx) => [
      (await tx.project.updateMany({ where: { id: bProjectId }, data: { projectName: 'Pwned' } })).count,
      (await tx.notification.deleteMany({ where: { companyId: B.id } })).count,
    ]);
    expect(updated).toBe(0);
    expect(deleted).toBe(0);
    const bProject = await db.system((tx) => tx.project.findUniqueOrThrow({ where: { id: bProjectId } }));
    expect(bProject.projectName).not.toBe('Pwned');
  });

  it('cannot move an own row to another company', async () => {
    await expect(
      db.tenant(A.id, (tx) => tx.project.update({ where: { id: aProjectId }, data: { companyId: B.id } })),
    ).rejects.toThrow();
  });

  it('cannot change its company row (platform only)', async () => {
    const res = await db.tenant(A.id, (tx) => tx.company.updateMany({ data: { status: 'ACTIVE' } }));
    expect(res.count).toBe(0);
  });
});

describe('Database integrity across companies', () => {
  it('composite FK: a layout cannot reference another company’s project', async () => {
    await expect(
      db.system((tx) =>
        tx.layout.create({ data: { companyId: A.id, projectId: bProjectId, layoutName: 'X', layoutCode: 'X-FK' } }),
      ),
    ).rejects.toThrow();
  });

  it('trigger: a user cannot get a role from another company', async () => {
    const { aUser, bRole } = await db.system(async (tx) => ({
      aUser: await tx.user.findFirstOrThrow({ where: { companyId: A.id } }),
      bRole: await tx.role.findFirstOrThrow({ where: { companyId: B.id, key: 'MANAGER' } }),
    }));
    await expect(
      db.system((tx) => tx.userRole.create({ data: { userId: aUser.id, roleId: bRole.id } })),
    ).rejects.toThrow(/different companies/);
  });

  it('trigger: platform permissions cannot be granted to a company role', async () => {
    const { role, perm } = await db.system(async (tx) => ({
      role: await tx.role.findFirstOrThrow({ where: { companyId: A.id, key: 'MANAGER' } }),
      perm: await tx.permission.findUniqueOrThrow({ where: { key: 'platform:companies:manage' } }),
    }));
    await expect(
      db.system((tx) => tx.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } })),
    ).rejects.toThrow(/cannot be granted/);
  });

  it('audit log is append-only for the application role', async () => {
    await db.tenant(A.id, (tx) =>
      tx.auditLog.create({ data: { companyId: A.id, action: 'TEST', entityType: 'Test' } }),
    );
    await expect(db.tenant(A.id, (tx) => tx.auditLog.updateMany({ data: { action: 'TAMPERED' } }))).rejects.toThrow(
      /permission denied/i,
    );
    await expect(db.tenant(A.id, (tx) => tx.auditLog.deleteMany({}))).rejects.toThrow(/permission denied/i);
  });

  it('duplicate plot numbers in the same project + layout are rejected (case-insensitive)', async () => {
    const existing = await db.system((tx) =>
      tx.property.findFirstOrThrow({ where: { companyId: A.id, plotNumber: { not: null } } }),
    );
    const dup = {
      companyId: A.id,
      projectId: existing.projectId,
      layoutId: existing.layoutId,
      propertyCode: 'DUP-TEST',
      propertyType: 'PLOT' as const,
      plotNumber: existing.plotNumber!.toUpperCase(),
      area: new Prisma.Decimal(100),
      areaUnit: 'SQFT' as const,
      rateUnit: 'SQFT' as const,
      ratePerUnit: new Prisma.Decimal(1),
      totalPrice: new Prisma.Decimal(100),
    };
    await expect(db.tenant(A.id, (tx) => tx.property.create({ data: dup }))).rejects.toThrow();
  });
});

describe('Schema guard', () => {
  it('every table with a company_id column has RLS enabled and a policy', async () => {
    const rows = await db.system(async (tx) => {
      // Owner-level catalog query; reset role to read pg_catalog freely.
      await tx.$queryRaw`SELECT set_config('role', 'none', true)`;
      return tx.$queryRaw<{ table_name: string; rls: boolean; policies: number }[]>`
        SELECT c.relname AS table_name, c.relrowsecurity AS rls,
               (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND EXISTS (SELECT 1 FROM information_schema.columns col
                      WHERE col.table_schema = 'public' AND col.table_name = c.relname
                        AND col.column_name = 'company_id')`;
    });
    expect(rows.length).toBeGreaterThan(10);
    const unprotected = rows.filter((r) => !r.rls || r.policies === 0).map((r) => r.table_name);
    expect(unprotected).toEqual([]);
  });
});
