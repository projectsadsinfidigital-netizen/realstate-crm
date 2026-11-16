/**
 * Roles are how the owner decides what tenant admins may do.
 *
 *  - OWNER, BROKER, CUSTOMER: fixed by the platform, never edited
 *  - COMPANY_ADMIN, MANAGER, ASSISTANT, ACCOUNTANT: ready-made admin permission sets the
 *    owner can edit (not rename or delete)
 *  - custom roles: created, edited and deleted (when unused) by the owner
 *
 * "roles:manage" is owner-only (see authenticate.ts), so in practice only the owner reaches
 * the write endpoints. The service still checks escalation in case that ever changes.
 */
import type { Request } from 'express';
import {
  COMPANY_PERMISSION_KEYS,
  COMPANY_ROLE_KEYS,
  LOCKED_ROLE_KEYS,
  OWNER_ONLY_PERMISSIONS,
  PLATFORM_ROLE_KEYS,
  roleKind,
  type CreateRoleInput,
  type PermissionKey,
  type RoleListItem,
  type UpdateRoleInput,
} from '@rems/shared-types';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import type { Actor } from '../../shared/context.js';
import { writeAudit } from '../audit-logs/audit.service.js';

const RESERVED_KEYS = new Set<string>([...COMPANY_ROLE_KEYS, ...PLATFORM_ROLE_KEYS]);
const COMPANY_KEYS = new Set<string>(COMPANY_PERMISSION_KEYS);
const OWNER_ONLY = new Set<string>(OWNER_ONLY_PERMISSIONS);

export async function listRoles(companyId: string): Promise<RoleListItem[]> {
  const roles = await db.tenant(companyId, (tx) =>
    tx.role.findMany({
      where: { companyId },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: {
        permissions: { include: { permission: { select: { key: true } } } },
        _count: { select: { userRoles: true } },
      },
    }),
  );
  const order = (key: string) => {
    const i = (COMPANY_ROLE_KEYS as readonly string[]).indexOf(key);
    return i === -1 ? 100 : i;
  };
  return roles
    .map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      kind: roleKind(r.key),
      editable: !LOCKED_ROLE_KEYS.includes(r.key),
      permissions: r.permissions.map((p) => p.permission.key as PermissionKey).sort(),
      userCount: r._count.userRoles,
    }))
    .sort((a, b) => order(a.key) - order(b.key) || a.name.localeCompare(b.name));
}

export async function listCompanyPermissions(companyId: string) {
  return db.tenant(companyId, (tx) =>
    tx.permission.findMany({
      where: { scope: 'COMPANY' },
      select: { key: true, module: true, description: true },
      orderBy: [{ module: 'asc' }, { key: 'asc' }],
    }),
  );
}

/**
 * Validates a permission list for an admin role:
 *  - only company-scope permissions
 *  - owner-only permissions can never be given to another role
 *  - no privilege escalation: you can only grant what you hold (`self:*` markers narrow access)
 */
function checkPermissions(actor: Actor, permissions: string[]) {
  const keys = [...new Set(permissions)];
  const unknown = keys.filter((k) => !COMPANY_KEYS.has(k));
  if (unknown.length) throw badRequest('Unknown or non-company permissions.', { permissions: unknown });

  const ownerOnly = keys.filter((k) => OWNER_ONLY.has(k));
  if (ownerOnly.length) {
    throw new AppError(403, 'OWNER_ONLY_PERMISSION', `Only the owner can hold: ${ownerOnly.join(', ')}`);
  }
  const escalating = keys.filter((k) => !k.startsWith('self:') && !actor.permissions.has(k as PermissionKey));
  if (escalating.length) {
    throw forbidden(`You cannot grant permissions you do not have: ${escalating.join(', ')}`);
  }
  return keys;
}

async function permissionIds(tx: Tx, keys: string[]) {
  return tx.permission.findMany({ where: { key: { in: keys } }, select: { id: true } });
}

/** Creates a custom (admin) role. The key must not clash with a built-in role key. */
export async function createRole(req: Request, companyId: string, actor: Actor, input: CreateRoleInput) {
  if (RESERVED_KEYS.has(input.key)) throw conflict(`"${input.key}" is a built-in role key.`, 'RESERVED_ROLE_KEY');
  const keys = checkPermissions(actor, input.permissions);

  return db.tenant(companyId, async (tx) => {
    const perms = await permissionIds(tx, keys);
    const role = await tx.role.create({
      data: {
        companyId,
        key: input.key,
        name: input.name,
        description: input.description ?? null,
        scope: 'COMPANY',
        isSystem: false,
        permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
      },
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'ROLE_CREATED',
      entityType: 'Role',
      entityId: role.id,
      metadata: { key: role.key, permissions: keys },
    });
    return { id: role.id, key: role.key, name: role.name };
  });
}

/** Edits an admin role's permissions (and, for custom roles, its name / description). */
export async function updateRole(req: Request, companyId: string, actor: Actor, id: string, input: UpdateRoleInput) {
  const keys = input.permissions ? checkPermissions(actor, input.permissions) : null;
  await db.tenant(companyId, async (tx) => {
    const role = await tx.role.findFirst({
      where: { id, companyId },
      include: { permissions: { include: { permission: { select: { key: true } } } } },
    });
    if (!role) throw notFound('Role');
    if (LOCKED_ROLE_KEYS.includes(role.key)) {
      throw new AppError(409, 'ROLE_LOCKED', `The ${role.name} role is fixed and cannot be edited.`);
    }
    if (role.isSystem && (input.name !== undefined || input.description !== undefined)) {
      throw new AppError(409, 'ROLE_LOCKED', 'Built-in roles cannot be renamed. You can change their permissions.');
    }
    await tx.role.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
    });
    const before = role.permissions.map((p) => p.permission.key).sort();
    if (keys) {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      const perms = await permissionIds(tx, keys);
      await tx.rolePermission.createMany({ data: perms.map((p) => ({ roleId: id, permissionId: p.id })) });
    }
    await writeAudit(tx, req, {
      companyId,
      action: 'ROLE_UPDATED',
      entityType: 'Role',
      entityId: id,
      metadata: {
        key: role.key,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(keys
          ? { added: keys.filter((k) => !before.includes(k)).sort(), removed: before.filter((k) => !keys.includes(k)) }
          : {}),
      },
    });
  });
  return (await listRoles(companyId)).find((r) => r.id === id)!;
}

/** Deletes a custom role nobody uses. Built-in roles are never deleted. */
export async function deleteRole(req: Request, companyId: string, id: string) {
  await db.tenant(companyId, async (tx) => {
    const role = await tx.role.findFirst({ where: { id, companyId }, include: { _count: { select: { userRoles: true } } } });
    if (!role) throw notFound('Role');
    if (role.isSystem) throw new AppError(409, 'ROLE_LOCKED', 'Built-in roles cannot be deleted.');
    if (role._count.userRoles > 0) {
      throw new AppError(409, 'ROLE_IN_USE', `${role._count.userRoles} user(s) still have this role. Change their roles first.`);
    }
    await tx.role.delete({ where: { id } });
    await writeAudit(tx, req, { companyId, action: 'ROLE_DELETED', entityType: 'Role', entityId: id, metadata: { key: role.key } });
  });
}
