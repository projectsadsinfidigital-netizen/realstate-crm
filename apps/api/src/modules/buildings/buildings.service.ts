/**
 * Buildings (towers / blocks) and their floor-by-floor unit grid.
 *  - floors run from -basements … floorsAboveGround (0 = ground)
 *  - units are ordinary properties with buildingId + floorNumber + unitNumber
 *  - bulk creation counts against the "properties" package limit, atomically
 *  - buildings are archived (with restore), never deleted
 */
import type { Request } from 'express';
import {
  floorLabel,
  unitNumberFor,
  type BuildingDto,
  type BuildingGridDto,
  type BuildingInput,
  type BulkUnitsInput,
} from '@rems/shared-types';
import type { z } from 'zod';
import type { buildingListQuerySchema, updateBuildingSchema } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { dec } from '../../shared/counters.js';
import { diff } from '../../shared/history.js';
import { inAssignedProjects } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';
import { calculateTotalPrice } from '../properties/pricing.js';

const include = { project: { select: { projectName: true } } } as const;
type Row = Prisma.BuildingGetPayload<{ include: typeof include }>;

async function unitCounts(tx: Tx, companyId: string, ids: string[]) {
  const groups = ids.length
    ? await tx.property.groupBy({ by: ['buildingId', 'status'], where: { companyId, buildingId: { in: ids } }, _count: { _all: true } })
    : [];
  const out = new Map<string, BuildingDto['units']>();
  for (const id of ids) out.set(id, { total: 0, available: 0, booked: 0, sold: 0, other: 0 });
  for (const g of groups) {
    const c = out.get(g.buildingId!)!;
    const n = g._count._all;
    c.total += n;
    if (g.status === 'AVAILABLE') c.available += n;
    else if (g.status === 'BOOKED' || g.status === 'RESERVED') c.booked += n;
    else if (g.status === 'SOLD') c.sold += n;
    else c.other += n;
  }
  return out;
}

const toDto = (b: Row, units: BuildingDto['units']): BuildingDto => ({
  id: b.id,
  projectId: b.projectId,
  projectName: b.project.projectName,
  name: b.name,
  code: b.code,
  floorsAboveGround: b.floorsAboveGround,
  basements: b.basements,
  description: b.description,
  archivedAt: b.archivedAt?.toISOString() ?? null,
  createdAt: b.createdAt.toISOString(),
  units,
});

async function findBuilding(tx: Tx, companyId: string, id: string) {
  const b = await tx.building.findFirst({ where: { id, companyId }, include });
  if (!b) throw notFound('Building');
  return b;
}

export async function listBuildings(companyId: string, q: z.infer<typeof buildingListQuerySchema>) {
  const where: Prisma.BuildingWhereInput = {
    companyId,
    ...inAssignedProjects(),
    ...(q.projectId ? { projectId: q.projectId } : {}),
    archivedAt: q.archived === 'true' ? { not: null } : null,
    ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } : {}),
  };
  return db.tenant(companyId, async (tx) => {
    const [rows, total] = await Promise.all([
      tx.building.findMany({ where, include, orderBy: [{ projectId: 'asc' }, { name: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.building.count({ where }),
    ]);
    const counts = await unitCounts(tx, companyId, rows.map((r) => r.id));
    return { data: rows.map((r) => toDto(r, counts.get(r.id)!)), page: q.page, pageSize: q.pageSize, total };
  });
}

export async function getBuilding(companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => {
    const b = await findBuilding(tx, companyId, id);
    return toDto(b, (await unitCounts(tx, companyId, [id])).get(id)!);
  });
}

async function guardCode<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict('A building with this code already exists in the project, or a unit number is repeated on a floor.', 'DUPLICATE');
    }
    throw err;
  }
}

export async function createBuilding(req: Request, companyId: string, input: BuildingInput) {
  return guardCode(() =>
    db.tenant(companyId, async (tx) => {
      const project = await tx.project.findFirst({ where: { id: input.projectId, companyId } });
      if (!project) throw notFound('Project');
      if (project.archivedAt) throw new AppError(409, 'ARCHIVED', 'The project is archived.');
      const b = await tx.building.create({ data: { ...input, companyId }, include });
      await writeAudit(tx, req, { companyId, action: 'BUILDING_CREATED', entityType: 'Building', entityId: b.id, metadata: { projectId: input.projectId, code: b.code } });
      return toDto(b, { total: 0, available: 0, booked: 0, sold: 0, other: 0 });
    }),
  );
}

export async function updateBuilding(req: Request, companyId: string, id: string, input: z.infer<typeof updateBuildingSchema>) {
  return guardCode(() =>
    db.tenant(companyId, async (tx) => {
      const before = await findBuilding(tx, companyId, id);
      if (before.archivedAt) throw new AppError(409, 'ARCHIVED', 'Restore the building before editing it.');
      const data = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      // Floors cannot be removed while units are on them.
      const top = input.floorsAboveGround ?? before.floorsAboveGround;
      const base = input.basements ?? before.basements;
      const outside = await tx.property.count({ where: { companyId, buildingId: id, OR: [{ floorNumber: { gt: top } }, { floorNumber: { lt: -base } }] } });
      if (outside) throw badRequest(`${outside} unit(s) are on floors outside the new range. Move them first.`);
      const b = await tx.building.update({ where: { id }, data, include });
      // Keep the free-text block of its units in step with the name.
      if (input.name && input.name !== before.name) await tx.property.updateMany({ where: { companyId, buildingId: id }, data: { block: input.name } });
      await writeAudit(tx, req, { companyId, action: 'BUILDING_UPDATED', entityType: 'Building', entityId: id, metadata: JSON.parse(JSON.stringify(diff(before, data))) });
      return toDto(b, (await unitCounts(tx, companyId, [id])).get(id)!);
    }),
  );
}

export async function setArchived(req: Request, companyId: string, id: string, archive: boolean, reason: string) {
  return db.tenant(companyId, async (tx) => {
    const b = await findBuilding(tx, companyId, id);
    if (archive === !!b.archivedAt) throw new AppError(409, 'NO_CHANGE', archive ? 'The building is already archived.' : 'The building is not archived.');
    if (archive) {
      const active = await tx.property.count({ where: { companyId, buildingId: id, status: { in: ['RESERVED', 'BOOKED'] } } });
      if (active) throw new AppError(409, 'HAS_ACTIVE_BOOKINGS', `${active} unit(s) in this building are reserved or booked.`);
    }
    const updated = await tx.building.update({ where: { id }, data: { archivedAt: archive ? new Date() : null }, include });
    await writeAudit(tx, req, { companyId, action: archive ? 'BUILDING_ARCHIVED' : 'BUILDING_RESTORED', entityType: 'Building', entityId: id, metadata: { reason } });
    return toDto(updated, (await unitCounts(tx, companyId, [id])).get(id)!);
  });
}

/** Creates units floor by floor. All or nothing; respects the properties limit. */
export async function bulkCreateUnits(req: Request, companyId: string, id: string, input: BulkUnitsInput) {
  const rateUnit = input.rateUnit ?? input.areaUnit;
  const totalPrice = calculateTotalPrice(input.area, input.areaUnit, input.ratePerUnit, rateUnit);
  return guardCode(() =>
    db.tenant(companyId, async (tx) => {
      const b = await findBuilding(tx, companyId, id);
      if (b.archivedAt) throw new AppError(409, 'ARCHIVED', 'The building is archived.');
      if (input.floorFrom < -b.basements || input.floorTo > b.floorsAboveGround) {
        throw badRequest(`Floors must be between ${floorLabel(-b.basements)} and ${floorLabel(b.floorsAboveGround)}.`);
      }
      const prefix = input.codePrefix ?? b.code;
      const data: Prisma.PropertyCreateManyInput[] = [];
      for (let floor = input.floorFrom; floor <= input.floorTo; floor++) {
        for (let n = 1; n <= input.unitsPerFloor; n++) {
          const unitNumber = unitNumberFor(floor, n);
          data.push({
            companyId,
            projectId: b.projectId,
            buildingId: b.id,
            block: b.name,
            floorNumber: floor,
            unitNumber,
            propertyCode: `${prefix}-${unitNumber}`,
            propertyType: input.propertyType,
            area: new Prisma.Decimal(input.area),
            areaUnit: input.areaUnit,
            carpetArea: input.carpetArea ? new Prisma.Decimal(input.carpetArea) : null,
            ratePerUnit: new Prisma.Decimal(input.ratePerUnit),
            rateUnit,
            totalPrice,
            facing: input.facing,
          });
        }
      }
      await assertWithinLimit(tx, companyId, 'properties', data.length);
      const res = await tx.property.createMany({ data });
      await writeAudit(tx, req, {
        companyId,
        action: 'BUILDING_UNITS_CREATED',
        entityType: 'Building',
        entityId: id,
        metadata: { floorFrom: input.floorFrom, floorTo: input.floorTo, unitsPerFloor: input.unitsPerFloor, count: res.count, prefix },
      });
      return { created: res.count };
    }),
  );
}

/** Floor-by-floor view: top floor first, units in unit-number order. */
export async function buildingGrid(companyId: string, id: string): Promise<BuildingGridDto> {
  return db.tenant(companyId, async (tx) => {
    const b = await findBuilding(tx, companyId, id);
    const units = await tx.property.findMany({
      where: { companyId, buildingId: id },
      select: { id: true, propertyCode: true, unitNumber: true, propertyType: true, area: true, areaUnit: true, totalPrice: true, status: true, floorNumber: true },
    });
    const counts = (await unitCounts(tx, companyId, [id])).get(id)!;
    const floorsWithUnits = units.map((u) => u.floorNumber ?? 0);
    const top = Math.max(b.floorsAboveGround, ...floorsWithUnits);
    const bottom = Math.min(-b.basements, ...floorsWithUnits);
    const floors: BuildingGridDto['floors'] = [];
    for (let f = top; f >= bottom; f--) {
      floors.push({
        floor: f,
        label: floorLabel(f),
        units: units
          .filter((u) => (u.floorNumber ?? 0) === f)
          .sort((x, y) => (x.unitNumber ?? x.propertyCode).localeCompare(y.unitNumber ?? y.propertyCode, undefined, { numeric: true }))
          .map((u) => ({
            id: u.id,
            propertyCode: u.propertyCode,
            unitNumber: u.unitNumber,
            propertyType: u.propertyType,
            area: dec(u.area, 4)!,
            areaUnit: u.areaUnit,
            totalPrice: dec(u.totalPrice)!,
            status: u.status,
          })),
      });
    }
    return { building: toDto(b, counts), floors };
  });
}
