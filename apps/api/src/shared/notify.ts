/** In-app notifications. Written inside the caller's transaction. */
import type { Tx } from './db.js';

export interface NotificationInput {
  title: string;
  message: string;
  type: string;
  link?: string | null;
  /** Same key + user = sent once (reminders). */
  dedupeKey?: string | null;
}

export async function notifyUsers(tx: Tx, companyId: string, userIds: (string | null | undefined)[], n: NotificationInput) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  await tx.notification.createMany({
    data: ids.map((userId) => ({
      companyId,
      userId,
      title: n.title,
      message: n.message,
      type: n.type,
      link: n.link ?? null,
      dedupeKey: n.dedupeKey ?? null,
    })),
    skipDuplicates: true,
  });
}

/** Notifies every active user holding one of the given role keys. The owner always gets admin notices. */
export async function notifyRoles(tx: Tx, companyId: string, roleKeys: string[], n: NotificationInput) {
  const keys = roleKeys.includes('COMPANY_ADMIN') ? [...roleKeys, 'OWNER'] : roleKeys;
  const users = await tx.user.findMany({
    where: { companyId, status: 'ACTIVE', userRoles: { some: { role: { key: { in: keys } } } } },
    select: { id: true },
  });
  await notifyUsers(tx, companyId, users.map((u) => u.id), n);
}
