/**
 * Tenant ownership. Every company has exactly one owner (companies.owner_user_id) who holds
 * the OWNER role and nothing else. The owner cannot be removed or disabled – the only way to
 * change it is a transfer, started by the owner themself or by the Super Admin.
 *
 * Transfer: the new owner must be an active team member (not a broker or customer). They get
 * the OWNER role only; the previous owner stays on as Company Admin. Database triggers
 * enforce the same rules (see the roles_and_broker_projects migration).
 */
import type { Request } from 'express';
import { roleKind, type CompanyMemberItem } from '@rems/shared-types';
import type { Tx } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { kindFromRoles } from '../users/users.service.js';

export async function transferOwnership(
  req: Request,
  tx: Tx,
  companyId: string,
  newOwnerId: string,
  reason: string | undefined,
  by: 'OWNER' | 'PLATFORM',
) {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { ownerUserId: true } });
  if (!company) throw notFound('Company');
  if (company.ownerUserId === newOwnerId) throw new AppError(409, 'NO_CHANGE', 'This user is already the owner.');

  const target = await tx.user.findFirst({
    where: { id: newOwnerId, companyId },
    include: { userRoles: { include: { role: { select: { key: true } } } } },
  });
  if (!target) throw notFound('User');
  if (target.resellerUserId) throw new AppError(409, 'OWNER_INVALID', 'A partner support account cannot be the owner.');
  if (target.status !== 'ACTIVE') throw new AppError(409, 'OWNER_INVALID', 'The new owner must be an active user.');
  const kinds = new Set(target.userRoles.map((ur) => roleKind(ur.role.key)));
  if (kinds.has('BROKER') || kinds.has('CUSTOMER')) {
    throw new AppError(409, 'OWNER_INVALID', 'A broker or customer cannot be the owner. Choose a team member.');
  }

  const roles = await tx.role.findMany({ where: { companyId, key: { in: ['OWNER', 'COMPANY_ADMIN'] } } });
  const ownerRole = roles.find((r) => r.key === 'OWNER');
  const adminRole = roles.find((r) => r.key === 'COMPANY_ADMIN');
  if (!ownerRole || !adminRole) throw new AppError(500, 'ROLES_MISSING', 'The company is missing its built-in roles.');

  const actorId = req.actor?.companyId === companyId ? req.actor.userId : null;
  // Tenant mode cannot write companies directly; this function only touches the caller's own company.
  await tx.$executeRaw`SELECT app_private.set_company_owner(${companyId}::uuid, ${newOwnerId}::uuid)`;

  await tx.userRole.deleteMany({ where: { userId: newOwnerId } });
  await tx.userRole.create({ data: { userId: newOwnerId, roleId: ownerRole.id, assignedById: actorId } });

  const previous = company.ownerUserId;
  if (previous) {
    await tx.userRole.deleteMany({ where: { userId: previous } });
    await tx.userRole.create({ data: { userId: previous, roleId: adminRole.id, assignedById: actorId } });
  }

  await writeAudit(tx, req, {
    companyId,
    action: 'OWNERSHIP_TRANSFERRED',
    entityType: 'Company',
    entityId: companyId,
    isCrossTenant: by === 'PLATFORM',
    metadata: { from: previous, to: newOwnerId, by, reason: reason ?? null },
  });
}

/** Company users with their kind – for the Super Admin's "change owner" picker. */
export async function companyMembers(tx: Tx, companyId: string): Promise<CompanyMemberItem[]> {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { ownerUserId: true } });
  if (!company) throw notFound('Company');
  const users = await tx.user.findMany({
    where: { companyId, resellerUserId: null },
    orderBy: { createdAt: 'asc' },
    include: { userRoles: { include: { role: { select: { key: true } } } } },
  });
  return users.map((u) => ({
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    status: u.status,
    memberKind: kindFromRoles(u.userRoles.map((ur) => ur.role.key), u.id === company.ownerUserId),
    isOwner: u.id === company.ownerUserId,
  }));
}
