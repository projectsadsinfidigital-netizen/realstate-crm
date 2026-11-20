/**
 * Reseller portal operations. Reads run in reseller mode (RLS limits them to the caller's
 * reseller and – for staff – assigned companies). Creating a company needs the system role
 * (companies are platform-owned rows); it is checked in reseller mode first and the database
 * still enforces the link rules (active reseller, trial cap, one reseller per company).
 */
import type { Request } from 'express';
import type {
  ResellerCompanyDto,
  ResellerCreateCompanyInput,
  ResellerInviteInput,
  ResellerTeamMemberDto,
} from '@rems/shared-types';
import { db, type Tx } from '../../shared/db.js';
import { AppError, conflict, forbidden, notFound } from '../../shared/errors.js';
import { authAdmin } from '../../shared/auth-admin.js';
import { clearAuthCache } from '../../shared/auth-cache.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { createCompanyWithOwner, isSlugTaken } from '../companies/companies.service.js';
import { resellerOf } from './reseller-auth.js';
import { writeResellerAudit } from './reseller-common.js';

interface SummaryRow {
  company_id: string;
  name: string;
  slug: string;
  status: string;
  city: string | null;
  created_at: Date;
  attached_at: Date;
  owner_name: string | null;
  owner_email: string | null;
  users_count: number;
  projects_count: number;
  properties_count: number;
}

const toCompanyDto = (r: SummaryRow): ResellerCompanyDto => ({
  id: r.company_id,
  name: r.name,
  slug: r.slug,
  status: r.status,
  city: r.city,
  createdAt: r.created_at.toISOString(),
  attachedAt: r.attached_at.toISOString(),
  ownerName: r.owner_name,
  ownerEmail: r.owner_email,
  usersCount: r.users_count,
  projectsCount: r.projects_count,
  propertiesCount: r.properties_count,
});

/** Companies visible to the signed-in reseller user (staff: assigned only). */
export async function listCompanies(tx: Tx): Promise<ResellerCompanyDto[]> {
  const rows = await tx.$queryRaw<SummaryRow[]>`
    SELECT * FROM app_private.reseller_company_summaries() ORDER BY attached_at DESC`;
  return rows.map(toCompanyDto);
}

export async function getCompany(tx: Tx, id: string): Promise<ResellerCompanyDto> {
  const [row] = await tx.$queryRaw<SummaryRow[]>`
    SELECT * FROM app_private.reseller_company_summaries() WHERE company_id = ${id}::uuid`;
  if (!row) throw notFound('Company');
  return toCompanyDto(row);
}

/** Registers a builder company under the caller's reseller. */
export async function createCompany(req: Request, input: ResellerCreateCompanyInput) {
  const r = resellerOf(req);
  const pre = await db.system(async (tx) => ({
    slugTaken: await isSlugTaken(tx, input.slug),
    licence: await tx.resellerSubscription.findUnique({ where: { resellerId: r.resellerId }, select: { status: true } }),
  }));
  if (pre.slugTaken) throw conflict('This company address is already taken.', 'SLUG_TAKEN');
  if (!pre.licence || !['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(pre.licence.status)) {
    throw new AppError(409, 'NO_LICENCE', 'Your partner licence is not active.');
  }

  const admin = authAdmin();
  let authUserId = await admin.findUserIdByEmail(input.ownerEmail);
  let created = false;
  if (!authUserId) {
    authUserId = await admin.createUser(input.ownerEmail, input.ownerPassword);
    created = true;
  }
  try {
    const result = await db.system(async (tx) => {
      const { company } = await createCompanyWithOwner(tx, {
        name: input.companyName,
        slug: input.slug,
        email: input.ownerEmail,
        phone: input.ownerPhone,
        city: input.city,
        ownerName: input.ownerName,
        ownerAuthUserId: authUserId!,
        now: new Date(),
      });
      // Database guard: reseller ACTIVE, trial cap, not already linked.
      await tx.resellerAgency.create({
        data: { resellerId: r.resellerId, companyId: company.id, addedByType: 'RESELLER_USER', addedById: r.resellerUserId },
      });
      // Staff who register a company can work on it straight away.
      if (r.role === 'SUB_RESELLER_ADMIN') {
        await tx.resellerUserAgency.create({
          data: { resellerUserId: r.resellerUserId, companyId: company.id, resellerId: r.resellerId, assignedById: r.resellerUserId },
        });
      }
      await writeResellerAudit(tx, req, {
        resellerId: r.resellerId,
        companyId: company.id,
        action: 'RESELLER_COMPANY_CREATED',
        entityType: 'Company',
        entityId: company.id,
        metadata: { slug: company.slug, ownerEmail: input.ownerEmail },
      });
      await writeAudit(tx, req, {
        companyId: company.id,
        action: 'COMPANY_REGISTERED_BY_PARTNER',
        entityType: 'Company',
        entityId: company.id,
        metadata: { reseller: r.resellerSlug, partnerUser: r.email, ownerEmail: input.ownerEmail },
      });
      return company;
    });
    return db.reseller(r.resellerUserId, (tx) => getCompany(tx, result.id));
  } catch (err) {
    if (created) await admin.deleteUser(authUserId).catch(() => {});
    throw err;
  }
}

/** Pause (SUSPENDED) or resume (ACTIVE) one of the reseller's companies. Admins only. */
export async function setCompanyStatus(req: Request, id: string, status: 'ACTIVE' | 'SUSPENDED', reason: string | null) {
  const r = resellerOf(req);
  const result = await db.reseller(r.resellerUserId, async (tx) => {
    await getCompany(tx, id); // 404 unless the company is visible to this partner user
    const [row] = await tx.$queryRaw<{ old: string }[]>`
      SELECT app_private.reseller_set_company_status(${id}::uuid, ${status}::"CompanyStatus")::text AS old`;
    await writeResellerAudit(tx, req, {
      resellerId: r.resellerId,
      companyId: id,
      action: status === 'SUSPENDED' ? 'RESELLER_COMPANY_PAUSED' : 'RESELLER_COMPANY_RESUMED',
      entityType: 'Company',
      entityId: id,
      metadata: { from: row?.old ?? null, to: status, reason },
    });
    return getCompany(tx, id);
  });
  clearAuthCache();
  return result;
}

// ------------------------------------------------------------------ team
export async function listTeam(tx: Tx, ownerId: string | null): Promise<ResellerTeamMemberDto[]> {
  const users = await tx.resellerUser.findMany({ orderBy: { createdAt: 'asc' }, include: { assignments: { select: { companyId: true } } } });
  return users.map((u) => ({
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    phone: u.phone,
    role: u.role,
    status: u.status,
    isOwner: u.id === ownerId,
    companyIds: u.assignments.map((a) => a.companyId),
    createdAt: u.createdAt.toISOString(),
  }));
}

async function ownerIdOf(tx: Tx) {
  return (await tx.reseller.findFirst({ select: { ownerResellerUserId: true } }))?.ownerResellerUserId ?? null;
}

export async function team(req: Request) {
  const r = resellerOf(req);
  return db.reseller(r.resellerUserId, async (tx) => listTeam(tx, await ownerIdOf(tx)));
}

/** Adds a team member (admins only). An existing login is linked; otherwise one is created. */
export async function inviteMember(req: Request, input: ResellerInviteInput) {
  const r = resellerOf(req);
  const taken = await db.system((tx) => tx.resellerUser.findUnique({ where: { email: input.email }, select: { id: true } }));
  if (taken) throw conflict('This email already belongs to a partner account.', 'EMAIL_IN_USE');

  const admin = authAdmin();
  let authUserId = await admin.findUserIdByEmail(input.email);
  let created = false;
  if (authUserId) {
    const linked = await db.system((tx) => tx.resellerUser.count({ where: { authUserId: authUserId! } }));
    if (linked) throw conflict('This login already belongs to a partner account.', 'EMAIL_IN_USE');
  } else {
    authUserId = await admin.createUser(input.email, input.password);
    created = true;
  }
  try {
    return await db.reseller(r.resellerUserId, async (tx) => {
      const user = await tx.resellerUser.create({
        data: {
          resellerId: r.resellerId,
          authUserId: authUserId!,
          email: input.email,
          fullName: input.fullName,
          phone: input.phone,
          role: input.role,
          invitedById: r.resellerUserId,
        },
      });
      if (input.role === 'SUB_RESELLER_ADMIN' && input.companyIds.length) {
        await tx.resellerUserAgency.createMany({
          data: input.companyIds.map((companyId) => ({ resellerUserId: user.id, companyId, resellerId: r.resellerId, assignedById: r.resellerUserId })),
        });
      }
      await writeResellerAudit(tx, req, {
        resellerId: r.resellerId,
        action: 'RESELLER_MEMBER_ADDED',
        entityType: 'ResellerUser',
        entityId: user.id,
        metadata: { email: input.email, role: input.role, companies: input.companyIds.length },
      });
      return (await listTeam(tx, await ownerIdOf(tx))).find((m) => m.id === user.id)!;
    });
  } catch (err) {
    if (created) await admin.deleteUser(authUserId).catch(() => {});
    throw err;
  }
}

export async function updateMember(
  req: Request,
  id: string,
  input: { fullName?: string; phone?: string | null; role?: 'RESELLER_ADMIN' | 'SUB_RESELLER_ADMIN'; status?: 'ACTIVE' | 'DISABLED' },
) {
  const r = resellerOf(req);
  if (id === r.resellerUserId && (input.role !== undefined || input.status !== undefined)) {
    throw forbidden('You cannot change your own role or status.', 'SELF_ROLE_CHANGE');
  }
  return db.reseller(r.resellerUserId, async (tx) => {
    const before = await tx.resellerUser.findUnique({ where: { id } });
    if (!before) throw notFound('Team member');
    const data = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    await tx.resellerUser.update({ where: { id }, data });
    if (input.role === 'RESELLER_ADMIN') await tx.resellerUserAgency.deleteMany({ where: { resellerUserId: id } });
    await writeResellerAudit(tx, req, {
      resellerId: r.resellerId,
      action: 'RESELLER_MEMBER_UPDATED',
      entityType: 'ResellerUser',
      entityId: id,
      metadata: { changes: data, before: { role: before.role, status: before.status } } as never,
    });
    return (await listTeam(tx, await ownerIdOf(tx))).find((m) => m.id === id)!;
  });
}

/** Replaces the companies assigned to a staff member. */
export async function setAssignments(req: Request, id: string, companyIds: string[]) {
  const r = resellerOf(req);
  if (id === r.resellerUserId) throw forbidden('You cannot change your own company assignments.', 'SELF_ROLE_CHANGE');
  return db.reseller(r.resellerUserId, async (tx) => {
    const member = await tx.resellerUser.findUnique({ where: { id } });
    if (!member) throw notFound('Team member');
    if (member.role !== 'SUB_RESELLER_ADMIN') throw conflict('Partner admins see every company; assignments are for staff.', 'NOT_STAFF');
    await tx.resellerUserAgency.deleteMany({ where: { resellerUserId: id } });
    const unique = [...new Set(companyIds)];
    if (unique.length) {
      await tx.resellerUserAgency.createMany({
        data: unique.map((companyId) => ({ resellerUserId: id, companyId, resellerId: r.resellerId, assignedById: r.resellerUserId })),
      });
    }
    await writeResellerAudit(tx, req, {
      resellerId: r.resellerId,
      action: 'RESELLER_ASSIGNMENTS_SET',
      entityType: 'ResellerUser',
      entityId: id,
      metadata: { companyIds: unique },
    });
    return (await listTeam(tx, await ownerIdOf(tx))).find((m) => m.id === id)!;
  });
}
