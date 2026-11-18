import { Router, type Request, type Response } from 'express';
import { layoutListQuerySchema, layoutSchema, updateLayoutSchema, uuidParamSchema, type LayoutDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { AppError, conflict, notFound } from '../../shared/errors.js';
import { diff } from '../../shared/history.js';
import { inAssignedProjects } from '../../shared/scope.js';
import { parse } from '../../shared/validation.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { requireModule } from '../subscriptions/entitlements.js';
import { layoutGrid, resetPositions } from './grid.js';

const include = { project: { select: { projectName: true } }, _count: { select: { properties: true } } } as const;
type Row = Prisma.LayoutGetPayload<{ include: typeof include }>;

const toDto = (l: Row): LayoutDto & { gridColumns: number } => ({
  gridColumns: l.gridColumns,
  id: l.id,
  projectId: l.projectId,
  projectName: l.project.projectName,
  layoutName: l.layoutName,
  layoutCode: l.layoutCode,
  totalPlots: l.totalPlots,
  status: l.status,
  propertyCount: l._count.properties,
  createdAt: l.createdAt.toISOString(),
});

export const layoutsRouter = Router();
layoutsRouter.use(requireModule('property-inventory'));

layoutsRouter.get('/', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const q = parse(layoutListQuerySchema, req.query);
  const companyId = companyOf(req).id;
  const where: Prisma.LayoutWhereInput = {
    companyId,
    ...inAssignedProjects(),
    ...(q.projectId ? { projectId: q.projectId } : {}),
    ...(q.search ? { OR: [{ layoutName: { contains: q.search, mode: 'insensitive' } }, { layoutCode: { contains: q.search, mode: 'insensitive' } }] } : {}),
  };
  const result = await db.tenant(companyId, async (tx) => {
    const [rows, total] = await Promise.all([
      tx.layout.findMany({ where, include, orderBy: [{ projectId: 'asc' }, { layoutCode: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.layout.count({ where }),
    ]);
    return { data: rows.map(toDto), page: q.page, pageSize: q.pageSize, total };
  });
  res.json(result);
});

layoutsRouter.post('/', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const input = parse(layoutSchema, req.body);
  const companyId = companyOf(req).id;
  const layout = await db.tenant(companyId, async (tx) => {
    const project = await tx.project.findFirst({ where: { id: input.projectId, companyId } });
    if (!project) throw notFound('Project');
    if (project.archivedAt) throw new AppError(409, 'ARCHIVED', 'The project is archived.');
    if (await tx.layout.count({ where: { companyId, projectId: input.projectId, layoutCode: input.layoutCode } })) {
      throw conflict(`Layout code ${input.layoutCode} already exists in this project.`, 'DUPLICATE');
    }
    const created = await tx.layout.create({ data: { ...input, companyId }, include });
    await writeAudit(tx, req, {
      companyId,
      action: 'LAYOUT_CREATED',
      entityType: 'Layout',
      entityId: created.id,
      metadata: { projectId: input.projectId, layoutCode: input.layoutCode },
    });
    return created;
  });
  res.status(201).json(toDto(layout));
});

layoutsRouter.get('/:id', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const layout = await db.tenant(companyId, (tx) => tx.layout.findFirst({ where: { id, companyId }, include }));
  if (!layout) throw notFound('Layout');
  res.json(toDto(layout));
});

/** Site-plan grid of a layout. */
layoutsRouter.get('/:id/grid', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await layoutGrid(req, companyOf(req).id, id));
});

/** Clears all manual plot positions – plots go back to plot-number order. */
layoutsRouter.post('/:id/grid/reset', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await resetPositions(req, companyOf(req).id, id));
});

layoutsRouter.patch('/:id', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const input = parse(updateLayoutSchema, req.body);
  const companyId = companyOf(req).id;
  const layout = await db.tenant(companyId, async (tx) => {
    const before = await tx.layout.findFirst({ where: { id, companyId } });
    if (!before) throw notFound('Layout');
    if (input.layoutCode && input.layoutCode !== before.layoutCode) {
      if (await tx.layout.count({ where: { companyId, projectId: before.projectId, layoutCode: input.layoutCode } })) {
        throw conflict(`Layout code ${input.layoutCode} already exists in this project.`, 'DUPLICATE');
      }
    }
    const data = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    const updated = await tx.layout.update({ where: { id }, data, include });
    await writeAudit(tx, req, {
      companyId,
      action: 'LAYOUT_UPDATED',
      entityType: 'Layout',
      entityId: id,
      metadata: JSON.parse(JSON.stringify(diff(before, data))),
    });
    return updated;
  });
  res.json(toDto(layout));
});
