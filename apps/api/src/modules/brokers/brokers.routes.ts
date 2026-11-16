import { Router, type Request, type Response } from 'express';
import {
  brokerListQuerySchema,
  brokerProjectsSchema,
  brokerStatusSchema,
  changeUplineSchema,
  commissionListQuerySchema,
  createBrokerSchema,
  manualLevelSchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import { listCommissions } from '../commissions/commissions.service.js';
import * as service from './brokers.service.js';

export const brokersRouter = Router();
brokersRouter.use(requireModule('brokers'));

const id = (req: Request) => parse(uuidParamSchema, req.params).id;

brokersRouter.get('/', requirePermission('brokers:read'), async (req: Request, res: Response) => {
  res.json(await service.listBrokers(req, companyOf(req).id, parse(brokerListQuerySchema, req.query)));
});

brokersRouter.post('/', requirePermission('brokers:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createBroker(req, companyOf(req).id, parse(createBrokerSchema, req.body)));
});

/** Hierarchy tree (brokers see their own subtree). */
brokersRouter.get('/network', requirePermission('brokers:read'), async (req: Request, res: Response) => {
  res.json(await service.networkTree(req, companyOf(req).id));
});

brokersRouter.get('/me/dashboard', requirePermission('self:broker'), async (req: Request, res: Response) => {
  res.json(await service.myDashboard(req, companyOf(req).id));
});

brokersRouter.get('/:id', requirePermission('brokers:read'), async (req: Request, res: Response) => {
  res.json(await service.getBroker(req, companyOf(req).id, id(req)));
});

/** Direct downline + upline history. */
brokersRouter.get('/:id/referrals', requirePermission('brokers:read'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const brokerId = id(req);
  const detail = await service.getBroker(req, companyId, brokerId);
  const downline = await db.tenant(companyId, (tx) =>
    tx.brokerProfile.findMany({ where: { companyId, uplineBrokerId: brokerId }, include: service.brokerInclude }),
  );
  res.json({ downline: downline.map(service.toBrokerDto), uplineHistory: detail.uplineHistory });
});

/** Commission statement of one broker. */
brokersRouter.get('/:id/commissions', requirePermission('commissions:read'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const brokerId = id(req);
  await db.tenant(companyId, (tx) => service.loadVisibleBroker(tx, req, companyId, brokerId));
  const q = parse(commissionListQuerySchema, req.query);
  res.json(await listCommissions(req, companyId, { ...q, brokerId }));
});

brokersRouter.patch('/:id/upline', requirePermission('brokers:manage'), async (req: Request, res: Response) => {
  const { uplineBrokerId, reason } = parse(changeUplineSchema, req.body);
  res.json(await service.changeUpline(req, companyOf(req).id, id(req), uplineBrokerId, reason));
});

brokersRouter.patch('/:id/status', requirePermission('brokers:manage'), async (req: Request, res: Response) => {
  const { status, reason } = parse(brokerStatusSchema, req.body);
  res.json(await service.setStatus(req, companyOf(req).id, id(req), status, reason));
});

/**
 * Replace the projects a broker is assigned to. Brokers only see (and can be booked on)
 * the projects listed here – enforced in the API and by RLS.
 */
brokersRouter.put('/:id/projects', requirePermission('brokers:manage'), async (req: Request, res: Response) => {
  const { projectIds } = parse(brokerProjectsSchema, req.body);
  res.json(await service.setProjects(req, companyOf(req).id, id(req), projectIds));
});

brokersRouter.post('/:id/level', requirePermission('promotions:manage'), async (req: Request, res: Response) => {
  const { levelId, effectiveDate, reason } = parse(manualLevelSchema, req.body);
  res.json(await service.setLevel(req, companyOf(req).id, id(req), levelId, effectiveDate, reason));
});
