import type { Request } from 'express';
import {
  PROPERTY_STATUSES,
  type Paginated,
  type ProjectDto,
  type ProjectInput,
  type PropertyStatus,
} from '@rems/shared-types';
import type { z } from 'zod';
import type { projectListQuerySchema, updateProjectSchema } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, conflict, notFound } from '../../shared/errors.js';
import { day, iso, toDate } from '../../shared/counters.js';
import { diff } from '../../shared/history.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';
import { assignedProjectsWhere } from '../../shared/scope.js';

type ProjectRow = Prisma.ProjectGetPayload<{ include: { _count: { select: { layouts: true } } } }>;
type Inventory = ProjectDto['inventory'];

const emptyInventory = (): Inventory => ({
  ...(Object.fromEntries(PROPERTY_STATUSES.map((s) => [s, 0])) as Record<PropertyStatus, number>),
  total: 0,
  totalValue: '0.00',
});

async function inventoryFor(tx: Tx, companyId: string, projectIds: string[]) {
  const groups = await tx.property.groupBy({
    by: ['projectId', 'status'],
    where: { companyId, projectId: { in: projectIds } },
    _count: true,
    _sum: { totalPrice: true },
  });
  const map = new Map<string, Inventory>();
  for (const id of projectIds) map.set(id, emptyInventory());
  for (const g of groups) {
    const inv = map.get(g.projectId)!;
    inv[g.status] = g._count;
    inv.total += g._count;
    if (g.status !== 'CANCELLED') {
      inv.totalValue = new Prisma.Decimal(inv.totalValue).add(g._sum.totalPrice ?? 0).toFixed(2);
    }
  }
  return map;
}

function toDto(p: ProjectRow, inventory: Inventory): ProjectDto {
  return {
    id: p.id,
    projectName: p.projectName,
    projectCode: p.projectCode,
    developerName: p.developerName,
    projectType: p.projectType,
    location: p.location,
    address: p.address,
    city: p.city,
    state: p.state,
    pincode: p.pincode,
    description: p.description,
    startDate: day(p.startDate),
    completionDate: day(p.completionDate),
    status: p.status,
    archivedAt: iso(p.archivedAt),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    inventory,
    layoutCount: p._count.layouts,
  };
}

const include = { _count: { select: { layouts: true } } } as const;

function dates(input: Partial<ProjectInput>) {
  const out: { startDate?: Date | null; completionDate?: Date | null } = {};
  if (input.startDate !== undefined) out.startDate = toDate(input.startDate);
  if (input.completionDate !== undefined) out.completionDate = toDate(input.completionDate);
  if (out.startDate && out.completionDate && out.completionDate < out.startDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Completion date cannot be before the start date.');
  }
  return out;
}

export async function listProjects(companyId: string, q: z.infer<typeof projectListQuerySchema>): Promise<Paginated<ProjectDto>> {
  const where: Prisma.ProjectWhereInput = {
    companyId,
    ...assignedProjectsWhere(),
    ...(q.includeArchived ? {} : { archivedAt: null }),
    ...(q.status ? { status: q.status } : {}),
    ...(q.projectType ? { projectType: q.projectType } : {}),
    ...(q.search
      ? {
          OR: [
            { projectName: { contains: q.search, mode: 'insensitive' } },
            { projectCode: { contains: q.search, mode: 'insensitive' } },
            { city: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  return db.tenant(companyId, async (tx) => {
    const [rows, total] = await Promise.all([
      tx.project.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.project.count({ where }),
    ]);
    const inv = await inventoryFor(tx, companyId, rows.map((r) => r.id));
    return { data: rows.map((r) => toDto(r, inv.get(r.id)!)), page: q.page, pageSize: q.pageSize, total };
  });
}

export async function getProject(companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => {
    const p = await tx.project.findFirst({ where: { id, companyId }, include });
    if (!p) throw notFound('Project');
    return toDto(p, (await inventoryFor(tx, companyId, [id])).get(id)!);
  });
}

export async function createProject(req: Request, companyId: string, input: ProjectInput) {
  const id = await db.tenant(companyId, async (tx) => {
    await assertWithinLimit(tx, companyId, 'projects');
    if (await tx.project.count({ where: { companyId, projectCode: input.projectCode } })) {
      throw conflict(`Project code ${input.projectCode} is already used.`, 'DUPLICATE');
    }
    const p = await tx.project.create({ data: { ...input, ...dates(input), companyId } });
    await writeAudit(tx, req, {
      companyId,
      action: 'PROJECT_CREATED',
      entityType: 'Project',
      entityId: p.id,
      metadata: { projectCode: p.projectCode, projectName: p.projectName },
    });
    return p.id;
  });
  return getProject(companyId, id);
}

export async function updateProject(req: Request, companyId: string, id: string, input: z.infer<typeof updateProjectSchema>) {
  await db.tenant(companyId, async (tx) => {
    const before = await tx.project.findFirst({ where: { id, companyId } });
    if (!before) throw notFound('Project');
    if (before.archivedAt) throw new AppError(409, 'ARCHIVED', 'Restore the project before editing it.');
    if (input.projectCode && input.projectCode !== before.projectCode) {
      if (await tx.project.count({ where: { companyId, projectCode: input.projectCode } })) {
        throw conflict(`Project code ${input.projectCode} is already used.`, 'DUPLICATE');
      }
    }
    const merged = {
      startDate: input.startDate !== undefined ? input.startDate : day(before.startDate),
      completionDate: input.completionDate !== undefined ? input.completionDate : day(before.completionDate),
    };
    dates(merged);
    const { startDate: _s, completionDate: _c, ...rest } = input;
    const data = { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), ...dates(input) };
    await tx.project.update({ where: { id }, data });
    await writeAudit(tx, req, {
      companyId,
      action: 'PROJECT_UPDATED',
      entityType: 'Project',
      entityId: id,
      metadata: JSON.parse(JSON.stringify(diff(before, data))),
    });
  });
  return getProject(companyId, id);
}

/** Archive (never delete). Refused while any property in it is reserved, booked or sold. */
export async function setArchived(req: Request, companyId: string, id: string, archived: boolean) {
  await db.tenant(companyId, async (tx) => {
    const p = await tx.project.findFirst({ where: { id, companyId } });
    if (!p) throw notFound('Project');
    if (archived) {
      const committed = await tx.property.count({
        where: { companyId, projectId: id, status: { in: ['RESERVED', 'BOOKED', 'SOLD'] } },
      });
      if (committed) throw new AppError(409, 'PROJECT_IN_USE', `${committed} properties in this project are reserved, booked or sold.`);
    } else {
      await assertWithinLimit(tx, companyId, 'projects');
    }
    await tx.project.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await writeAudit(tx, req, { companyId, action: archived ? 'PROJECT_ARCHIVED' : 'PROJECT_RESTORED', entityType: 'Project', entityId: id });
  });
  return getProject(companyId, id);
}
