/**
 *   GET  /reminders?customerId=&page=     reminder log (installments:read)
 *   GET  /reminders/settings              automatic reminder settings (installments:read)
 *   PUT  /reminders/settings              change them (installments:manage)
 *   POST /reminders/installments/:id      send a reminder now (installments:manage)
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { reminderSettingsSchema, uuidParamSchema, type ReminderSettingsDto } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { emailConfigured } from '../../shared/email.js';
import { parse } from '../../shared/validation.js';
import { getReminderSettings, listReminders, saveReminderSettings, sendManualReminder } from './reminders.js';

const listQuery = z.object({
  customerId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const remindersRouter = Router();

remindersRouter.get('/', requirePermission('installments:read'), async (req: Request, res: Response) => {
  res.json(await listReminders(companyOf(req).id, parse(listQuery, req.query)));
});

remindersRouter.get('/settings', requirePermission('installments:read'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const settings = await db.tenant(companyId, (tx) => getReminderSettings(tx, companyId));
  const body: ReminderSettingsDto = { ...settings, emailDelivery: emailConfigured() };
  res.json(body);
});

remindersRouter.put('/settings', requirePermission('installments:manage'), async (req: Request, res: Response) => {
  const saved = await saveReminderSettings(req, companyOf(req).id, parse(reminderSettingsSchema, req.body));
  const body: ReminderSettingsDto = { ...saved, emailDelivery: emailConfigured() };
  res.json(body);
});

remindersRouter.post('/installments/:id', requirePermission('installments:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.status(201).json({ reminders: await sendManualReminder(req, companyOf(req).id, id) });
});
