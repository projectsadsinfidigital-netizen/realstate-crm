import { roleKind, type MemberKind, type Paginated, type PaginationQuery, type UserListItem } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';

const select = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  status: true,
  createdAt: true,
  userRoles: { select: { role: { select: { key: true, name: true } } } },
} satisfies Prisma.UserSelect;

type Row = Prisma.UserGetPayload<{ select: typeof select }>;

/** Member kind from role keys (owner wins, then admin, broker, customer). */
export function kindFromRoles(keys: string[], isOwner: boolean): MemberKind {
  if (isOwner) return 'OWNER';
  const kinds = new Set(keys.map(roleKind));
  for (const k of ['ADMIN', 'BROKER', 'CUSTOMER'] as const) if (kinds.has(k)) return k;
  return 'ADMIN';
}

export async function ownerIdOf(tx: Tx, companyId: string) {
  return (await tx.company.findUnique({ where: { id: companyId }, select: { ownerUserId: true } }))?.ownerUserId ?? null;
}

const toItem = (u: Row, ownerId: string | null): UserListItem => ({
  id: u.id,
  email: u.email,
  fullName: u.fullName,
  phone: u.phone,
  status: u.status,
  roles: u.userRoles.map((ur) => ur.role),
  memberKind: kindFromRoles(u.userRoles.map((ur) => ur.role.key), u.id === ownerId),
  isOwner: u.id === ownerId,
  createdAt: u.createdAt.toISOString(),
});

export async function listUsers(companyId: string, q: PaginationQuery): Promise<Paginated<UserListItem>> {
  const where: Prisma.UserWhereInput = {
    companyId,
    // Partner support accounts (reseller users) are managed by the partner, not the team list.
    resellerUserId: null,
    ...(q.search
      ? {
          OR: [
            { fullName: { contains: q.search, mode: 'insensitive' } },
            { email: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  return db.tenant(companyId, async (tx) => {
    const [rows, total, ownerId] = await Promise.all([
      tx.user.findMany({
        where,
        select,
        orderBy: { createdAt: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      tx.user.count({ where }),
      ownerIdOf(tx, companyId),
    ]);
    return { data: rows.map((r) => toItem(r, ownerId)), page: q.page, pageSize: q.pageSize, total };
  });
}

/** Returns 404 for ids that belong to another company – existence is never revealed. */
export async function getUser(companyId: string, id: string): Promise<UserListItem> {
  const { row, ownerId } = await db.tenant(companyId, async (tx) => ({
    row: await tx.user.findFirst({ where: { id, companyId, resellerUserId: null }, select }),
    ownerId: await ownerIdOf(tx, companyId),
  }));
  if (!row) throw notFound('User');
  return toItem(row, ownerId);
}
