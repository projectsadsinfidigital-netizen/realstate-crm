/**
 * Company dashboard – every number comes from tenant-scoped queries. Booking, collection and
 * commission figures are reported as "pending" until those modules exist (no placeholder numbers).
 */
import { Router, type Request, type Response } from 'express';
import { PROPERTY_STATUSES, type CompanyDashboardDto, type PropertyStatus } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { financeDashboard } from './finance-dashboard.js';
import { emiDashboard } from './emi-dashboard.js';
import { db, type Tx } from '../../shared/db.js';
import { dec } from '../../shared/counters.js';
import { parse } from '../../shared/validation.js';
import { peopleReportQuerySchema, propertyListQuerySchema, reportQuerySchema } from '@rems/shared-types';
import { AppError } from '../../shared/errors.js';
import { reportsSummary } from './summary.js';
import { brokerReport, brokerReportCsv, customerReport, customerReportCsv } from './people-reports.js';
import { propertiesCsv, listProperties } from '../properties/properties.service.js';
import { requireModule } from '../subscriptions/entitlements.js';

export const reportsRouter = Router();

reportsRouter.get('/dashboard', requirePermission('dashboard:view'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const p = actorOf(req).permissions;
  // Company-wide money figures: not for self-scoped roles (brokers have their own dashboard).
  const showFinance = p.has('bookings:read') && (p.has('reports:financial') || p.has('transactions:read')) && !p.has('self:broker');
  // Read-only: the finance figures and three groups of inventory queries run in parallel
  // transactions (separate connections) – much faster than one long transaction on a remote database.
  const financePromise = showFinance ? financeDashboard(companyId) : Promise.resolve(null);
  financePromise.catch(() => {}); // awaited below; avoids an unhandled rejection if the inventory part fails first
  const t = <T>(fn: (tx: Tx) => Promise<T>) => db.tenant(companyId, fn);
  const [[projects, layouts, customers, owners], [byStatusRaw, byTypeRaw, byProjectRaw], [projectRows, recentProperties, recentCustomers]] = await Promise.all([
    t(async (tx) => [
      await tx.project.count({ where: { companyId, archivedAt: null } }),
      await tx.layout.count({ where: { companyId } }),
      await tx.customer.count({ where: { companyId } }),
      await tx.ownershipRecord.findMany({ where: { companyId, endDate: null }, distinct: ['customerId'], select: { customerId: true } }),
    ] as const),
    t(async (tx) => [
      await tx.property.groupBy({ by: ['status'], where: { companyId }, _count: true, _sum: { totalPrice: true } }),
      await tx.property.groupBy({ by: ['propertyType'], where: { companyId, status: { not: 'CANCELLED' } }, _count: true }),
      await tx.property.groupBy({ by: ['projectId', 'status'], where: { companyId }, _count: true, _sum: { totalPrice: true } }),
    ] as const),
    t(async (tx) => [
      await tx.project.findMany({ where: { companyId, archivedAt: null }, select: { id: true, projectName: true }, orderBy: { createdAt: 'asc' } }),
      await tx.property.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 6, include: { project: { select: { projectName: true } } } }),
      await tx.customer.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 6 }),
    ] as const),
  ]);
  {

    const byStatus = Object.fromEntries(PROPERTY_STATUSES.map((s) => [s, 0])) as Record<PropertyStatus, number>;
    let totalValue = new Prisma.Decimal(0);
    let availableValue = new Prisma.Decimal(0);
    for (const g of byStatusRaw) {
      byStatus[g.status] = g._count;
      if (g.status !== 'CANCELLED') totalValue = totalValue.add(g._sum.totalPrice ?? 0);
      if (g.status === 'AVAILABLE') availableValue = availableValue.add(g._sum.totalPrice ?? 0);
    }

    const projectsAgg = projectRows.map((p) => {
      const rows = byProjectRaw.filter((g) => g.projectId === p.id);
      const n = (s: PropertyStatus) => rows.find((r) => r.status === s)?._count ?? 0;
      const value = rows
        .filter((r) => r.status !== 'CANCELLED')
        .reduce((acc, r) => acc.add(r._sum.totalPrice ?? 0), new Prisma.Decimal(0));
      return {
        id: p.id,
        projectName: p.projectName,
        total: rows.filter((r) => r.status !== 'CANCELLED').reduce((s, r) => s + r._count, 0),
        available: n('AVAILABLE'),
        reserved: n('RESERVED'),
        booked: n('BOOKED'),
        sold: n('SOLD'),
        blocked: n('BLOCKED'),
        value: value.toFixed(2),
      };
    });

    const body: CompanyDashboardDto = {
      totals: {
        projects,
        layouts,
        properties: Object.entries(byStatus).filter(([s]) => s !== 'CANCELLED').reduce((n, [, c]) => n + c, 0),
        customers,
        owners: owners.length,
        totalPropertyValue: totalValue.toFixed(2),
        availableValue: availableValue.toFixed(2),
      },
      byStatus,
      byType: byTypeRaw.map((g) => ({ propertyType: g.propertyType, count: g._count })),
      projects: projectsAgg,
      recentProperties: recentProperties.map((p) => ({
        id: p.id,
        propertyCode: p.propertyCode,
        projectName: p.project.projectName,
        status: p.status,
        totalPrice: dec(p.totalPrice)!,
        createdAt: p.createdAt.toISOString(),
      })),
      recentCustomers: recentCustomers.map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        fullName: c.fullName,
        createdAt: c.createdAt.toISOString(),
      })),
      finance: await financePromise,
    };
    res.json(body);
  }
});

/** Inventory / availability report (JSON or ?format=csv). */
/** EMI (installment) collections: due today / this week / overdue, this month's rate, next 14 days, worklist. */
reportsRouter.get('/emis', requirePermission('installments:read'), async (req: Request, res: Response) => {
  res.json(await emiDashboard(companyOf(req).id));
});

/**
 * Reports page: ?from=YYYY-MM-DD&to=YYYY-MM-DD&projectId=… (default: last 12 months).
 * Operational sections need reports:read, money sections reports:financial (expenses also expenses:read).
 */
reportsRouter.get('/summary', requireModule('reports'), async (req: Request, res: Response) => {
  const p = actorOf(req).permissions;
  const operational = p.has('reports:read');
  const financial = p.has('reports:financial');
  if (!operational && !financial) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view reports.');
  const q = parse(reportQuerySchema, req.query);
  res.json(await reportsSummary(companyOf(req).id, q, { operational, financial, expenses: p.has('expenses:read') }));
});

reportsRouter.get('/inventory', requirePermission('reports:read'), requireModule('reports'), async (req: Request, res: Response) => {
  const q = parse(propertyListQuerySchema, req.query);
  const companyId = companyOf(req).id;
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="inventory-report-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${await propertiesCsv(companyId, q)}`);
    return;
  }
  res.json(await listProperties(companyId, q));
});

/**
 * Customer and broker reports (admin): ?from&to (default last 12 months), projectId, brokerId, search,
 * scope=active|all, format=csv. Company-wide money – never for self-scoped roles.
 */
function peopleReport(kind: 'customers' | 'brokers') {
  return async (req: Request, res: Response) => {
    if (actorOf(req).permissions.has('self:broker')) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this report.');
    const q = parse(peopleReportQuerySchema, req.query);
    const companyId = companyOf(req).id;
    if (q.format === 'csv') {
      const csv = kind === 'customers' ? await customerReportCsv(companyId, q) : await brokerReportCsv(companyId, q);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${kind}-report-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(`${String.fromCharCode(0xfeff)}${csv}`);
      return;
    }
    res.json(kind === 'customers' ? await customerReport(companyId, q) : await brokerReport(companyId, q));
  };
}
reportsRouter.get('/customers', requirePermission('reports:financial'), requireModule('reports'), peopleReport('customers'));
reportsRouter.get('/brokers', requirePermission('reports:financial'), requireModule('reports'), peopleReport('brokers'));