import { commissionConfigSchema, commissionDecisionSchema, commissionPaySchema } from '@estatepro/shared';
import { z } from 'zod';
import { formatINR, toPctUnits } from '@/lib/money';
import { ApiError, audit, mutate, notify, now, read, uid } from '../db';
import { activeConfig, bookingReceipts, userIdForBroker } from '../engine';
import { ctx, requirePerm } from '../session';
import type { CommissionConfig, CommissionRecord, Database } from '../types';
import { inRange, lookups, matches, notFound, paginate, validate } from './common';

function visible(d: Database, c: ReturnType<typeof ctx>) {
  if (c.isAdmin) return d.commissions;
  if (c.broker) return d.commissions.filter((x) => x.beneficiaryBrokerId === c.broker!.id);
  return [];
}

export function summarize(list: CommissionRecord[]) {
  const live = list.filter((c) => c.approvalStatus !== 'REJECTED');
  const sum = (f: (c: CommissionRecord) => boolean) => live.filter(f).reduce((s, c) => s + c.amountPaise, 0);
  return {
    generated: sum((c) => c.category !== 'REVERSAL'),
    reversals: sum((c) => c.category === 'REVERSAL'),
    pending: sum((c) => c.approvalStatus === 'PENDING'),
    approvedUnpaid: sum((c) => c.approvalStatus === 'APPROVED' && c.paymentStatus === 'UNPAID'),
    paid: sum((c) => c.paymentStatus === 'PAID'),
    rejected: list.filter((c) => c.approvalStatus === 'REJECTED').reduce((s, c) => s + c.amountPaise, 0),
    pendingCount: live.filter((c) => c.approvalStatus === 'PENDING').length,
    net: sum(() => true),
  };
}

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(20),
  search: z.string().optional(),
  approvalStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  paymentStatus: z.enum(['UNPAID', 'PAID']).optional(),
  category: z.enum(['DIRECT', 'UPLINE', 'REVERSAL']).optional(),
  brokerId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export function listCommissions(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'commissions:read');
  const q = validate(listQuery, query);
  const d = read();
  const L = lookups(d);
  const rows = visible(d, c)
    .filter((x) => (!q.approvalStatus || x.approvalStatus === q.approvalStatus) && (!q.paymentStatus || x.paymentStatus === q.paymentStatus))
    .filter((x) => (!q.category || x.category === q.category) && (!q.brokerId || x.beneficiaryBrokerId === q.brokerId))
    .filter((x) => inRange(x.createdAt, q.from, q.to))
    .map((x) => ({
      ...x,
      txCode: L.tx.get(x.transactionId)?.code ?? '—',
      plotNumber: L.plot.get(x.plotId)?.plotNumber ?? '—',
      projectName: L.project.get(L.plot.get(x.plotId)?.projectId ?? '')?.name ?? '—',
      customerName: L.customer.get(x.customerId)?.fullName ?? '—',
      sellingBrokerName: L.broker.get(x.sellingBrokerId)?.fullName ?? '—',
      beneficiaryName: L.broker.get(x.beneficiaryBrokerId)?.fullName ?? '—',
      beneficiaryCode: L.broker.get(x.beneficiaryBrokerId)?.code ?? '—',
    }))
    .filter((x) => matches(q.search, x.code, x.txCode, x.plotNumber, x.customerName, x.beneficiaryName, x.sellingBrokerName))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { ...paginate(rows, q.page, q.pageSize), summary: summarize(visible(d, c)) };
}
export type CommissionRow = ReturnType<typeof listCommissions>['items'][number];

export function commissionDashboard() {
  const c = ctx();
  requirePerm(c, 'commissions:read');
  const d = read();
  const L = lookups(d);
  const list = visible(d, c);
  const months: { key: string; generated: number; paid: number }[] = [];
  const base = new Date(now());
  for (let i = 11; i >= 0; i--) {
    const m = new Date(base.getFullYear(), base.getMonth() - i, 1);
    months.push({ key: m.toISOString().slice(0, 7), generated: 0, paid: 0 });
  }
  for (const x of list) {
    if (x.approvalStatus === 'REJECTED') continue;
    const g = months.find((m) => m.key === x.createdAt.slice(0, 7));
    if (g && x.category !== 'REVERSAL') g.generated += x.amountPaise;
    const p = x.paidAt ? months.find((m) => m.key === x.paidAt!.slice(0, 7)) : undefined;
    if (p) p.paid += x.amountPaise;
  }
  const byLevel = (['P1', 'P2', 'P3'] as const).map((lvl) => ({
    level: lvl,
    amount: list.filter((x) => x.beneficiaryLevel === lvl && x.approvalStatus !== 'REJECTED').reduce((s, x) => s + x.amountPaise, 0),
  }));
  const byCategory = (['DIRECT', 'UPLINE', 'REVERSAL'] as const).map((cat) => ({
    category: cat,
    amount: list.filter((x) => x.category === cat && x.approvalStatus !== 'REJECTED').reduce((s, x) => s + x.amountPaise, 0),
  }));
  const earners = new Map<string, number>();
  for (const x of list) if (x.approvalStatus !== 'REJECTED') earners.set(x.beneficiaryBrokerId, (earners.get(x.beneficiaryBrokerId) ?? 0) + x.amountPaise);
  const topEarners = [...earners.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id, amount]) => ({ id, name: L.broker.get(id)?.fullName ?? '—', level: L.broker.get(id)?.level, amount }));
  return { summary: summarize(list), months, byLevel, byCategory, topEarners, config: activeConfig(d) };
}

export function getCommission(id: string) {
  const c = ctx();
  requirePerm(c, 'commissions:read');
  const d = read();
  const L = lookups(d);
  const x = d.commissions.find((r) => r.id === id) ?? notFound('Commission');
  if (!c.isAdmin && x.beneficiaryBrokerId !== c.broker?.id) throw new ApiError(403, 'You are not authorised to view this commission.');
  const tx = L.tx.get(x.transactionId)!;
  const booking = L.booking.get(x.bookingId)!;
  return {
    record: x,
    transaction: tx,
    booking,
    plot: L.plot.get(x.plotId)!,
    customer: L.customer.get(x.customerId)!,
    sellingBroker: L.broker.get(x.sellingBrokerId)!,
    beneficiary: L.broker.get(x.beneficiaryBrokerId)!,
    config: d.commissionConfigs.find((cfg) => cfg.id === x.configId)!,
    receipts: bookingReceipts(d, booking.id),
    reversalOf: x.reversalOfId ? d.commissions.find((r) => r.id === x.reversalOfId) : undefined,
    siblings: c.isAdmin
      ? d.commissions
          .filter((r) => r.transactionId === x.transactionId && r.id !== x.id)
          .map((r) => ({ ...r, beneficiaryName: L.broker.get(r.beneficiaryBrokerId)?.fullName }))
      : [],
    audit: c.isAdmin ? d.auditLogs.filter((a) => a.entityId === x.id) : [],
  };
}

export function decideCommissions(input: unknown) {
  const c = ctx();
  requirePerm(c, 'commissions:approve');
  const v = validate(commissionDecisionSchema, input);
  return mutate((d) => {
    let total = 0;
    for (const id of v.ids) {
      const x = d.commissions.find((r) => r.id === id) ?? notFound('Commission');
      if (x.approvalStatus !== 'PENDING') throw new ApiError(409, `${x.code} is already ${x.approvalStatus.toLowerCase()}.`);
      x.approvalStatus = v.decision;
      x.approvedAt = now();
      x.approvedBy = c.actor.name;
      if (v.remarks) x.remarks = v.remarks;
      total += x.amountPaise;
      audit(d, c.actor, v.decision === 'APPROVED' ? 'COMMISSION_APPROVED' : 'COMMISSION_REJECTED', 'Commission', x.id, `${x.code} ${v.decision.toLowerCase()} (${formatINR(x.amountPaise, { exact: true })})${v.remarks ? ` – ${v.remarks}` : ''}.`, true);
      notify(d, userIdForBroker(d, x.beneficiaryBrokerId), `Commission ${v.decision.toLowerCase()}`, `${x.code}: ${formatINR(x.amountPaise, { exact: true })}.`, '/commissions');
    }
    return { count: v.ids.length, total };
  });
}

export function payCommissions(input: unknown) {
  const c = ctx();
  requirePerm(c, 'commissions:pay');
  const v = validate(commissionPaySchema, input);
  return mutate((d) => {
    let total = 0;
    const paidAt = (v.paidDate ?? new Date(now())).toISOString();
    for (const id of v.ids) {
      const x = d.commissions.find((r) => r.id === id) ?? notFound('Commission');
      if (x.approvalStatus !== 'APPROVED') throw new ApiError(409, `${x.code} must be approved before payout.`);
      if (x.paymentStatus === 'PAID') throw new ApiError(409, `${x.code} is already paid.`);
      x.paymentStatus = 'PAID';
      x.paidAt = paidAt;
      x.payoutReference = v.payoutReference;
      total += x.amountPaise;
      audit(d, c.actor, 'COMMISSION_PAID', 'Commission', x.id, `${x.code} marked paid ${formatINR(x.amountPaise, { exact: true })} – ref ${v.payoutReference}.`, true);
    }
    const byBroker = new Map<string, number>();
    for (const id of v.ids) {
      const x = d.commissions.find((r) => r.id === id)!;
      byBroker.set(x.beneficiaryBrokerId, (byBroker.get(x.beneficiaryBrokerId) ?? 0) + x.amountPaise);
    }
    byBroker.forEach((amt, bId) => notify(d, userIdForBroker(d, bId), 'Commission paid', `${formatINR(amt, { exact: true })} paid – ref ${v.payoutReference}.`, '/commissions'));
    return { count: v.ids.length, total };
  });
}

// ---------------------------------------------------------------- configuration (versioned)

export function listCommissionConfigs() {
  const c = ctx();
  requirePerm(c, 'commissions:read');
  const d = read();
  return d.commissionConfigs
    .slice()
    .sort((a, b) => b.version - a.version)
    .map((cfg) => ({ ...cfg, recordsUsing: d.commissions.filter((x) => x.configId === cfg.id).length }));
}

/**
 * Saving never edits an existing configuration: it publishes a new version and
 * deactivates the previous one. Historical commission records keep their version.
 */
export function publishCommissionConfig(input: unknown) {
  const c = ctx();
  requirePerm(c, 'commissions:configure');
  const v = validate(commissionConfigSchema, input);
  return mutate((d) => {
    const rates = v.rates.map((r) => ({ level: r.level, directPctUnits: toPctUnits(r.directPercent), uplinePctUnits: toPctUnits(r.uplinePercent) }));
    if (v.uplineEnabled && v.uplineDepth < 1) throw new ApiError(422, 'Upline depth must be at least 1 when upline commission is enabled.', { uplineDepth: 'Min 1' });
    const prev = activeConfig(d);
    d.commissionConfigs.forEach((x) => (x.isActive = false));
    const cfg: CommissionConfig = {
      id: uid(),
      version: Math.max(0, ...d.commissionConfigs.map((x) => x.version)) + 1,
      name: v.name,
      base: v.base,
      approvalRequired: v.approvalRequired,
      uplineEnabled: v.uplineEnabled,
      uplineDepth: v.uplineEnabled ? v.uplineDepth : 0,
      requireApprovedBooking: v.requireApprovedBooking,
      requireKycVerified: v.requireKycVerified,
      requireActiveBroker: v.requireActiveBroker,
      notes: v.notes,
      rates: rates.sort((a, b) => a.level.localeCompare(b.level)),
      isActive: true,
      createdAt: now(),
      createdBy: c.actor.name,
    };
    d.commissionConfigs.push(cfg);
    audit(d, c.actor, 'COMMISSION_CONFIG_PUBLISHED', 'CommissionConfig', cfg.id, `Published commission configuration v${cfg.version}${prev ? ` (replaces v${prev.version})` : ''}.`, true);
    return cfg;
  });
}

/** Statement for one broker over a period (also used for PDF download). */
export function commissionStatement(brokerId: string, from?: string, to?: string) {
  const c = ctx();
  requirePerm(c, 'commissions:read');
  if (!c.isAdmin && c.broker?.id !== brokerId) throw new ApiError(403, 'You can only download your own statement.');
  const d = read();
  const L = lookups(d);
  const broker = L.broker.get(brokerId) ?? notFound('Broker');
  const rows = d.commissions
    .filter((x) => x.beneficiaryBrokerId === brokerId && inRange(x.createdAt, from ? new Date(from) : undefined, to ? new Date(to) : undefined))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((x) => ({ ...x, txCode: L.tx.get(x.transactionId)?.code, plotNumber: L.plot.get(x.plotId)?.plotNumber, customerName: L.customer.get(x.customerId)?.fullName }));
  return { broker, rows, summary: summarize(rows), settings: d.settings };
}
