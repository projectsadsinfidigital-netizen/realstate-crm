/**
 * Property inventory.
 *  - total price is always computed here (area × rate with unit conversion), never taken from the client
 *  - price-affecting fields are locked once a property is RESERVED / BOOKED / SOLD
 *  - manual status changes: AVAILABLE ↔ BLOCKED, AVAILABLE/BLOCKED → CANCELLED, CANCELLED → AVAILABLE.
 *    RESERVED / BOOKED / SOLD are owned by the booking workflow (Phase 4)
 *  - every change uses optimistic locking on `version` so two people cannot overwrite each other
 *  - duplicate plot numbers per project + layout are rejected (DB partial unique index)
 */
import type { Request } from 'express';
import type { z } from 'zod';
import type {
  PropertyDto,
  PropertyInput,
  PropertyStatus,
  bulkPlotsSchema,
  propertyListQuerySchema,
  propertyStatusSchema,
  updatePropertySchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { dec } from '../../shared/counters.js';
import { diff } from '../../shared/history.js';
import { inAssignedProjects } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';
import { calculateTotalPrice } from './pricing.js';

const include = { project: { select: { projectName: true } }, layout: { select: { layoutName: true } } } as const;
type Row = Prisma.PropertyGetPayload<{ include: typeof include }>;

export function toPropertyDto(p: Row): PropertyDto {
  return {
    id: p.id,
    projectId: p.projectId,
    projectName: p.project.projectName,
    layoutId: p.layoutId,
    layoutName: p.layout?.layoutName ?? null,
    buildingId: p.buildingId,
    propertyCode: p.propertyCode,
    propertyType: p.propertyType,
    plotNumber: p.plotNumber,
    unitNumber: p.unitNumber,
    block: p.block,
    floorNumber: p.floorNumber,
    area: dec(p.area, 4)!,
    areaUnit: p.areaUnit,
    carpetArea: dec(p.carpetArea, 4),
    builtUpArea: dec(p.builtUpArea, 4),
    ratePerUnit: dec(p.ratePerUnit)!,
    rateUnit: p.rateUnit,
    totalPrice: dec(p.totalPrice)!,
    facing: p.facing,
    commercialUsage: p.commercialUsage,
    description: p.description,
    status: p.status,
    version: p.version,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

const PRICE_FIELDS = ['area', 'areaUnit', 'ratePerUnit', 'rateUnit'] as const;
const LOCKED_STATUSES: PropertyStatus[] = ['RESERVED', 'BOOKED', 'SOLD'];
const MANUAL_TRANSITIONS: Record<string, PropertyStatus[]> = {
  AVAILABLE: ['BLOCKED', 'CANCELLED'],
  BLOCKED: ['AVAILABLE', 'CANCELLED'],
  CANCELLED: ['AVAILABLE'],
};

function requireIdentifier(type: string, plotNumber?: string | null, unitNumber?: string | null) {
  if ((type === 'PLOT' || type === 'LAND') && !plotNumber) throw badRequest('A plot / survey number is required for land and plots.');
  if (['FLAT', 'APARTMENT', 'COMMERCIAL_SHOP', 'OFFICE'].includes(type) && !unitNumber) {
    throw badRequest('A unit / shop / office number is required for this property type.');
  }
}

async function checkProjectAndLayout(tx: Tx, companyId: string, projectId: string, layoutId: string | null | undefined) {
  const project = await tx.project.findFirst({ where: { id: projectId, companyId } });
  if (!project) throw notFound('Project');
  if (project.archivedAt) throw new AppError(409, 'ARCHIVED', 'The project is archived.');
  if (layoutId) {
    const layout = await tx.layout.findFirst({ where: { id: layoutId, companyId } });
    if (!layout || layout.projectId !== projectId) throw badRequest('The layout does not belong to this project.');
  }
}

/** Returns the building's name (used as the unit's block) after checking it belongs to the project. */
async function checkBuilding(tx: Tx, companyId: string, projectId: string, buildingId: string, floor: number | null | undefined) {
  const b = await tx.building.findFirst({ where: { id: buildingId, companyId } });
  if (!b || b.projectId !== projectId) throw badRequest('The building does not belong to this project.');
  if (b.archivedAt) throw new AppError(409, 'ARCHIVED', 'The building is archived.');
  if (floor !== null && floor !== undefined && (floor > b.floorsAboveGround || floor < -b.basements)) {
    throw badRequest(`Floor ${floor} is outside this building (−${b.basements} to ${b.floorsAboveGround}).`);
  }
  return b.name;
}

/** Turns a unique-violation into a friendly 409 (property code or plot number). */
async function guardUnique<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict('A property with this code or plot number already exists in this project/layout.', 'DUPLICATE');
    }
    throw err;
  }
}

function buildWhere(companyId: string, q: z.infer<typeof propertyListQuerySchema>): Prisma.PropertyWhereInput {
  return {
    companyId,
    ...inAssignedProjects(),
    ...(q.projectId ? { projectId: q.projectId } : {}),
    ...(q.layoutId ? { layoutId: q.layoutId } : {}),
    ...(q.buildingId ? { buildingId: q.buildingId } : {}),
    ...(q.propertyType ? { propertyType: q.propertyType } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.minPrice || q.maxPrice
      ? {
          totalPrice: {
            ...(q.minPrice ? { gte: new Prisma.Decimal(q.minPrice) } : {}),
            ...(q.maxPrice ? { lte: new Prisma.Decimal(q.maxPrice) } : {}),
          },
        }
      : {}),
    ...(q.search
      ? {
          OR: [
            { propertyCode: { contains: q.search, mode: 'insensitive' } },
            { plotNumber: { contains: q.search, mode: 'insensitive' } },
            { unitNumber: { contains: q.search, mode: 'insensitive' } },
            { block: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

export async function listProperties(companyId: string, q: z.infer<typeof propertyListQuerySchema>) {
  const where = buildWhere(companyId, q);
  return db.tenant(companyId, async (tx) => {
    const [rows, total, sum] = await Promise.all([
      tx.property.findMany({
        where,
        include,
        orderBy: [{ projectId: 'asc' }, { propertyCode: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      tx.property.count({ where }),
      tx.property.aggregate({ where, _sum: { totalPrice: true } }),
    ]);
    return {
      data: rows.map(toPropertyDto),
      page: q.page,
      pageSize: q.pageSize,
      total,
      totalValue: (sum._sum.totalPrice ?? new Prisma.Decimal(0)).toFixed(2),
    };
  });
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection and quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Property availability report as CSV (all matching rows, max 10,000). */
export async function propertiesCsv(companyId: string, q: z.infer<typeof propertyListQuerySchema>) {
  const rows = await db.tenant(companyId, (tx) =>
    tx.property.findMany({ where: buildWhere(companyId, q), include, orderBy: [{ projectId: 'asc' }, { propertyCode: 'asc' }], take: 10_000 }),
  );
  const header = ['Project', 'Layout', 'Property code', 'Type', 'Plot no.', 'Unit no.', 'Block', 'Floor', 'Area', 'Area unit', 'Rate', 'Rate unit', 'Total price', 'Facing', 'Status'];
  const lines = rows.map((r) =>
    [r.project.projectName, r.layout?.layoutName, r.propertyCode, r.propertyType, r.plotNumber, r.unitNumber, r.block, r.floorNumber,
      dec(r.area, 4), r.areaUnit, dec(r.ratePerUnit), r.rateUnit, dec(r.totalPrice), r.facing, r.status].map(csvCell).join(','),
  );
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

export async function getProperty(companyId: string, id: string) {
  const p = await db.tenant(companyId, (tx) => tx.property.findFirst({ where: { id, companyId }, include }));
  if (!p) throw notFound('Property');
  return toPropertyDto(p);
}

export async function createProperty(req: Request, companyId: string, input: PropertyInput) {
  requireIdentifier(input.propertyType, input.plotNumber, input.unitNumber);
  const rateUnit = input.rateUnit ?? input.areaUnit;
  const created = await guardUnique(() =>
    db.tenant(companyId, async (tx) => {
      await assertWithinLimit(tx, companyId, 'properties');
      await checkProjectAndLayout(tx, companyId, input.projectId, input.layoutId);
      const block = input.buildingId ? await checkBuilding(tx, companyId, input.projectId, input.buildingId, input.floorNumber) : input.block;
      const p = await tx.property.create({
        data: {
          ...input,
          block,
          companyId,
          layoutId: input.layoutId ?? null,
          buildingId: input.buildingId ?? null,
          rateUnit,
          area: new Prisma.Decimal(input.area),
          ratePerUnit: new Prisma.Decimal(input.ratePerUnit),
          carpetArea: input.carpetArea ? new Prisma.Decimal(input.carpetArea) : null,
          builtUpArea: input.builtUpArea ? new Prisma.Decimal(input.builtUpArea) : null,
          totalPrice: calculateTotalPrice(input.area, input.areaUnit, input.ratePerUnit, rateUnit),
        },
        include,
      });
      await writeAudit(tx, req, {
        companyId,
        action: 'PROPERTY_CREATED',
        entityType: 'Property',
        entityId: p.id,
        metadata: { propertyCode: p.propertyCode, totalPrice: p.totalPrice.toFixed(2) },
      });
      return p;
    }),
  );
  return toPropertyDto(created);
}

export async function bulkCreatePlots(req: Request, companyId: string, input: z.infer<typeof bulkPlotsSchema>) {
  const rateUnit = input.rateUnit ?? input.areaUnit;
  const count = input.to - input.from + 1;
  const totalPrice = calculateTotalPrice(input.area, input.areaUnit, input.ratePerUnit, rateUnit);
  return guardUnique(() =>
    db.tenant(companyId, async (tx) => {
      await assertWithinLimit(tx, companyId, 'properties', count);
      await checkProjectAndLayout(tx, companyId, input.projectId, input.layoutId);
      const data = Array.from({ length: count }, (_, i) => {
        const n = String(input.from + i);
        return {
          companyId,
          projectId: input.projectId,
          layoutId: input.layoutId ?? null,
          propertyCode: `${input.codePrefix}-${n}`,
          propertyType: 'PLOT' as const,
          plotNumber: n,
          area: new Prisma.Decimal(input.area),
          areaUnit: input.areaUnit,
          ratePerUnit: new Prisma.Decimal(input.ratePerUnit),
          rateUnit,
          totalPrice,
          facing: input.facing,
        };
      });
      const res = await tx.property.createMany({ data });
      await writeAudit(tx, req, {
        companyId,
        action: 'PROPERTIES_BULK_CREATED',
        entityType: 'Project',
        entityId: input.projectId,
        metadata: { codePrefix: input.codePrefix, from: input.from, to: input.to, count: res.count },
      });
      return { created: res.count };
    }),
  );
}

export async function updateProperty(req: Request, companyId: string, id: string, input: z.infer<typeof updatePropertySchema>) {
  const updated = await guardUnique(() =>
    db.tenant(companyId, async (tx) => {
      const before = await tx.property.findFirst({ where: { id, companyId } });
      if (!before) throw notFound('Property');
      const touchesPrice = PRICE_FIELDS.some((f) => input[f] !== undefined);
      if (touchesPrice && LOCKED_STATUSES.includes(before.status)) {
        throw new AppError(409, 'PRICE_LOCKED', `The price cannot change while the property is ${before.status.toLowerCase()}.`);
      }
      if (input.layoutId !== undefined) await checkProjectAndLayout(tx, companyId, before.projectId, input.layoutId);
      const buildingId = input.buildingId !== undefined ? input.buildingId : before.buildingId;
      if (buildingId && (input.buildingId !== undefined || input.floorNumber !== undefined)) {
        input = { ...input, block: await checkBuilding(tx, companyId, before.projectId, buildingId, input.floorNumber !== undefined ? input.floorNumber : before.floorNumber) };
      }
      const type = input.propertyType ?? before.propertyType;
      requireIdentifier(
        type,
        input.plotNumber !== undefined ? input.plotNumber : before.plotNumber,
        input.unitNumber !== undefined ? input.unitNumber : before.unitNumber,
      );

      const area = input.area ?? before.area.toFixed(4);
      const areaUnit = input.areaUnit ?? before.areaUnit;
      const rate = input.ratePerUnit ?? before.ratePerUnit.toFixed(2);
      const rateUnit = input.rateUnit ?? before.rateUnit;
      const decimalField = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Prisma.Decimal(v));

      const data: Prisma.PropertyUncheckedUpdateInput = {
        ...Object.fromEntries(
          Object.entries(input).filter(([k, v]) => v !== undefined && !['area', 'ratePerUnit', 'carpetArea', 'builtUpArea'].includes(k)),
        ),
        ...(input.area !== undefined ? { area: new Prisma.Decimal(input.area) } : {}),
        ...(input.ratePerUnit !== undefined ? { ratePerUnit: new Prisma.Decimal(input.ratePerUnit) } : {}),
        ...(input.carpetArea !== undefined ? { carpetArea: decimalField(input.carpetArea) } : {}),
        ...(input.builtUpArea !== undefined ? { builtUpArea: decimalField(input.builtUpArea) } : {}),
        totalPrice: calculateTotalPrice(area, areaUnit, rate, rateUnit),
        version: { increment: 1 },
      };
      const p = await tx.property.update({ where: { id }, data, include });
      await writeAudit(tx, req, {
        companyId,
        action: 'PROPERTY_UPDATED',
        entityType: 'Property',
        entityId: id,
        metadata: JSON.parse(JSON.stringify(diff(before, { ...input, totalPrice: p.totalPrice.toFixed(2) }))),
      });
      return p;
    }),
  );
  return toPropertyDto(updated);
}

export async function changeStatus(req: Request, companyId: string, id: string, input: z.infer<typeof propertyStatusSchema>) {
  const updated = await db.tenant(companyId, async (tx) => {
    const p = await tx.property.findFirst({ where: { id, companyId } });
    if (!p) throw notFound('Property');
    if (!MANUAL_TRANSITIONS[p.status]?.includes(input.status)) {
      throw new AppError(
        409,
        'INVALID_TRANSITION',
        LOCKED_STATUSES.includes(p.status)
          ? `A ${p.status.toLowerCase()} property can only be changed through its booking.`
          : `Cannot change from ${p.status} to ${input.status}.`,
      );
    }
    // Optimistic lock: fails if anyone changed the property since the client loaded it.
    const res = await tx.property.updateMany({
      where: { id, companyId, version: input.version, status: p.status },
      data: { status: input.status, version: { increment: 1 } },
    });
    if (res.count === 0) throw new AppError(409, 'STALE', 'This property was changed by someone else. Reload and try again.');
    if (input.status === 'AVAILABLE') await assertWithinLimit(tx, companyId, 'properties', 0);
    await writeAudit(tx, req, {
      companyId,
      action: 'PROPERTY_STATUS_CHANGED',
      entityType: 'Property',
      entityId: id,
      metadata: { from: p.status, to: input.status, reason: input.reason },
    });
    return tx.property.findUniqueOrThrow({ where: { id }, include });
  });
  return toPropertyDto(updated);
}
