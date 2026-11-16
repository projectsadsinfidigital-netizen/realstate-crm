import type { Request, Response } from 'express';
import { createRoleSchema } from '@rems/shared-types';
import { actorOf, companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import * as service from './roles.service.js';

export async function list(req: Request, res: Response) {
  res.json({ data: await service.listRoles(companyOf(req).id) });
}

export async function permissions(req: Request, res: Response) {
  res.json({ data: await service.listCompanyPermissions(companyOf(req).id) });
}

export async function create(req: Request, res: Response) {
  const input = parse(createRoleSchema, req.body);
  const role = await service.createRole(req, companyOf(req).id, actorOf(req), input);
  res.status(201).json(role);
}
