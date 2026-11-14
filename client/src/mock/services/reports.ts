import { humanize, reportQuerySchema } from '@estatepro/shared';
import { read } from '../db';
import { bookingReceipts, downlineIds, personalSales } from '../engine';
import { ctx, requirePerm } from '../session';
import { inRange, lookups, validate } from './common';

export type ColumnType = 'text' | 'money' | 'number' | 'date' | 'status';
export interface ReportColumn {
  key: string;
  label: string;
  type: ColumnType;
}
export interface ReportResult {
  title: string;
  description: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | undefined>[];
  totals?: Record<string, number>;
}

export const REPORTS = [
  { id: 'project-sales', name: 'Project-wise sales', group: 'Sales' },
  { id: 'plot-inventory', name: 'Plot inventory', group: 'Inventory' },
  { id: 'customer-registrations', name: 'Customer registrations', group: 'Customers' },
  { id: 'broker-sales', name: 'Broker-wise sales', group: 'Sales' },
  { id: 'team-sales', name: 'Team-wise sales', group: 'Sales' },
  { id: 'commission-generated', name: 'Commission generated', group: 'Commission' },
  { id: 'commission-pending', name: 'Commission pending', group: 'Commission' },
  { id: 'commission-paid', name: 'Commission paid', group: 'Commission' },
  { id: 'monthly-transactions', name: 'Monthly transactions', group: 'Finance' },
  { id: 'outstanding-payments', name: 'Outstanding payments', group: 'Finance' },
] as const;
export type ReportId = (typeof REPORTS)[number]['id'];

const col = (key: string, label: string, type: ColumnType = 'text'): ReportColumn => ({ key, label, type });

function totalsOf(rows: ReportResult['rows'], cols: ReportColumn[]) {
  const t: Record<string, number> = {};
  for (const c of cols) if (c.type === 'money' || (c.type === 'number' && c.key !== 'rank')) t[c.key] = rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0);
  return t;
}

export function runReport(id: ReportId, query: unknown): ReportResult {
  const c = ctx();
  requirePerm(c, 'reports:read');
  const q = validate(reportQuerySchema, query ?? {});
  const d = read();
  const L = lookups(d);
  const inProject = (pid?: string) => !q.projectId || pid === q.projectId;
  const status = q.status || undefined;

  let r: Omit<ReportResult, 'totals'>;
  switch (id) {
    case 'project-sales': {
      const columns = [col('project', 'Project'), col('location', 'Location'), col('plots', 'Total plots', 'number'), col('booked', 'Booked', 'number'), col('sold', 'Sold', 'number'), col('available', 'Available', 'number'), col('salesValue', 'Sales value', 'money'), col('received', 'Received', 'money'), col('outstanding', 'Outstanding', 'money')];
      const rows = d.projects.filter((p) => inProject(p.id)).map((p) => {
        const plots = d.plots.filter((x) => x.projectId === p.id);
        const bs = d.bookings.filter((b) => b.projectId === p.id && (b.status === 'APPROVED' || b.status === 'PENDING') && inRange(b.bookingDate, q.from, q.to) && (!q.brokerId || b.brokerId === q.brokerId));
        const salesValue = bs.reduce((s, b) => s + b.plotPricePaise, 0);
        const received = bs.reduce((s, b) => s + bookingReceipts(d, b.id).net, 0);
        return { project: p.name, location: p.location, plots: plots.length, booked: plots.filter((x) => x.status === 'BOOKED').length, sold: plots.filter((x) => x.status === 'SOLD').length, available: plots.filter((x) => x.status === 'AVAILABLE').length, salesValue, received, outstanding: salesValue - received };
      });
      r = { title: 'Project-wise sales', description: 'Sales value of active bookings, money received and outstanding per project.', columns, rows };
      break;
    }
    case 'plot-inventory': {
      const columns = [col('project', 'Project'), col('plot', 'Plot no.'), col('area', 'Area (sq ft)', 'number'), col('rate', 'Rate / sq ft', 'money'), col('price', 'Total price', 'money'), col('status', 'Status', 'status'), col('customer', 'Customer'), col('broker', 'Broker'), col('bookingDate', 'Booking date', 'date')];
      const rows = d.plots
        .filter((p) => inProject(p.projectId) && (!status || p.status === status) && (!q.brokerId || p.brokerId === q.brokerId))
        .sort((a, b) => a.plotNumber.localeCompare(b.plotNumber, undefined, { numeric: true }))
        .map((p) => ({ project: L.project.get(p.projectId)?.name, plot: p.plotNumber, area: p.areaSqFt, rate: p.pricePerSqFtPaise, price: p.totalPricePaise, status: p.status, customer: p.customerId ? L.customer.get(p.customerId)?.fullName : '', broker: p.brokerId ? L.broker.get(p.brokerId)?.fullName : '', bookingDate: p.bookingDate }));
      r = { title: 'Plot inventory', description: 'All plots with pricing, status and assignment.', columns, rows };
      break;
    }
    case 'customer-registrations': {
      const columns = [col('code', 'Customer ID'), col('name', 'Name'), col('mobile', 'Mobile'), col('kyc', 'KYC', 'status'), col('broker', 'Broker'), col('registeredAt', 'Registered', 'date'), col('bookings', 'Bookings', 'number'), col('paid', 'Paid', 'money'), col('outstanding', 'Outstanding', 'money')];
      const rows = d.customers
        .filter((cu) => inRange(cu.registeredAt, q.from, q.to) && (!q.brokerId || cu.assignedBrokerId === q.brokerId) && (!status || cu.kycStatus === status))
        .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt))
        .map((cu) => {
          const bs = d.bookings.filter((b) => b.customerId === cu.id);
          const paid = bs.reduce((s, b) => s + bookingReceipts(d, b.id).net, 0);
          const outstanding = bs.reduce((s, b) => s + bookingReceipts(d, b.id).outstanding, 0);
          return { code: cu.code, name: cu.fullName, mobile: cu.mobile, kyc: cu.kycStatus, broker: cu.assignedBrokerId ? L.broker.get(cu.assignedBrokerId)?.fullName : '', registeredAt: cu.registeredAt, bookings: bs.length, paid, outstanding };
        });
      r = { title: 'Customer registrations', description: 'Customers registered in the selected period.', columns, rows };
      break;
    }
    case 'broker-sales':
    case 'team-sales': {
      const team = id === 'team-sales';
      const columns = team
        ? [col('code', 'Broker ID'), col('name', 'Team leader'), col('level', 'Level'), col('teamSize', 'Team size', 'number'), col('personal', 'Personal sales', 'money'), col('teamSales', 'Team sales', 'money'), col('combined', 'Combined', 'money')]
        : [col('code', 'Broker ID'), col('name', 'Broker'), col('level', 'Level'), col('bookings', 'Bookings', 'number'), col('bookedValue', 'Booked value', 'money'), col('received', 'Verified sales', 'money'), col('commission', 'Commission earned', 'money')];
      const rows = d.brokers
        .filter((b) => b.role === 'BROKER' && (!q.brokerId || b.id === q.brokerId))
        .map((b) => {
          const bs = d.bookings.filter((x) => x.brokerId === b.id && (x.status === 'APPROVED' || x.status === 'PENDING') && inProject(x.projectId) && inRange(x.bookingDate, q.from, q.to));
          const personal = personalSales(d, b.id).total;
          if (team) {
            const ids = downlineIds(d, b.id);
            const teamSales = ids.reduce((s, x) => s + personalSales(d, x).total, 0);
            return { code: b.code, name: b.fullName, level: b.level, teamSize: ids.length, personal, teamSales, combined: personal + teamSales };
          }
          return {
            code: b.code,
            name: b.fullName,
            level: b.level,
            bookings: bs.length,
            bookedValue: bs.reduce((s, x) => s + x.plotPricePaise, 0),
            received: bs.reduce((s, x) => s + bookingReceipts(d, x.id).net, 0),
            commission: d.commissions.filter((x) => x.beneficiaryBrokerId === b.id && x.approvalStatus !== 'REJECTED' && inRange(x.createdAt, q.from, q.to)).reduce((s, x) => s + x.amountPaise, 0),
          };
        })
        .filter((row) => !team || Number((row as { teamSize: number }).teamSize) > 0)
        .sort((a, b) => Number(team ? (b as { combined: number }).combined - (a as { combined: number }).combined : (b as { received: number }).received - (a as { received: number }).received));
      r = team
        ? { title: 'Team-wise sales', description: 'Verified sales of each broker’s complete downline.', columns, rows }
        : { title: 'Broker-wise sales', description: 'Bookings, verified sales and commission by broker.', columns, rows };
      break;
    }
    case 'commission-generated':
    case 'commission-pending':
    case 'commission-paid': {
      const columns = [col('code', 'Commission ID'), col('date', id === 'commission-paid' ? 'Paid on' : 'Created', 'date'), col('tx', 'Transaction'), col('plot', 'Plot'), col('customer', 'Customer'), col('beneficiary', 'Beneficiary'), col('level', 'Level'), col('category', 'Type'), col('pct', 'Rate %'), col('eligible', 'Eligible amount', 'money'), col('amount', 'Commission', 'money'), col('approval', 'Approval', 'status'), col('payment', 'Payment', 'status')];
      const rows = d.commissions
        .filter((x) => {
          if (id === 'commission-pending') return x.approvalStatus === 'PENDING' || (x.approvalStatus === 'APPROVED' && x.paymentStatus === 'UNPAID');
          if (id === 'commission-paid') return x.paymentStatus === 'PAID';
          return x.approvalStatus !== 'REJECTED';
        })
        .filter((x) => inRange(id === 'commission-paid' ? (x.paidAt ?? x.createdAt) : x.createdAt, q.from, q.to))
        .filter((x) => inProject(L.plot.get(x.plotId)?.projectId) && (!q.brokerId || x.beneficiaryBrokerId === q.brokerId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((x) => ({
          code: x.code,
          date: id === 'commission-paid' ? x.paidAt : x.createdAt,
          tx: L.tx.get(x.transactionId)?.code,
          plot: L.plot.get(x.plotId)?.plotNumber,
          customer: L.customer.get(x.customerId)?.fullName,
          beneficiary: L.broker.get(x.beneficiaryBrokerId)?.fullName,
          level: x.beneficiaryLevel,
          category: humanize(x.category),
          pct: (x.pctUnits / 10000).toString(),
          eligible: x.eligibleAmountPaise,
          amount: x.amountPaise,
          approval: x.approvalStatus,
          payment: x.paymentStatus,
        }));
      const titles = { 'commission-generated': 'Commission generated', 'commission-pending': 'Commission pending', 'commission-paid': 'Commission paid' };
      r = { title: titles[id], description: 'Commission ledger entries for the selected period.', columns, rows };
      break;
    }
    case 'monthly-transactions': {
      const columns = [col('month', 'Month'), col('count', 'Transactions', 'number'), col('payments', 'Payments verified', 'money'), col('refunds', 'Refunds', 'money'), col('net', 'Net received', 'money'), col('pending', 'Awaiting verification', 'money')];
      const map = new Map<string, { month: string; count: number; payments: number; refunds: number; net: number; pending: number }>();
      for (const t of d.transactions) {
        if (!inProject(t.projectId) || !inRange(t.transactionDate, q.from, q.to)) continue;
        if (status && t.verificationStatus !== status) continue;
        const k = t.transactionDate.slice(0, 7);
        const m = map.get(k) ?? { month: k, count: 0, payments: 0, refunds: 0, net: 0, pending: 0 };
        m.count++;
        if (t.verificationStatus === 'VERIFIED') {
          if (t.type === 'REFUND') m.refunds += t.amountPaise;
          else m.payments += t.amountPaise;
        } else if (t.verificationStatus === 'PENDING') m.pending += t.amountPaise;
        m.net = m.payments - m.refunds;
        map.set(k, m);
      }
      const rows = [...map.values()].sort((a, b) => b.month.localeCompare(a.month)).map((m) => ({ ...m, month: new Date(`${m.month}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) }));
      r = { title: 'Monthly transactions', description: 'Verified receipts, refunds and pending verification by month.', columns, rows };
      break;
    }
    case 'outstanding-payments': {
      const columns = [col('booking', 'Booking'), col('customer', 'Customer'), col('mobile', 'Mobile'), col('project', 'Project'), col('plot', 'Plot'), col('broker', 'Broker'), col('price', 'Plot price', 'money'), col('paid', 'Received', 'money'), col('outstanding', 'Outstanding', 'money'), col('status', 'Booking status', 'status')];
      const rows = d.bookings
        .filter((b) => (b.status === 'APPROVED' || b.status === 'PENDING') && inProject(b.projectId) && (!q.brokerId || b.brokerId === q.brokerId) && inRange(b.bookingDate, q.from, q.to))
        .map((b) => {
          const rc = bookingReceipts(d, b.id);
          const cu = L.customer.get(b.customerId);
          return { booking: b.code, customer: cu?.fullName, mobile: cu?.mobile, project: L.project.get(b.projectId)?.name, plot: L.plot.get(b.plotId)?.plotNumber, broker: L.broker.get(b.brokerId)?.fullName, price: b.plotPricePaise, paid: rc.net, outstanding: rc.outstanding, status: b.status };
        })
        .filter((x) => x.outstanding > 0)
        .sort((a, b) => b.outstanding - a.outstanding);
      r = { title: 'Outstanding payments', description: 'Live bookings with a balance due.', columns, rows };
      break;
    }
  }
  return { ...r, totals: totalsOf(r.rows, r.columns) };
}
