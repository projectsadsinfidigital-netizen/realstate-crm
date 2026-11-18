/**
 * Site-plan plot grid. Plots with an explicit (row, col) keep it; the rest are placed in free
 * cells row by row, ordered by plot number (natural sort: 2 before 10).
 */
import type { Request } from 'express';
import type { LayoutGridDto } from '@rems/shared-types';
import { db } from '../../shared/db.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { Prisma } from '../../generated/prisma/client.js';

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export async function layoutGrid(req: Request, companyId: string, layoutId: string): Promise<LayoutGridDto> {
  return db.tenant(companyId, async (tx) => {
    const layout = await tx.layout.findFirst({ where: { id: layoutId, companyId }, include: { project: { select: { projectName: true } } } });
    if (!layout) throw notFound('Layout');
    const showCustomers = req.actor!.permissions.has('customers:read');
    const plots = await tx.property.findMany({
      where: { companyId, layoutId, status: { not: 'CANCELLED' } },
      include: {
        bookings: {
          where: { status: { in: ['PENDING', 'CONFIRMED', 'COMPLETED'] } },
          select: { id: true, customer: { select: { fullName: true } } },
          take: 1,
        },
      },
    });
    const cols = layout.gridColumns;
    const taken = new Set<string>();
    const placed: { p: (typeof plots)[number]; row: number; col: number; explicit: boolean }[] = [];
    for (const p of plots) {
      if (p.layoutRow !== null && p.layoutCol !== null && p.layoutCol < cols) {
        taken.add(`${p.layoutRow}:${p.layoutCol}`);
        placed.push({ p, row: p.layoutRow, col: p.layoutCol, explicit: true });
      }
    }
    const auto = plots
      .filter((p) => !placed.some((x) => x.p.id === p.id))
      .sort((a, b) => natural.compare(a.plotNumber ?? a.propertyCode, b.plotNumber ?? b.propertyCode));
    let cell = 0;
    for (const p of auto) {
      while (taken.has(`${Math.floor(cell / cols)}:${cell % cols}`)) cell++;
      const row = Math.floor(cell / cols);
      const col = cell % cols;
      taken.add(`${row}:${col}`);
      placed.push({ p, row, col, explicit: false });
      cell++;
    }
    const rows = placed.reduce((m, x) => Math.max(m, x.row + 1), 0);
    return {
      layout: {
        id: layout.id,
        layoutName: layout.layoutName,
        layoutCode: layout.layoutCode,
        gridColumns: cols,
        projectId: layout.projectId,
        projectName: layout.project.projectName,
      },
      plots: placed.map(({ p, row, col, explicit }) => ({
        id: p.id,
        propertyCode: p.propertyCode,
        plotNumber: p.plotNumber,
        area: p.area.toFixed(4),
        areaUnit: p.areaUnit,
        totalPrice: p.totalPrice.toFixed(2),
        status: p.status,
        row,
        col,
        placed: explicit,
        facing: p.facing,
        bookingId: p.bookings[0]?.id ?? null,
        customerName: showCustomers ? (p.bookings[0]?.customer.fullName ?? null) : null,
      })),
      rows,
    };
  });
}

/** Puts every plot of the layout back into automatic plot-number order (clears manual positions). */
export async function resetPositions(req: Request, companyId: string, layoutId: string) {
  return db.tenant(companyId, async (tx) => {
    const layout = await tx.layout.findFirst({ where: { id: layoutId, companyId } });
    if (!layout) throw notFound('Layout');
    const res = await tx.property.updateMany({
      where: { companyId, layoutId, OR: [{ layoutRow: { not: null } }, { layoutCol: { not: null } }] },
      data: { layoutRow: null, layoutCol: null },
    });
    await writeAudit(tx, req, { companyId, action: 'LAYOUT_GRID_RESET', entityType: 'Layout', entityId: layoutId, metadata: { plotsReset: res.count } });
    return { reset: res.count };
  });
}

/** Moves a plot to a cell (or back to automatic placement with nulls). */
export async function setPosition(req: Request, companyId: string, propertyId: string, row: number | null, col: number | null) {
  if ((row === null) !== (col === null)) throw badRequest('Give both row and column, or neither.');
  try {
    await db.tenant(companyId, async (tx) => {
      const p = await tx.property.findFirst({ where: { id: propertyId, companyId }, include: { layout: true } });
      if (!p) throw notFound('Property');
      if (!p.layout) throw badRequest('Only properties inside a layout have a grid position.');
      if (col !== null && col >= p.layout.gridColumns) throw badRequest(`The layout has ${p.layout.gridColumns} columns (0–${p.layout.gridColumns - 1}).`);
      await tx.property.update({ where: { id: propertyId }, data: { layoutRow: row, layoutCol: col } });
      await writeAudit(tx, req, { companyId, action: 'PROPERTY_GRID_MOVED', entityType: 'Property', entityId: propertyId, metadata: { row, col } });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(409, 'CELL_TAKEN', 'Another plot already occupies that cell.');
    }
    throw err;
  }
}
