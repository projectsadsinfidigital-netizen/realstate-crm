/**
 * Broker hierarchy (upline / downline) and performance metrics.
 * Metrics are computed from real bookings and real collected money only.
 */
import type { BrokerMetrics, NetworkNode } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';
import { ledgersFor } from '../finance/ledger.js';

const ZERO = new Prisma.Decimal(0);

export interface BrokerRow {
  id: string;
  brokerCode: string;
  uplineBrokerId: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  levelId: string;
  user: { fullName: string; id: string };
  level: { code: string; rank: number };
}

export async function loadBrokers(tx: Tx, companyId: string): Promise<BrokerRow[]> {
  return tx.brokerProfile.findMany({
    where: { companyId },
    select: {
      id: true,
      brokerCode: true,
      uplineBrokerId: true,
      status: true,
      levelId: true,
      user: { select: { fullName: true, id: true } },
      level: { select: { code: true, rank: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

export function childrenMap(brokers: BrokerRow[]) {
  const map = new Map<string | null, BrokerRow[]>();
  for (const b of brokers) map.set(b.uplineBrokerId, [...(map.get(b.uplineBrokerId) ?? []), b]);
  return map;
}

/** All brokers below `id` (any depth). */
export function downlineIds(brokers: BrokerRow[], id: string): string[] {
  const kids = childrenMap(brokers);
  const out: string[] = [];
  const queue = [id];
  const seen = new Set(queue);
  while (queue.length) {
    for (const c of kids.get(queue.shift()!) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c.id);
      queue.push(c.id);
    }
  }
  return out;
}

/** Uplines of `id`, nearest first. */
export function uplineChain(brokers: BrokerRow[], id: string): BrokerRow[] {
  const byId = new Map(brokers.map((b) => [b.id, b]));
  const chain: BrokerRow[] = [];
  const seen = new Set([id]);
  let cur = byId.get(id)?.uplineBrokerId ?? null;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const b = byId.get(cur);
    if (!b) break;
    chain.push(b);
    cur = b.uplineBrokerId;
  }
  return chain;
}

interface Personal {
  bookings: number;
  bookingValue: Prisma.Decimal;
  collected: Prisma.Decimal;
}

/** Per-broker personal figures from live (confirmed/completed) bookings. */
async function personalFigures(tx: Tx, companyId: string): Promise<Map<string, Personal>> {
  const bookings = await tx.booking.findMany({
    where: { companyId, brokerId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } },
    select: { id: true, brokerId: true, agreedPrice: true },
  });
  const ledgers = await ledgersFor(tx, companyId, bookings.map((b) => b.id));
  const out = new Map<string, Personal>();
  for (const b of bookings) {
    const p = out.get(b.brokerId!) ?? { bookings: 0, bookingValue: ZERO, collected: ZERO };
    p.bookings += 1;
    p.bookingValue = p.bookingValue.add(b.agreedPrice);
    p.collected = p.collected.add(ledgers.get(b.id)!.netCollected);
    out.set(b.brokerId!, p);
  }
  return out;
}

export async function allMetrics(tx: Tx, companyId: string, brokers?: BrokerRow[]): Promise<Map<string, BrokerMetrics>> {
  const list = brokers ?? (await loadBrokers(tx, companyId));
  const personal = await personalFigures(tx, companyId);
  const kids = childrenMap(list);
  const out = new Map<string, BrokerMetrics>();
  for (const b of list) {
    const team = downlineIds(list, b.id);
    const p = personal.get(b.id) ?? { bookings: 0, bookingValue: ZERO, collected: ZERO };
    let teamBookings = 0;
    let teamCollected = ZERO;
    for (const id of team) {
      const t = personal.get(id);
      if (!t) continue;
      teamBookings += t.bookings;
      teamCollected = teamCollected.add(t.collected);
    }
    out.set(b.id, {
      personalBookings: p.bookings,
      personalBookingValue: p.bookingValue.toFixed(2),
      personalCollected: p.collected.toFixed(2),
      teamBookings,
      teamCollected: teamCollected.toFixed(2),
      activeTeamMembers: (kids.get(b.id) ?? []).filter((c) => c.status === 'ACTIVE').length,
      teamSize: team.length,
    });
  }
  return out;
}

/** Nested tree for the network chart. `rootId` limits it to one broker's subtree. */
export function buildTree(brokers: BrokerRow[], metrics: Map<string, BrokerMetrics>, rootId?: string): NetworkNode[] {
  const kids = childrenMap(brokers);
  const node = (b: BrokerRow): NetworkNode => {
    const m = metrics.get(b.id)!;
    return {
      id: b.id,
      brokerCode: b.brokerCode,
      fullName: b.user.fullName,
      levelCode: b.level.code,
      status: b.status,
      personalCollected: m.personalCollected,
      teamCollected: m.teamCollected,
      teamSize: m.teamSize,
      children: (kids.get(b.id) ?? []).map(node),
    };
  };
  if (rootId) {
    const root = brokers.find((b) => b.id === rootId);
    return root ? [node(root)] : [];
  }
  const ids = new Set(brokers.map((b) => b.id));
  return brokers.filter((b) => !b.uplineBrokerId || !ids.has(b.uplineBrokerId)).map(node);
}
