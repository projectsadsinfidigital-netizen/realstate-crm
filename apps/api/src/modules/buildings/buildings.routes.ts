import { Router, type Request, type Response } from 'express';
import {
  buildingListQuerySchema,
  buildingSchema,
  bulkUnitsSchema,
  companyArchiveSchema,
  updateBuildingSchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './buildings.service.js';

/** Towers / blocks with floors and units. Part of the property-inventory module. */
export const buildingsRouter = Router();
buildingsRouter.use(requireModule('property-inventory'));

buildingsRouter.get('/', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  res.json(await service.listBuildings(companyOf(req).id, parse(buildingListQuerySchema, req.query)));
});

buildingsRouter.post('/', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createBuilding(req, companyOf(req).id, parse(buildingSchema, req.body)));
});

buildingsRouter.get('/:id', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.getBuilding(companyOf(req).id, id));
});

buildingsRouter.get('/:id/grid', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.buildingGrid(companyOf(req).id, id));
});

buildingsRouter.patch('/:id', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.updateBuilding(req, companyOf(req).id, id, parse(updateBuildingSchema, req.body)));
});

buildingsRouter.post('/:id/units', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.status(201).json(await service.bulkCreateUnits(req, companyOf(req).id, id, parse(bulkUnitsSchema, req.body)));
});

/** Archive ("delete") / restore – a reason is required and audited. */
buildingsRouter.post('/:id/archive', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { reason } = parse(companyArchiveSchema, req.body);
  res.json(await service.setArchived(req, companyOf(req).id, id, true, reason));
});

buildingsRouter.post('/:id/restore', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { reason } = parse(companyArchiveSchema, req.body);
  res.json(await service.setArchived(req, companyOf(req).id, id, false, reason));
});
