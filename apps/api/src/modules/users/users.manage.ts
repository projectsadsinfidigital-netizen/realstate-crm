/**
 * Adding and editing company users. Rules:
 *  - roles must belong to this company
 *  - the OWNER role is never assigned here (only through ownership transfer)
 *  - broker and customer roles stand alone (a user is exactly one kind of member)
 *  - you can only assign roles whose permissions you hold yourself (no privilege escalation)
 *  - you can only change users whose permissions you hold yourself (a manager cannot
 *    disable the company admin)
 *  - the owner cannot be disabled or have their roles changed – transfer ownership first.
 *    Only the owner may edit their own name / phone.
 *  - plan limits: staff count (users) and broker count are enforced
 *  - you cannot disable yourself
 */
import type { Request } from 'express';
import { roleKind, type CreateUserInput, type PermissionKey, type UpdateUserInput } from '@rems/shared-types';
import { db, type Tx } from '../../shared/db.js';
import { authAdmin } from '../../shared/auth-admin.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import type { Actor } from '../../shared/context.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';
import { getUser, ownerIdOf } from './users.service.js';

const ownerProtected = (message: string) => new AppError(409, 'OWNER_PROTECTED', message);

/** Which package limit a user with these roles counts against (customers are counted as customer records). */
function limitKeyFor(roleKeys: string[]): 'admins' | 'brokers' | null {
  const kinds = new Set(roleKeys.map(roleKind));
  if (kinds.has('BROKER')) return 'brokers';
  if (kinds.has('ADMIN')) return 'admins';
  return null;
}

async function loadRoles(tx: Tx, companyId: string, roleIds: string[], actor: Actor) {
  const roles = await tx.role.findMany({
    where: { id: { in: roleIds }, companyId },
    include: { permissions: { include: { permission: { select: { key: true } } } } },
  });
  if (roles.length !== new Set(roleIds).size) throw badRequest('One or more roles do not exist.');
  if (roles.some((r) => r.key === 'OWNER')) {
    throw forbidden('The owner role cannot be assigned. Use "Transfer ownership" instead.', 'OWNER_ROLE_RESERVED');
  }
  const kinds = new Set(roles.map((r) => roleKind(r.key)));
  if (roles.length > 1 && (kinds.has('BROKER') || kinds.has('CUSTOMER'))) {
    throw new AppError(400, 'ROLE_COMBINATION', 'Broker and customer roles cannot be combined with other roles.');
  }
  for (const r of roles) {
    const missing = r.permissions
      .map((p) => p.permission.key)
      .filter((k) => !k.startsWith('self:') && !actor.permissions.has(k as PermissionKey));
    if (missing.length) throw forbidden(`You cannot assign the role "${r.name}" because it has permissions you do not have.`);
  }
  return roles;
}

export async function createUser(req: Request, companyId: string, actor: Actor, input: CreateUserInput) {
  const roles = await db.tenant(companyId, async (tx) => {
    const r = await loadRoles(tx, companyId, input.roleIds, actor);
    if (await tx.user.count({ where: { companyId, email: input.email } })) {
      throw conflict('This email is already a user of your company.', 'DUPLICATE');
    }
    // Early check so we don't create a login we cannot use; repeated (locked) in the insert transaction.
    const limit = limitKeyFor(r.map((x) => x.key));
    if (limit) await assertWithinLimit(tx, companyId, limit);
    return r;
  });
  const limit = limitKeyFor(roles.map((x) => x.key));

  const admin = authAdmin();
  let authUserId = await admin.findUserIdByEmail(input.email);
  let created = false;
  if (!authUserId) {
    authUserId = await admin.createUser(input.email, input.password);
    created = true;
  }

  try {
    const userId = await db.tenant(companyId, async (tx) => {
      if (limit) await assertWithinLimit(tx, companyId, limit);
      const user = await tx.user.create({
        data: { companyId, authUserId: authUserId!, email: input.email, fullName: input.fullName, phone: input.phone },
      });
      await tx.userRole.createMany({ data: roles.map((r) => ({ userId: user.id, roleId: r.id, assignedById: actor.userId })) });
      await writeAudit(tx, req, {
        companyId,
        action: 'USER_CREATED',
        entityType: 'User',
        entityId: user.id,
        metadata: { email: input.email, roles: roles.map((r) => r.key), linkedExistingLogin: !created },
      });
      return user.id;
    });
    return { user: await getUser(companyId, userId), linkedExistingLogin: !created };
  } catch (err) {
    if (created) await admin.deleteUser(authUserId).catch(() => {});
    throw err;
  }
}

export async function updateUser(req: Request, companyId: string, actor: Actor, id: string, input: UpdateUserInput) {
  await db.tenant(companyId, async (tx) => {
    const user = await tx.user.findFirst({
      where: { id, companyId },
      include: {
        userRoles: { include: { role: { include: { permissions: { include: { permission: { select: { key: true } } } } } } } },
      },
    });
    if (!user) throw notFound('User');
    if (user.resellerUserId) throw forbidden('Partner support accounts are managed by your partner.', 'PARTNER_USER_LOCKED');
    if (input.status === 'DISABLED' && id === actor.userId) throw badRequest('You cannot disable your own account.');
    if (input.roleIds !== undefined && id === actor.userId && !actor.isOwner) {
      throw forbidden('You cannot change your own roles.', 'SELF_ROLE_CHANGE');
    }

    const isOwner = (await ownerIdOf(tx, companyId)) === id;
    if (isOwner) {
      if (!actor.isOwner) throw forbidden('Only the owner can change the owner account.', 'OWNER_PROTECTED');
      if (input.roleIds !== undefined) throw ownerProtected('The owner always has full access. Transfer ownership first to change roles.');
      if (input.status !== undefined && input.status !== 'ACTIVE') throw ownerProtected('The owner cannot be disabled. Transfer ownership first.');
    } else if (!actor.isOwner) {
      const beyond = user.userRoles
        .flatMap((ur) => ur.role.permissions.map((p) => p.permission.key))
        .filter((k) => !k.startsWith('self:') && !actor.permissions.has(k as PermissionKey));
      if (beyond.length) throw forbidden('You cannot change a user who has permissions you do not have.');
    }

    const newRoles = input.roleIds ? await loadRoles(tx, companyId, input.roleIds, actor) : null;

    // Package limits: re-enabling a user, or moving them into another limited group, takes a slot.
    const before = user.status === 'DISABLED' ? null : limitKeyFor(user.userRoles.map((ur) => ur.role.key));
    const afterStatus = input.status ?? user.status;
    const after = afterStatus === 'DISABLED' || isOwner ? null : limitKeyFor((newRoles ?? user.userRoles.map((ur) => ur.role)).map((r) => r.key));
    if (after && after !== before) await assertWithinLimit(tx, companyId, after);

    await tx.user.update({
      where: { id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });
    if (newRoles) {
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: newRoles.map((r) => ({ userId: id, roleId: r.id, assignedById: actor.userId })) });
    }
    await writeAudit(tx, req, {
      companyId,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: id,
      metadata: { ...input, roles: newRoles?.map((r) => r.key) },
    });
  });
  return getUser(companyId, id);
}
