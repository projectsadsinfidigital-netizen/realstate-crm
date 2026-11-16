import { Router, type Request, type Response } from 'express';
import { projectListQuerySchema, projectSchema, updateProjectSchema, uuidParamSchema } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';
import { entityHistory } from '../../shared/history.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './projects.service.js';

export const projectsRouter = Router();
projectsRouter.use(requireModule('projects'));

projectsRouter.get('/', requirePermission('projects:read'), async (req: Request, res: Response) => {
  res.json(await service.listProjects(companyOf(req).id, parse(projectListQuerySchema, req.query)));
});

projectsRouter.post('/', requirePermission('projects:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createProject(req, companyOf(req).id, parse(projectSchema, req.body)));
});

projectsRouter.get('/:id', requirePermission('projects:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.getProject(companyOf(req).id, id));
});

projectsRouter.patch('/:id', requirePermission('projects:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.updateProject(req, companyOf(req).id, id, parse(updateProjectSchema, req.body)));
});

/** DELETE archives the project (nothing is ever hard-deleted). */
projectsRouter.delete('/:id', requirePermission('projects:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.setArchived(req, companyOf(req).id, id, true));
});

projectsRouter.post('/:id/restore', requirePermission('projects:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.setArchived(req, companyOf(req).id, id, false));
});

projectsRouter.get('/:id/history', requirePermission('projects:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const data = await db.tenant(companyId, async (tx) => {
    if (!(await tx.project.count({ where: { id, companyId } }))) throw notFound('Project');
    return entityHistory(tx, companyId, 'Project', id);
  });
  res.json({ data });
});
