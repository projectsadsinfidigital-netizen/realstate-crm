import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { uuidParamSchema, type NotificationDto } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';
import { iso } from '../../shared/counters.js';
import { parse } from '../../shared/validation.js';

/** Each user sees only their own notifications. */
export const notificationsRouter = Router();

notificationsRouter.get('/', requirePermission('notifications:read'), async (req: Request, res: Response) => {
  const { unread } = parse(z.object({ unread: z.enum(['true', 'false']).optional() }), req.query);
  const companyId = companyOf(req).id;
  const userId = actorOf(req).userId;
  const result = await db.tenant(companyId, async (tx) => {
    const [rows, unreadCount] = await Promise.all([
      tx.notification.findMany({
        where: { companyId, userId, ...(unread === 'true' ? { readAt: null } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      tx.notification.count({ where: { companyId, userId, readAt: null } }),
    ]);
    const data: NotificationDto[] = rows.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      link: n.link,
      readAt: iso(n.readAt),
      createdAt: n.createdAt.toISOString(),
    }));
    return { data, unread: unreadCount };
  });
  res.json(result);
});

notificationsRouter.patch('/:id/read', requirePermission('notifications:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const r = await db.tenant(companyId, (tx) =>
    tx.notification.updateMany({ where: { id, companyId, userId: actorOf(req).userId, readAt: null }, data: { readAt: new Date() } }),
  );
  if (!r.count) {
    const exists = await db.tenant(companyId, (tx) => tx.notification.count({ where: { id, companyId, userId: actorOf(req).userId } }));
    if (!exists) throw notFound('Notification');
  }
  res.json({ ok: true });
});

notificationsRouter.post('/read-all', requirePermission('notifications:read'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  await db.tenant(companyId, (tx) => tx.notification.updateMany({ where: { companyId, userId: actorOf(req).userId, readAt: null }, data: { readAt: new Date() } }));
  res.json({ ok: true });
});
