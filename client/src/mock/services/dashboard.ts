import { z } from 'zod';
import { ApiError, now, read } from '../db';
import { bookingReceipts, directDownline } from '../engine';
import { ctx, requirePerm } from '../session';
import type { Database } from '../types';
import { brokerStats } from './brokers';
import { summarize } from './commissions';
import { customerFinancials } from './customers';
import { progressFor } from './promotions';
import { inRange, lookups, validate } from './common';

const filterSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  projectId: z.string().optional(),
  txStatus: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
});

function monthKeys(count = 12) {
  const base = new Date(now());
  return Array.from({ length: count }, (_, i) => {
    const m = new Date(base.getFullYear(), base.getMonth() - (count - 1 - i), 1);
    return m.toISOString().slice(0, 7);
  });
}

export function adminDashboard(filters: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'dashboard:admin');
  const f = validate(filterSchema, filters);
  const d = read();
  const L = lookups(d);
  const inProject = (pid: string) => !f.projectId || pid === f.projectId;
  const plots = d.plots.filter((p) => inProject(p.projectId) && L.project.get(p.projectId)?.status !== 'ARCHIVED');
  const liveBookings = d.bookings.filter((b) => inProject(b.projectId) && (b.status === 'APPROVED' || b.status === 'PENDING'));
  const txs = d.transactions.filter((t) => inProject(t.projectId) && inRange(t.transactionDate, f.from, f.to));
  const comms = summarize(d.commissions.filter((x) => inProject(L.plot.get(x.plotId)?.projectId ?? '') && inRange(x.createdAt, f.from, f.to)));

  const keys = monthKeys();
  const monthly = keys.map((k) => ({ month: k, revenue: 0, bookings: 0 }));
  for (const t of txs) {
    if (t.verificationStatus !== 'VERIFIED') continue;
    const m = monthly.find((x) => x.month === t.transactionDate.slice(0, 7));
    if (m) m.revenue += t.type === 'REFUND' ? -t.amountPaise : t.amountPaise;
  }
  for (const b of d.bookings.filter((x) => inProject(x.projectId) && inRange(x.bookingDate, f.from, f.to))) {
    const m = monthly.find((x) => x.month === b.bookingDate.slice(0, 7));
    if (m) m.bookings += 1;
  }

  const projectSales = d.projects
    .filter((p) => p.status !== 'ARCHIVED' && inProject(p.id))
    .map((p) => {
      const bs = liveBookings.filter((b) => b.projectId === p.id);
      return {
        id: p.id,
        name: p.name,
        salesValue: bs.reduce((s, b) => s + b.plotPricePaise, 0),
        received: bs.reduce((s, b) => s + bookingReceipts(d, b.id).net, 0),
      };
    })
    .sort((a, b) => b.salesValue - a.salesValue);

  const topBrokers = d.brokers
    .filter((b) => b.role === 'BROKER')
    .map((b) => {
      const s = brokerStats(d, b.id);
      return { id: b.id, name: b.fullName, code: b.code, level: b.level, sales: s.personalSalesPaise, plots: s.plotsSold, commission: s.commissionEarnedPaise };
    })
    .sort((a, b) => b.sales - a.sales)
    .slice(0, 5);

  const txView = (t: (typeof d.transactions)[number]) => ({
    ...t,
    customerName: L.customer.get(t.customerId)?.fullName ?? '—',
    plotNumber: L.plot.get(t.plotId)?.plotNumber ?? '—',
    projectName: L.project.get(t.projectId)?.name ?? '—',
  });

  return {
    cards: {
      projects: d.projects.filter((p) => p.status !== 'ARCHIVED').length,
      plots: plots.length,
      available: plots.filter((p) => p.status === 'AVAILABLE').length,
      booked: plots.filter((p) => p.status === 'BOOKED').length,
      sold: plots.filter((p) => p.status === 'SOLD').length,
      blocked: plots.filter((p) => p.status === 'BLOCKED').length,
      customers: d.customers.length,
      brokers: d.brokers.filter((b) => b.role === 'BROKER').length,
      assistants: d.brokers.filter((b) => b.role === 'ASSISTANT').length,
      salesValue: liveBookings.reduce((s, b) => s + b.plotPricePaise, 0),
      received: txs.filter((t) => t.verificationStatus === 'VERIFIED').reduce((s, t) => s + (t.type === 'REFUND' ? -t.amountPaise : t.amountPaise), 0),
      commissionTotal: comms.generated + comms.reversals,
      commissionPending: comms.pending,
      commissionPaid: comms.paid,
      commissionPayable: comms.approvedUnpaid,
    },
    monthly,
    projectSales,
    plotStatus: (['AVAILABLE', 'BOOKED', 'SOLD', 'BLOCKED'] as const).map((s) => ({ status: s, count: plots.filter((p) => p.status === s).length })),
    topBrokers,
    commissionByLevel: (['P1', 'P2', 'P3'] as const).map((lvl) => ({
      level: lvl,
      amount: d.commissions.filter((x) => x.beneficiaryLevel === lvl && x.approvalStatus !== 'REJECTED').reduce((s, x) => s + x.amountPaise, 0),
    })),
    recentTransactions: txs
      .filter((t) => !f.txStatus || t.verificationStatus === f.txStatus)
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
      .slice(0, 6)
      .map(txView),
    pendingVerifications: d.transactions.filter((t) => t.verificationStatus === 'PENDING').length,
    pendingBookings: d.bookings
      .filter((b) => b.status === 'PENDING' && inProject(b.projectId))
      .sort((a, b) => a.bookingDate.localeCompare(b.bookingDate))
      .slice(0, 5)
      .map((b) => ({ ...b, customerName: L.customer.get(b.customerId)?.fullName, plotNumber: L.plot.get(b.plotId)?.plotNumber, projectName: L.project.get(b.projectId)?.name, brokerName: L.broker.get(b.brokerId)?.fullName })),
    pendingBookingCount: d.bookings.filter((b) => b.status === 'PENDING').length,
    pendingCommissionCount: comms.pendingCount,
    pendingPromotionCount: d.promotionRequests.filter((r) => r.status === 'PENDING').length,
    recentCustomers: d.customers
      .slice()
      .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt))
      .slice(0, 5)
      .map((cu) => ({ ...cu, brokerName: cu.assignedBrokerId ? L.broker.get(cu.assignedBrokerId)?.fullName : undefined })),
  };
}

export function brokerDashboard() {
  const c = ctx();
  if (!c.broker) throw new ApiError(403, 'Broker dashboard is only available to brokers.');
  const d: Database = read();
  const L = lookups(d);
  const b = c.broker;
  const stats = brokerStats(d, b.id);
  const keys = monthKeys(6);
  const monthly = keys.map((k) => ({ month: k, sales: 0 }));
  for (const t of d.transactions) {
    if (t.verificationStatus !== 'VERIFIED' || L.booking.get(t.bookingId)?.brokerId !== b.id) continue;
    const m = monthly.find((x) => x.month === t.transactionDate.slice(0, 7));
    if (m) m.sales += t.type === 'REFUND' ? -t.amountPaise : t.amountPaise;
  }
  return {
    broker: b,
    sponsor: b.sponsorId ? L.broker.get(b.sponsorId) : undefined,
    stats,
    monthly,
    promotion: progressFor(d, b.id),
    commission: summarize(d.commissions.filter((x) => x.beneficiaryBrokerId === b.id)),
    team: c.user.role === 'BROKER'
      ? directDownline(d, b.id).map((m) => ({ id: m.id, code: m.code, fullName: m.fullName, level: m.level, role: m.role, isActive: m.isActive, sales: brokerStats(d, m.id).personalSalesPaise }))
      : [],
    recentBookings: d.bookings
      .filter((x) => x.brokerId === b.id || x.createdById === c.user.id)
      .sort((x, y) => y.bookingDate.localeCompare(x.bookingDate))
      .slice(0, 6)
      .map((x) => ({ ...x, customerName: L.customer.get(x.customerId)?.fullName, plotNumber: L.plot.get(x.plotId)?.plotNumber, projectName: L.project.get(x.projectId)?.name })),
    recentCustomers: d.customers
      .filter((cu) => cu.assignedBrokerId === b.id || cu.registeredById === c.user.id)
      .sort((x, y) => y.registeredAt.localeCompare(x.registeredAt))
      .slice(0, 5),
  };
}

export function customerDashboard() {
  const c = ctx();
  if (!c.customer) throw new ApiError(403, 'Customer portal is only available to customers.');
  const d = read();
  const L = lookups(d);
  const cu = c.customer;
  const bookings = d.bookings
    .filter((b) => b.customerId === cu.id)
    .map((b) => ({
      ...b,
      projectName: L.project.get(b.projectId)?.name,
      projectLocation: L.project.get(b.projectId)?.location,
      plot: L.plot.get(b.plotId)!,
      brokerName: L.broker.get(b.brokerId)?.fullName,
      brokerMobile: L.broker.get(b.brokerId)?.mobile,
      receipts: bookingReceipts(d, b.id),
    }));
  return {
    customer: cu,
    financials: customerFinancials(d, cu.id),
    bookings,
    transactions: d.transactions
      .filter((t) => t.customerId === cu.id)
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
      .map((t) => ({ ...t, plotNumber: L.plot.get(t.plotId)?.plotNumber, projectName: L.project.get(t.projectId)?.name })),
  };
}
