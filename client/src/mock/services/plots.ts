import { plotListQuerySchema, plotSchema, plotUpdateSchema } from '@estatepro/shared';
import { z } from 'zod';
import { multiplyArea, toPaise } from '@/lib/money';
import { ApiError, audit, mutate, now, read, uid } from '../db';
import { bookingReceipts } from '../engine';
import { canSeeCustomer, ctx, requirePerm } from '../session';
import type { Plot } from '../types';
import { lookups, matches, notFound, paginate, validate } from './common';

function view(plot: Plot, L: ReturnType<typeof lookups>, showCustomer: (id: string) => boolean) {
  const customer = plot.customerId ? L.customer.get(plot.customerId) : undefined;
  return {
    ...plot,
    projectName: L.project.get(plot.projectId)?.name ?? '—',
    customerName: customer ? (showCustomer(customer.id) ? customer.fullName : 'Reserved') : undefined,
    brokerName: plot.brokerId ? L.broker.get(plot.brokerId)?.fullName : undefined,
  };
}
export type PlotView = ReturnType<typeof view>;

export function listPlots(query: unknown) {
  const c = ctx();
  requirePerm(c, 'plots:read');
  const q = validate(plotListQuerySchema, query ?? {});
  const d = read();
  const L = lookups(d);
  const show = (cid: string) => {
    const cu = L.customer.get(cid);
    return !!cu && canSeeCustomer(c, cu);
  };
  const rows = d.plots
    .filter((p) => (!q.projectId || p.projectId === q.projectId) && (!q.status || p.status === q.status))
    .filter((p) => L.project.get(p.projectId)?.status !== 'ARCHIVED' || q.projectId)
    .map((p) => view(p, L, show))
    .filter((p) => matches(q.search, p.plotNumber, p.projectName, p.customerName, p.brokerName));
  const dir = q.sortDir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    switch (q.sortBy) {
      case 'areaSqFt':
        return (a.areaSqFt - b.areaSqFt) * dir;
      case 'totalPrice':
        return (a.totalPricePaise - b.totalPricePaise) * dir;
      case 'createdAt':
        return a.createdAt.localeCompare(b.createdAt) * dir;
      case 'status':
        return a.status.localeCompare(b.status) * dir;
      default:
        return (a.projectName.localeCompare(b.projectName) || a.plotNumber.localeCompare(b.plotNumber, undefined, { numeric: true })) * dir;
    }
  });
  const counts = { AVAILABLE: 0, BOOKED: 0, SOLD: 0, BLOCKED: 0 } as Record<string, number>;
  rows.forEach((r) => (counts[r.status] += 1));
  return { ...paginate(rows, q.page, q.pageSize), counts };
}

export function getPlot(id: string) {
  const c = ctx();
  requirePerm(c, 'plots:read');
  const d = read();
  const L = lookups(d);
  const plot = d.plots.find((p) => p.id === id) ?? notFound('Plot');
  const show = (cid: string) => {
    const cu = L.customer.get(cid);
    return !!cu && canSeeCustomer(c, cu);
  };
  const booking = plot.bookingId ? L.booking.get(plot.bookingId) : undefined;
  const canSeeBooking = !!booking && show(booking.customerId);
  return {
    plot: view(plot, L, show),
    project: L.project.get(plot.projectId)!,
    customer: plot.customerId && show(plot.customerId) ? L.customer.get(plot.customerId) : undefined,
    broker: plot.brokerId ? L.broker.get(plot.brokerId) : undefined,
    booking: canSeeBooking ? booking : undefined,
    receipts: canSeeBooking ? bookingReceipts(d, booking!.id) : undefined,
    bookingHistory: c.isAdmin
      ? d.bookings
          .filter((b) => b.plotId === id)
          .map((b) => ({ ...b, customerName: L.customer.get(b.customerId)?.fullName, brokerName: L.broker.get(b.brokerId)?.fullName }))
      : [],
    activity: c.isAdmin ? d.auditLogs.filter((a) => a.entityId === id).slice(0, 20) : [],
  };
}

function priceOf(area: string, rate: string) {
  return multiplyArea(Number(area), toPaise(rate));
}

export function createPlot(input: unknown) {
  const c = ctx();
  requirePerm(c, 'plots:write');
  const v = validate(plotSchema, input);
  return mutate((d) => {
    const project = d.projects.find((p) => p.id === v.projectId) ?? notFound('Project');
    if (d.plots.some((p) => p.projectId === v.projectId && p.plotNumber.toLowerCase() === v.plotNumber.toLowerCase()))
      throw new ApiError(409, 'This plot number already exists in the project.', { plotNumber: 'Plot number must be unique within the project' });
    const existing = d.plots.filter((p) => p.projectId === v.projectId);
    const idx = existing.length;
    const plot: Plot = {
      id: uid(),
      projectId: v.projectId,
      plotNumber: v.plotNumber,
      areaSqFt: Number(v.areaSqFt),
      pricePerSqFtPaise: toPaise(v.pricePerSqFt),
      totalPricePaise: priceOf(v.areaSqFt, v.pricePerSqFt), // Total = Area × Rate, computed here only
      status: 'AVAILABLE',
      facing: v.facing,
      notes: v.notes,
      layoutRow: v.layoutRow ?? Math.floor(idx / project.layoutCols),
      layoutCol: v.layoutCol ?? idx % project.layoutCols,
      createdAt: now(),
      updatedAt: now(),
    };
    d.plots.push(plot);
    audit(d, c.actor, 'PLOT_CREATED', 'Plot', plot.id, `Added plot ${plot.plotNumber} to ${project.name}.`);
    return plot;
  });
}

const bulkSchema = z.object({
  projectId: z.string().uuid(),
  prefix: z.string().trim().max(6).default(''),
  startNumber: z.coerce.number().int().min(1),
  count: z.coerce.number().int().min(1).max(500),
  areaSqFt: plotSchema.shape.areaSqFt,
  pricePerSqFt: plotSchema.shape.pricePerSqFt,
  facing: z.string().optional(),
});

export function bulkCreatePlots(input: unknown) {
  const c = ctx();
  requirePerm(c, 'plots:write');
  const v = validate(bulkSchema, input);
  return mutate((d) => {
    const project = d.projects.find((p) => p.id === v.projectId) ?? notFound('Project');
    const existing = d.plots.filter((p) => p.projectId === v.projectId);
    const created: Plot[] = [];
    for (let i = 0; i < v.count; i++) {
      const plotNumber = `${v.prefix}${v.startNumber + i}`;
      if (existing.some((p) => p.plotNumber.toLowerCase() === plotNumber.toLowerCase()))
        throw new ApiError(409, `Plot ${plotNumber} already exists in ${project.name}.`);
      const idx = existing.length + i;
      created.push({
        id: uid(),
        projectId: v.projectId,
        plotNumber,
        areaSqFt: Number(v.areaSqFt),
        pricePerSqFtPaise: toPaise(v.pricePerSqFt),
        totalPricePaise: priceOf(v.areaSqFt, v.pricePerSqFt),
        status: 'AVAILABLE',
        facing: v.facing,
        layoutRow: Math.floor(idx / project.layoutCols),
        layoutCol: idx % project.layoutCols,
        createdAt: now(),
        updatedAt: now(),
      });
    }
    d.plots.push(...created);
    audit(d, c.actor, 'PLOT_CREATED', 'Project', project.id, `Generated ${created.length} plots in ${project.name}.`);
    return created;
  });
}

export function updatePlot(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'plots:write');
  const v = validate(plotUpdateSchema, input);
  return mutate((d) => {
    const plot = d.plots.find((p) => p.id === id) ?? notFound('Plot');
    const committed = plot.status === 'BOOKED' || plot.status === 'SOLD';
    const priceChanged =
      (v.areaSqFt && Number(v.areaSqFt) !== plot.areaSqFt) || (v.pricePerSqFt && toPaise(v.pricePerSqFt) !== plot.pricePerSqFtPaise);
    if (committed && priceChanged) throw new ApiError(409, 'Area and price cannot be changed while the plot is booked or sold.');
    if (v.status && committed) throw new ApiError(409, 'Status of a booked or sold plot is controlled by its booking.');
    if (v.plotNumber && d.plots.some((p) => p.id !== id && p.projectId === plot.projectId && p.plotNumber.toLowerCase() === v.plotNumber!.toLowerCase()))
      throw new ApiError(409, 'This plot number already exists in the project.', { plotNumber: 'Plot number must be unique within the project' });
    const before = `${plot.status}, ${plot.areaSqFt} sq ft`;
    if (v.plotNumber) plot.plotNumber = v.plotNumber;
    if (v.areaSqFt) plot.areaSqFt = Number(v.areaSqFt);
    if (v.pricePerSqFt) plot.pricePerSqFtPaise = toPaise(v.pricePerSqFt);
    plot.totalPricePaise = multiplyArea(plot.areaSqFt, plot.pricePerSqFtPaise);
    if (v.facing !== undefined) plot.facing = v.facing;
    if (v.notes !== undefined) plot.notes = v.notes;
    if (v.status) plot.status = v.status;
    plot.updatedAt = now();
    audit(d, c.actor, 'PLOT_UPDATED', 'Plot', plot.id, `Updated plot ${plot.plotNumber} (was ${before}; now ${plot.status}, ${plot.areaSqFt} sq ft).`);
    return plot;
  });
}
