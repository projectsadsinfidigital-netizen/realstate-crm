import { Router, type Request, type Response } from 'express';
import { createUserSchema, updateUserSchema, uuidParamSchema } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import * as controller from './users.controller.js';
import { createUser, updateUser } from './users.manage.js';

/** Mounted under the company router (tenant + auth + subscription guard already applied). */
export const usersRouter = Router();

usersRouter.get('/', requirePermission('users:read'), controller.list);
usersRouter.get('/:id', requirePermission('users:read'), controller.get);

usersRouter.post('/', requirePermission('users:manage'), async (req: Request, res: Response) => {
  const input = parse(createUserSchema, req.body);
  res.status(201).json(await createUser(req, companyOf(req).id, actorOf(req), input));
});

usersRouter.patch('/:id', requirePermission('users:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(updateUserSchema, req.body);
  res.json(await updateUser(req, companyOf(req).id, actorOf(req), id, input));
});
