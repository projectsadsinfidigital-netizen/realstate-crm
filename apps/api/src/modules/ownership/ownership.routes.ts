import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  createOwnershipSchema,
  ownershipListQuerySchema,
  ownershipVerificationSchema,
  transferOwnershipSchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './ownership.service.js';

export const ownershipRouter = Router();
ownershipRouter.use(requireModule('ownership'));

ownershipRouter.get('/', requirePermission('ownership:read'), async (req: Request, res: Response) => {
  res.json(await service.listOwnerships(companyOf(req).id, parse(ownershipListQuerySchema, req.query)));
});

ownershipRouter.get('/transfers', requirePermission('ownership:read'), async (req: Request, res: Response) => {
  const { propertyId } = parse(z.object({ propertyId: z.uuid() }), req.query);
  res.json({ data: await service.listTransfers(companyOf(req).id, propertyId) });
});

ownershipRouter.post('/', requirePermission('ownership:manage'), async (req: Request, res: Response) => {
  res.status(201).json({ data: await service.createOwnership(req, companyOf(req).id, parse(createOwnershipSchema, req.body)) });
});

ownershipRouter.get('/:id', requirePermission('ownership:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.getOwnership(companyOf(req).id, id));
});

ownershipRouter.post('/:id/transfer', requirePermission('ownership:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(transferOwnershipSchema, req.body);
  res.status(201).json(await service.transferOwnership(req, companyOf(req).id, actorOf(req), id, input));
});

ownershipRouter.patch('/:id/verification', requirePermission('ownership:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { status } = parse(ownershipVerificationSchema, req.body);
  res.json(await service.setVerification(req, companyOf(req).id, id, status));
});
