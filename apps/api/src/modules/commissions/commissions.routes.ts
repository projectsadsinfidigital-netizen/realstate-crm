import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  PAYOUT_STATUSES,
  commissionAdjustmentSchema,
  commissionListQuerySchema,
  commissionReverseSchema,
  commissionRuleSchema,
  commissionSettingsSchema,
  createPayoutSchema,
  decisionSchema,
  markPayoutPaidSchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './commissions.service.js';

const id = (req: Request) => parse(uuidParamSchema, req.params).id;

export const commissionsRouter = Router();
commissionsRouter.use(requireModule('commissions'));

commissionsRouter.get('/', requirePermission('commissions:read'), async (req: Request, res: Response) => {
  res.json(await service.listCommissions(req, companyOf(req).id, parse(commissionListQuerySchema, req.query)));
});

commissionsRouter.get('/config', requirePermission('commissions:read'), async (req: Request, res: Response) => {
  res.json(await service.getConfig(companyOf(req).id));
});

commissionsRouter.post('/rules', requirePermission('commissions:configure'), async (req: Request, res: Response) => {
  res.status(201).json(await service.addRule(req, companyOf(req).id, parse(commissionRuleSchema, req.body)));
});

commissionsRouter.put('/settings', requirePermission('commissions:configure'), async (req: Request, res: Response) => {
  res.json(await service.saveSettings(req, companyOf(req).id, parse(commissionSettingsSchema, req.body)));
});

commissionsRouter.patch('/levels/:id', requirePermission('commissions:configure'), async (req: Request, res: Response) => {
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(40) }), req.body);
  res.json(await service.renameLevel(req, companyOf(req).id, id(req), name));
});

/** Idempotent re-evaluation (e.g. after entering a P2 rate). */
commissionsRouter.post('/calculate', requirePermission('commissions:approve'), async (req: Request, res: Response) => {
  const { bookingId } = parse(z.object({ bookingId: z.uuid().optional() }), req.body ?? {});
  res.json(await service.recalculate(req, companyOf(req).id, bookingId));
});

commissionsRouter.post('/adjustments', requirePermission('commissions:approve'), async (req: Request, res: Response) => {
  res.status(201).json(await service.addAdjustment(req, companyOf(req).id, parse(commissionAdjustmentSchema, req.body)));
});

/** body: { approve: true|false, remarks } */
commissionsRouter.post('/:id/approve', requirePermission('commissions:approve'), async (req: Request, res: Response) => {
  const { approve, remarks } = parse(decisionSchema, req.body);
  res.json(await service.decideCommission(req, companyOf(req).id, id(req), approve, remarks));
});

commissionsRouter.post('/:id/reverse', requirePermission('commissions:approve'), async (req: Request, res: Response) => {
  const { reason } = parse(commissionReverseSchema, req.body);
  res.json(await service.reverseOne(req, companyOf(req).id, id(req), reason));
});

// ------------------------------------------------------------------ /payouts
export const payoutsRouter = Router();
payoutsRouter.use(requireModule('commissions'));

payoutsRouter.get('/', requirePermission('commissions:read'), async (req: Request, res: Response) => {
  const { status } = parse(z.object({ status: z.enum(PAYOUT_STATUSES).optional() }), req.query);
  res.json({ data: await service.listPayouts(req, companyOf(req).id, status) });
});

payoutsRouter.post('/', requirePermission('payouts:manage'), async (req: Request, res: Response) => {
  const { brokerId, notes } = parse(createPayoutSchema, req.body);
  res.status(201).json(await service.createPayout(req, companyOf(req).id, brokerId, notes));
});

payoutsRouter.post('/:id/approve', requirePermission('commissions:approve'), async (req: Request, res: Response) => {
  res.json(await service.approvePayout(req, companyOf(req).id, id(req)));
});

payoutsRouter.post('/:id/mark-paid', requirePermission('payouts:manage'), async (req: Request, res: Response) => {
  res.json(await service.markPayoutPaid(req, companyOf(req).id, id(req), parse(markPayoutPaidSchema, req.body)));
});

payoutsRouter.post('/:id/cancel', requirePermission('payouts:manage'), async (req: Request, res: Response) => {
  res.json(await service.cancelPayout(req, companyOf(req).id, id(req)));
});
