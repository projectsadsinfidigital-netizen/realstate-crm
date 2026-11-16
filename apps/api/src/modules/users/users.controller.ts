import type { Request, Response } from 'express';
import { paginationQuerySchema, uuidParamSchema } from '@rems/shared-types';
import { companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import * as service from './users.service.js';

export async function list(req: Request, res: Response) {
  const q = parse(paginationQuerySchema, req.query);
  res.json(await service.listUsers(companyOf(req).id, q));
}

export async function get(req: Request, res: Response) {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.getUser(companyOf(req).id, id));
}
