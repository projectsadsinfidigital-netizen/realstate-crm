import { assignSponsorSchema, brokerSchema, brokerStatusSchema, brokerUpdateSchema, type BrokerLevel } from '@estatepro/shared';
import { z } from 'zod';
import { ApiError, audit, isSeeding, mutate, nextCode, now, read, uid } from '../db';
import { assertLoginEmailFree } from './identity';
import { assertValidSponsor, directDownline, downlineIds, nextLevel, personalSales, promotionMetrics } from '../engine';
import { brokerScope, ctx, requirePerm } from '../session';
import type { Broker, Database } from '../types';
import { lookups, matches, notFound, paginate, validate } from './common';
import { enforceLimit } from './billing';

export function brokerStats(d: Database, brokerId: string) {
  const own = personalSales(d, brokerId);
  const team = downlineIds(d, brokerId);
  const teamSales = team.reduce((s, id) => s + personalSales(d, id).total, 0);
  const comms = d.commissions.filter((c) => c.beneficiaryBrokerId === brokerId && c.approvalStatus !== 'REJECTED');
  const earned = comms.reduce((s, c) => s + c.amountPaise, 0);
  const paid = comms.filter((c) => c.paymentStatus === 'PAID').reduce((s, c) => s + c.amountPaise, 0);
  const pending = comms.filter((c) => c.approvalStatus === 'PENDING').reduce((s, c) => s + c.amountPaise, 0);
  const plotsSold = d.bookings.filter((b) => b.brokerId === brokerId && b.status === 'APPROVED').length;
  return {
    personalSalesPaise: own.total,
    teamSalesPaise: teamSales,
    teamSize: team.length,
    directMembers: directDownline(d, brokerId).length,
    commissionEarnedPaise: earned,
    commissionPaidPaise: paid,
    commissionPendingPaise: pending,
    commissionPayablePaise: earned - paid - pending,
    plotsSold,
    customers: d.customers.filter((c) => c.assignedBrokerId === brokerId).length,
  };
}

function generateReferralCode(d: Database, name: string) {
  const stem = name.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase().padEnd(4, 'X');
  for (let i = 0; i < 1000; i++) {
    const code = `EP${stem}${String(Math.floor(1000 + Math.random() * 9000))}`;
    if (!d.brokers.some((b) => b.referralCode === code)) return code;
  }
  throw new ApiError(500, 'Could not generate a unique referral code.');
}

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().optional(),
  level: z.enum(['P1', 'P2', 'P3']).optional(),
  role: z.enum(['BROKER', 'ASSISTANT']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

export function listBrokers(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'brokers:read');
  const q = validate(listQuery, query);
  const d = read();
  const L = lookups(d);
  const rows = d.brokers
    .filter((b) => (!q.level || b.level === q.level) && (!q.role || b.role === q.role))
    .filter((b) => !q.status || (q.status === 'ACTIVE') === b.isActive)
    .filter((b) => matches(q.search, b.fullName, b.code, b.mobile, b.email, b.referralCode))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((b) => ({ ...b, sponsorName: b.sponsorId ? L.broker.get(b.sponsorId)?.fullName : undefined, stats: brokerStats(d, b.id) }));
  const counts = {
    total: d.brokers.length,
    active: d.brokers.filter((b) => b.isActive).length,
    P1: d.brokers.filter((b) => b.level === 'P1' && b.role === 'BROKER').length,
    P2: d.brokers.filter((b) => b.level === 'P2').length,
    P3: d.brokers.filter((b) => b.level === 'P3').length,
    assistants: d.brokers.filter((b) => b.role === 'ASSISTANT').length,
  };
  return { ...paginate(rows, q.page, q.pageSize), counts };
}

export function brokerOptions(opts: { activeOnly?: boolean; sponsorsOnly?: boolean } = {}) {
  ctx();
  return read()
    .brokers.filter((b) => (!opts.activeOnly || b.isActive) && (!opts.sponsorsOnly || b.role === 'BROKER'))
    .map((b) => ({ id: b.id, label: `${b.fullName} · ${b.code} · ${b.level}`, level: b.level }));
}

export function getBroker(id: string) {
  const c = ctx();
  const d = read();
  const L = lookups(d);
  const broker = d.brokers.find((b) => b.id === id) ?? notFound('Broker');
  const scope = brokerScope(d, c);
  const isSelf = scope.selfId === id;
  if (!c.isAdmin && !isSelf) throw new ApiError(403, 'You are not authorised to view this broker profile.');
  const sales = d.bookings
    .filter((b) => b.brokerId === id)
    .sort((a, b) => b.bookingDate.localeCompare(a.bookingDate))
    .map((b) => ({
      ...b,
      customerName: L.customer.get(b.customerId)?.fullName,
      projectName: L.project.get(b.projectId)?.name,
      plotNumber: L.plot.get(b.plotId)?.plotNumber,
    }));
  const commissions = d.commissions
    .filter((x) => x.beneficiaryBrokerId === id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((x) => ({ ...x, plotNumber: L.plot.get(x.plotId)?.plotNumber, txCode: L.tx.get(x.transactionId)?.code }));
  return {
    broker,
    sponsor: broker.sponsorId ? L.broker.get(broker.sponsorId) : undefined,
    directTeam: directDownline(d, id).map((b) => ({ id: b.id, code: b.code, fullName: b.fullName, level: b.level, role: b.role, isActive: b.isActive })),
    stats: brokerStats(d, id),
    sales,
    commissions,
    promotionHistory: d.promotionHistory.filter((p) => p.brokerId === id),
    sponsorChanges: c.isAdmin
      ? d.sponsorChanges
          .filter((s) => s.brokerId === id)
          .map((s) => ({
            ...s,
            fromName: s.fromSponsorId ? L.broker.get(s.fromSponsorId)?.fullName : 'None',
            toName: s.toSponsorId ? L.broker.get(s.toSponsorId)?.fullName : 'None',
          }))
      : [],
    hasLogin: d.users.some((u) => u.brokerId === id),
  };
}

export function createBroker(input: unknown) {
  const c = ctx();
  requirePerm(c, 'brokers:write');
  const v = validate(brokerSchema, input);
  return mutate((d) => {
    enforceLimit(d, 'users');
    if (d.brokers.some((b) => b.mobile === v.mobile)) throw new ApiError(409, 'A broker with this mobile already exists.', { mobile: 'Mobile already registered' });
    if (d.users.some((u) => u.email === v.email)) throw new ApiError(409, 'This email is already used by another login.', { email: 'Email already in use' });
    if (!isSeeding()) assertLoginEmailFree(v.email);
    let sponsorId = v.sponsorId ?? null;
    if (!sponsorId && v.sponsorReferralCode) {
      const s = d.brokers.find((b) => b.referralCode === v.sponsorReferralCode);
      if (!s) throw new ApiError(422, 'Referral code not found.', { sponsorReferralCode: 'Unknown referral code' });
      sponsorId = s.id;
    }
    const id = uid();
    assertValidSponsor(d, id, sponsorId);
    const broker: Broker = {
      id,
      code: nextCode(d, v.role === 'ASSISTANT' ? 'AST' : 'BRK', 4),
      fullName: v.fullName,
      mobile: v.mobile,
      email: v.email,
      address: v.address,
      role: v.role,
      level: v.role === 'ASSISTANT' ? 'P1' : v.level,
      sponsorId,
      referralCode: generateReferralCode(d, v.fullName),
      joiningDate: (v.joiningDate ?? new Date(now())).toISOString(),
      isActive: true,
    };
    d.brokers.push(broker);
    d.users.push({ id: uid(), email: v.email, name: v.fullName, role: v.role, brokerId: id, isActive: true, password: v.password });
    if (sponsorId) d.sponsorChanges.push({ id: uid(), brokerId: id, fromSponsorId: null, toSponsorId: sponsorId, changedAt: now(), changedBy: c.actor.name, reason: 'Joined' });
    audit(d, c.actor, 'BROKER_CREATED', 'Broker', id, `Added ${v.role.toLowerCase()} ${broker.fullName} (${broker.code}), referral ${broker.referralCode}.`);
    return broker;
  });
}

export function updateBroker(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'brokers:write');
  const v = validate(brokerUpdateSchema, input);
  return mutate((d) => {
    const b = d.brokers.find((x) => x.id === id) ?? notFound('Broker');
    if (v.mobile && d.brokers.some((x) => x.id !== id && x.mobile === v.mobile)) throw new ApiError(409, 'Mobile already registered.', { mobile: 'Mobile already registered' });
    const user = d.users.find((u) => u.brokerId === id);
    if (v.email && d.users.some((u) => u.email === v.email && u.id !== user?.id)) throw new ApiError(409, 'Email already in use.', { email: 'Email already in use' });
    if (v.role === 'ASSISTANT' && d.brokers.some((x) => x.sponsorId === id))
      throw new ApiError(409, 'This broker has a downline and cannot be changed to an assistant.');
    Object.assign(b, {
      fullName: v.fullName ?? b.fullName,
      mobile: v.mobile ?? b.mobile,
      email: v.email ?? b.email,
      address: v.address,
      role: v.role ?? b.role,
      joiningDate: v.joiningDate ? v.joiningDate.toISOString() : b.joiningDate,
    });
    if (user) Object.assign(user, { email: b.email, name: b.fullName, role: b.role });
    audit(d, c.actor, 'BROKER_UPDATED', 'Broker', id, `Updated broker ${b.fullName}.`);
    return b;
  });
}

export function setBrokerStatus(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'brokers:write');
  const v = validate(brokerStatusSchema, input);
  return mutate((d) => {
    const b = d.brokers.find((x) => x.id === id) ?? notFound('Broker');
    b.isActive = v.isActive;
    const user = d.users.find((u) => u.brokerId === id);
    if (user) user.isActive = v.isActive;
    audit(d, c.actor, v.isActive ? 'BROKER_ACTIVATED' : 'BROKER_DEACTIVATED', 'Broker', id, `${b.fullName} ${v.isActive ? 'activated' : 'deactivated'}${v.reason ? ` – ${v.reason}` : ''}.`);
    return b;
  });
}

export function assignSponsor(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'brokers:write'); // only admins may modify the hierarchy
  const v = validate(assignSponsorSchema, input);
  return mutate((d) => {
    const b = d.brokers.find((x) => x.id === id) ?? notFound('Broker');
    if (b.sponsorId === v.sponsorId) throw new ApiError(422, 'This is already the current sponsor.');
    assertValidSponsor(d, id, v.sponsorId);
    d.sponsorChanges.push({ id: uid(), brokerId: id, fromSponsorId: b.sponsorId, toSponsorId: v.sponsorId, changedAt: now(), changedBy: c.actor.name, reason: v.reason });
    const from = b.sponsorId ? d.brokers.find((x) => x.id === b.sponsorId)?.fullName : 'none';
    const to = v.sponsorId ? d.brokers.find((x) => x.id === v.sponsorId)?.fullName : 'none';
    b.sponsorId = v.sponsorId;
    audit(d, c.actor, 'SPONSOR_CHANGED', 'Broker', id, `${b.fullName}: sponsor changed from ${from} to ${to}.`);
    return b;
  });
}

// ---------------------------------------------------------------- network tree

export interface NetworkNode {
  id: string;
  code: string;
  name: string;
  level: BrokerLevel;
  role: 'BROKER' | 'ASSISTANT';
  isActive: boolean;
  personalSalesPaise: number;
  teamSalesPaise: number;
  teamSize: number;
  commissionEarnedPaise?: number;
  nextLevel: BrokerLevel | null;
  children: NetworkNode[];
}

export function networkTree() {
  const c = ctx();
  requirePerm(c, 'network:read');
  const d = read();
  const showCommission = c.isAdmin;
  const build = (b: Broker, depth: number): NetworkNode => {
    const s = brokerStats(d, b.id);
    return {
      id: b.id,
      code: b.code,
      name: b.fullName,
      level: b.level,
      role: b.role,
      isActive: b.isActive,
      personalSalesPaise: s.personalSalesPaise,
      teamSalesPaise: s.teamSalesPaise,
      teamSize: s.teamSize,
      commissionEarnedPaise: showCommission || depth === 0 ? s.commissionEarnedPaise : undefined,
      nextLevel: nextLevel(b.level),
      children: directDownline(d, b.id)
        .sort((x, y) => x.level.localeCompare(y.level) * -1 || x.fullName.localeCompare(y.fullName))
        .map((ch) => build(ch, depth + 1)),
    };
  };
  if (c.isAdmin) {
    const roots = d.brokers.filter((b) => !b.sponsorId).map((b) => build(b, 1));
    return { rootLabel: d.settings.companyName, roots };
  }
  if (!c.broker) throw new ApiError(403, 'Not available for this account.');
  return { rootLabel: 'My network', roots: [build(c.broker, 0)] };
}

export function brokerPromotionSnapshot(brokerId: string) {
  const d = read();
  return promotionMetrics(d, brokerId);
}
