import { Router, type Request, type Response } from 'express';
import { updateRoleSchema, uuidParamSchema } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import * as controller from './roles.controller.js';
import * as service from './roles.service.js';

export const rolesRouter = Router();

rolesRouter.get('/', requirePermission('roles:read'), controller.list);
// roles:manage is owner-only: the owner decides what admins may do.
rolesRouter.post('/', requirePermission('roles:manage'), controller.create);

rolesRouter.patch('/:id', requirePermission('roles:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.updateRole(req, companyOf(req).id, actorOf(req), id, parse(updateRoleSchema, req.body)));
});

rolesRouter.delete('/:id', requirePermission('roles:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  await service.deleteRole(req, companyOf(req).id, id);
  res.status(204).end();
});

export const permissionsRouter = Router();

permissionsRouter.get('/', requirePermission('roles:read'), controller.permissions);
