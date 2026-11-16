import { Router, type Request, type Response } from 'express';
import {
  bulkPlotsSchema,
  propertyListQuerySchema,
  propertyPositionSchema,
  propertySchema,
  propertyStatusSchema,
  updatePropertySchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';
import { entityHistory } from '../../shared/history.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './properties.service.js';
import { setPosition } from '../layouts/grid.js';

export const propertiesRouter = Router();
propertiesRouter.use(requireModule('property-inventory'));

/** List with filters. ?format=csv returns the availability report as CSV. */
propertiesRouter.get('/', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const q = parse(propertyListQuerySchema, req.query);
  const companyId = companyOf(req).id;
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="inventory-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${await service.propertiesCsv(companyId, q)}`);
    return;
  }
  res.json(await service.listProperties(companyId, q));
});

propertiesRouter.post('/', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createProperty(req, companyOf(req).id, parse(propertySchema, req.body)));
});

propertiesRouter.post('/bulk', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.bulkCreatePlots(req, companyOf(req).id, parse(bulkPlotsSchema, req.body)));
});

propertiesRouter.get('/:id', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.getProperty(companyOf(req).id, id));
});

propertiesRouter.patch('/:id', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.updateProperty(req, companyOf(req).id, id, parse(updatePropertySchema, req.body)));
});

propertiesRouter.patch('/:id/status', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.changeStatus(req, companyOf(req).id, id, parse(propertyStatusSchema, req.body)));
});

/** Moves a plot on the layout grid ({layoutRow:null, layoutCol:null} = automatic). */
propertiesRouter.patch('/:id/position', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const { layoutRow, layoutCol } = parse(propertyPositionSchema, req.body);
  await setPosition(req, companyOf(req).id, id, layoutRow, layoutCol);
  res.json(await service.getProperty(companyOf(req).id, id));
});

propertiesRouter.get('/:id/history', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const data = await db.tenant(companyId, async (tx) => {
    if (!(await tx.property.count({ where: { id, companyId } }))) throw notFound('Property');
    return entityHistory(tx, companyId, 'Property', id);
  });
  res.json({ data });
});
