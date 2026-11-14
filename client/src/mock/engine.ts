/**
 * Business rules engine (commission + promotion + hierarchy).
 *
 * In the production system this module lives on the backend only; the frontend
 * will call REST endpoints instead. Every function operates on a draft Database
 * inside `mutate()`, so a failure rolls back the whole operation.
 */
import type { BrokerLevel } from '@estatepro/shared';
import { applyPct, formatINR, pctUnitsToString } from '@/lib/money';
import { ApiError, audit, nextCode, notify, now, uid, type Actor } from './db';
import type {
  Booking,
  Broker,
  CommissionConfig,
  CommissionRecord,
  Database,
  PromotionMetrics,
  Transaction,
} from './types';

// ---------------------------------------------------------------- hierarchy

export function uplineChain(d: Database, brokerId: string): Broker[] {
  const chain: Broker[] = [];
  const seen = new Set<string>([brokerId]);
  let cur = d.brokers.find((b) => b.id === brokerId);
  while (cur?.sponsorId) {
    if (seen.has(cur.sponsorId)) break; // defensive: never loop forever
    seen.add(cur.sponsorId);
    const s = d.brokers.find((b) => b.id === cur!.sponsorId);
    if (!s) break;
    chain.push(s);
    cur = s;
  }
  return chain;
}

export function directDownline(d: Database, brokerId: string) {
  return d.brokers.filter((b) => b.sponsorId === brokerId);
}

export function downlineIds(d: Database, brokerId: string): string[] {
  const out: string[] = [];
  const queue = [brokerId];
  const seen = new Set(queue);
  while (queue.length) {
    const id = queue.shift()!;
    for (const c of d.brokers) {
      if (c.sponsorId === id && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c.id);
        queue.push(c.id);
      }
    }
  }
  return out;
}

/** Self-referral or making a broker report to someone in their own downline is rejected. */
export function assertValidSponsor(d: Database, brokerId: string, sponsorId: string | null) {
  if (!sponsorId) return;
  if (sponsorId === brokerId) throw new ApiError(422, 'A broker cannot be their own sponsor.');
  const sponsor = d.brokers.find((b) => b.id === sponsorId);
  if (!sponsor) throw new ApiError(404, 'Sponsor broker not found.');
  if (sponsor.role === 'ASSISTANT') throw new ApiError(422, 'An assistant cannot sponsor brokers.');
  if (downlineIds(d, brokerId).includes(sponsorId))
    throw new ApiError(422, `Circular hierarchy: ${sponsor.fullName} is already in this broker's downline.`);
}

// ---------------------------------------------------------------- receipts

export function bookingReceipts(d: Database, bookingId: string) {
  let paid = 0;
  let refunded = 0;
  let pendingVerification = 0;
  for (const t of d.transactions) {
    if (t.bookingId !== bookingId) continue;
    if (t.verificationStatus === 'PENDING') pendingVerification += t.type === 'REFUND' ? 0 : t.amountPaise;
    if (t.verificationStatus !== 'VERIFIED') continue;
    if (t.type === 'REFUND') refunded += t.amountPaise;
    else paid += t.amountPaise;
  }
  const booking = d.bookings.find((b) => b.id === bookingId);
  const net = paid - refunded;
  const outstanding = booking && booking.status !== 'CANCELLED' && booking.status !== 'REJECTED'
    ? Math.max(0, booking.plotPricePaise - net)
    : 0;
  return { paid, refunded, net, outstanding, pendingVerification };
}

/** Keeps plot status in sync with payments: fully paid & verified → SOLD. */
export function syncPlotStatus(d: Database, booking: Booking) {
  const plot = d.plots.find((p) => p.id === booking.plotId);
  if (!plot || plot.bookingId !== booking.id) return;
  const { net } = bookingReceipts(d, booking.id);
  const next = booking.status === 'APPROVED' && net >= booking.plotPricePaise ? 'SOLD' : 'BOOKED';
  if (plot.status !== next) {
    plot.status = next;
    plot.updatedAt = now();
  }
}

// ---------------------------------------------------------------- commission engine

export function activeConfig(d: Database): CommissionConfig | undefined {
  return d.commissionConfigs.find((c) => c.isActive);
}

function rateFor(cfg: CommissionConfig, level: BrokerLevel) {
  return cfg.rates.find((r) => r.level === level)!;
}

function eligibilityProblem(d: Database, cfg: CommissionConfig, booking: Booking): string | null {
  if (booking.status === 'CANCELLED' || booking.status === 'REJECTED') return `Booking is ${booking.status.toLowerCase()}.`;
  if (cfg.requireApprovedBooking && booking.status !== 'APPROVED') return 'Booking is not yet approved.';
  if (cfg.requireKycVerified) {
    const c = d.customers.find((x) => x.id === booking.customerId);
    if (c?.kycStatus !== 'VERIFIED') return 'Customer KYC is not verified.';
  }
  return null;
}

/**
 * Generates direct (+ optional upline) commission for one verified payment.
 * Idempotent: every record carries a dedupe key, so re-running never double-pays.
 */
export function generateCommissions(d: Database, tx: Transaction, actor: Actor): CommissionRecord[] {
  if (tx.verificationStatus !== 'VERIFIED') {
    // Hard rule: never generate commission from an unverified payment.
    return [];
  }
  if (tx.type === 'REFUND') return [];
  const cfg = activeConfig(d);
  if (!cfg) {
    tx.commissionState = 'NOT_ELIGIBLE';
    tx.commissionNote = 'No active commission configuration.';
    return [];
  }
  const booking = d.bookings.find((b) => b.id === tx.bookingId)!;
  const problem = eligibilityProblem(d, cfg, booking);
  if (problem) {
    tx.commissionState = 'NOT_ELIGIBLE';
    tx.commissionNote = `${problem} Commission will be evaluated again when eligible.`;
    return [];
  }

  let eligible: number;
  let keyBase: string;
  if (cfg.base === 'VERIFIED_RECEIVED_AMOUNT') {
    eligible = tx.amountPaise;
    keyBase = `TX:${tx.id}`;
  } else {
    const { net } = bookingReceipts(d, booking.id);
    if (net < booking.plotPricePaise) {
      tx.commissionState = 'AWAITING_FULL_PAYMENT';
      tx.commissionNote = `Commission is calculated on the full plot price once ${formatINR(booking.plotPricePaise)} is received and verified.`;
      return [];
    }
    eligible = booking.plotPricePaise;
    keyBase = `FULL:${booking.id}`;
  }

  const seller = d.brokers.find((b) => b.id === booking.brokerId)!;
  const beneficiaries: { broker: Broker; category: 'DIRECT' | 'UPLINE'; generation?: number; pct: number }[] = [];
  beneficiaries.push({ broker: seller, category: 'DIRECT', pct: rateFor(cfg, seller.level).directPctUnits });
  if (cfg.uplineEnabled && cfg.uplineDepth > 0) {
    uplineChain(d, seller.id)
      .slice(0, cfg.uplineDepth)
      .forEach((u, i) => beneficiaries.push({ broker: u, category: 'UPLINE', generation: i + 1, pct: rateFor(cfg, u.level).uplinePctUnits }));
  }

  const created: CommissionRecord[] = [];
  for (const b of beneficiaries) {
    if (b.pct <= 0) continue;
    if (cfg.requireActiveBroker && !b.broker.isActive) continue;
    const dedupeKey = `${keyBase}:${b.broker.id}:${b.category}`;
    if (d.commissions.some((c) => c.dedupeKey === dedupeKey)) continue;
    const autoApproved = !cfg.approvalRequired;
    const rec: CommissionRecord = {
      id: uid(),
      code: nextCode(d, 'COM'),
      dedupeKey,
      transactionId: tx.id,
      bookingId: booking.id,
      plotId: booking.plotId,
      customerId: booking.customerId,
      sellingBrokerId: seller.id,
      beneficiaryBrokerId: b.broker.id,
      beneficiaryLevel: b.broker.level,
      category: b.category,
      uplineGeneration: b.generation,
      pctUnits: b.pct,
      eligibleAmountPaise: eligible,
      amountPaise: applyPct(eligible, b.pct),
      approvalStatus: autoApproved ? 'APPROVED' : 'PENDING',
      paymentStatus: 'UNPAID',
      configId: cfg.id,
      configVersion: cfg.version,
      createdAt: now(),
      approvedAt: autoApproved ? now() : undefined,
      approvedBy: autoApproved ? 'System (auto-approval)' : undefined,
    };
    d.commissions.push(rec);
    created.push(rec);
    notify(
      d,
      userIdForBroker(d, b.broker.id),
      'Commission generated',
      `${formatINR(rec.amountPaise, { exact: true })} (${pctUnitsToString(rec.pctUnits)}% ${b.category.toLowerCase()}) on ${tx.code}.`,
      '/commissions',
    );
  }
  if (created.length) {
    tx.commissionState = 'GENERATED';
    tx.commissionNote = `${created.length} commission record(s) generated using configuration v${cfg.version}.`;
    audit(
      d,
      actor,
      'COMMISSION_GENERATED',
      'Transaction',
      tx.id,
      `Generated ${created.length} commission record(s) totalling ${formatINR(created.reduce((s, c) => s + c.amountPaise, 0), { exact: true })} for ${tx.code} (config v${cfg.version}).`,
      true,
    );
  } else if (!tx.commissionState || tx.commissionState === 'NOT_ELIGIBLE' || tx.commissionState === 'AWAITING_FULL_PAYMENT') {
    const existing = d.commissions.some((c) => c.dedupeKey.startsWith(keyBase));
    tx.commissionState = existing ? 'GENERATED' : 'NONE';
    tx.commissionNote = existing ? 'Commission already generated for this payment.' : 'No commission applicable.';
  }
  return created;
}

/** Re-evaluates verified payments of a booking that were not yet eligible (after approval / KYC). */
export function reprocessBooking(d: Database, bookingId: string, actor: Actor) {
  const txs = d.transactions
    .filter((t) => t.bookingId === bookingId && t.verificationStatus === 'VERIFIED' && t.type !== 'REFUND')
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
  let count = 0;
  for (const t of txs) count += generateCommissions(d, t, actor).length;
  return count;
}

/** Net (commission − reversals) a beneficiary currently holds on a booking. */
function netForBeneficiary(d: Database, bookingId: string, brokerId: string) {
  return d.commissions
    .filter((c) => c.bookingId === bookingId && c.beneficiaryBrokerId === brokerId && c.approvalStatus !== 'REJECTED')
    .reduce((s, c) => s + c.amountPaise, 0);
}

/** A verified refund posts negative REVERSAL entries – history is never edited. */
export function reverseForRefund(d: Database, refund: Transaction, actor: Actor) {
  const originals = d.commissions.filter(
    (c) => c.bookingId === refund.bookingId && c.category !== 'REVERSAL' && c.approvalStatus !== 'REJECTED',
  );
  const byBeneficiary = new Map<string, CommissionRecord>();
  for (const c of originals) {
    const key = `${c.beneficiaryBrokerId}:${c.category}`;
    if (!byBeneficiary.has(key)) byBeneficiary.set(key, c);
  }
  let total = 0;
  for (const orig of byBeneficiary.values()) {
    const dedupeKey = `REV:${refund.id}:${orig.beneficiaryBrokerId}:${orig.category}`;
    if (d.commissions.some((c) => c.dedupeKey === dedupeKey)) continue;
    // The refunded amount is reversed at the beneficiary's original rate, capped at what they still hold.
    const refundBase = refund.amountPaise;
    const held = netForBeneficiary(d, refund.bookingId, orig.beneficiaryBrokerId);
    const amount = Math.min(applyPct(refundBase, orig.pctUnits), Math.max(0, held));
    if (amount <= 0) continue;
    total += amount;
    d.commissions.push({
      ...orig,
      id: uid(),
      code: nextCode(d, 'COM'),
      dedupeKey,
      transactionId: refund.id,
      category: 'REVERSAL',
      eligibleAmountPaise: -refundBase,
      amountPaise: -amount,
      approvalStatus: 'APPROVED',
      paymentStatus: 'UNPAID',
      reversalOfId: orig.id,
      remarks: `Reversal for refund ${refund.code} (${orig.category.toLowerCase()} commission ${orig.code}).`,
      createdAt: now(),
      approvedAt: now(),
      approvedBy: 'System (refund reversal)',
      paidAt: undefined,
      payoutReference: undefined,
    });
  }
  refund.commissionState = total > 0 ? 'REVERSAL_POSTED' : 'NONE';
  refund.commissionNote = total > 0 ? `Commission reversal of ${formatINR(total, { exact: true })} posted.` : 'No commission to reverse.';
  if (total > 0)
    audit(d, actor, 'COMMISSION_REVERSED', 'Transaction', refund.id, `Posted reversal of ${formatINR(total, { exact: true })} for refund ${refund.code}.`, true);
}

/** Cancelling a booking: unpaid commission is rejected, already-paid commission is clawed back. */
export function reverseForCancellation(d: Database, booking: Booking, actor: Actor) {
  let rejected = 0;
  let clawback = 0;
  for (const c of d.commissions.filter((x) => x.bookingId === booking.id && x.category !== 'REVERSAL')) {
    if (c.approvalStatus === 'REJECTED') continue;
    if (c.paymentStatus === 'UNPAID') {
      c.approvalStatus = 'REJECTED';
      c.remarks = `Reversed: booking ${booking.code} cancelled.`;
      rejected += c.amountPaise;
    } else {
      const dedupeKey = `CANCEL:${booking.id}:${c.id}`;
      if (d.commissions.some((x) => x.dedupeKey === dedupeKey)) continue;
      clawback += c.amountPaise;
      d.commissions.push({
        ...c,
        id: uid(),
        code: nextCode(d, 'COM'),
        dedupeKey,
        category: 'REVERSAL',
        eligibleAmountPaise: -c.eligibleAmountPaise,
        amountPaise: -c.amountPaise,
        approvalStatus: 'APPROVED',
        paymentStatus: 'UNPAID',
        reversalOfId: c.id,
        remarks: `Clawback: booking ${booking.code} cancelled after payout of ${c.code}.`,
        createdAt: now(),
        approvedAt: now(),
        approvedBy: 'System (cancellation)',
        paidAt: undefined,
        payoutReference: undefined,
      });
    }
  }
  if (rejected || clawback)
    audit(
      d,
      actor,
      'COMMISSION_REVERSED',
      'Booking',
      booking.id,
      `Booking ${booking.code} cancelled: ${formatINR(rejected, { exact: true })} unpaid commission voided, ${formatINR(clawback, { exact: true })} clawed back.`,
      true,
    );
}

// ---------------------------------------------------------------- promotion engine

const NEXT_LEVEL: Record<BrokerLevel, BrokerLevel | null> = { P1: 'P2', P2: 'P3', P3: null };
export const nextLevel = (l: BrokerLevel) => NEXT_LEVEL[l];

/** Personal sales = net verified money received on this broker's live bookings. */
export function personalSales(d: Database, brokerId: string) {
  let total = 0;
  let qualifying = 0;
  for (const b of d.bookings) {
    if (b.brokerId !== brokerId || b.status === 'CANCELLED' || b.status === 'REJECTED') continue;
    for (const t of d.transactions) {
      if (t.bookingId !== b.id || t.verificationStatus !== 'VERIFIED') continue;
      if (t.type === 'REFUND') total -= t.amountPaise;
      else {
        total += t.amountPaise;
        qualifying += 1;
      }
    }
  }
  return { total, qualifying };
}

export function promotionMetrics(d: Database, brokerId: string): PromotionMetrics {
  const own = personalSales(d, brokerId);
  const team = downlineIds(d, brokerId).reduce((s, id) => s + personalSales(d, id).total, 0);
  return {
    personalSalesPaise: own.total,
    teamSalesPaise: team,
    teamMembers: directDownline(d, brokerId).filter((b) => b.isActive).length,
    qualifyingTransactions: own.qualifying,
  };
}

export function evaluatePromotion(d: Database, brokerId: string, actor: Actor) {
  const broker = d.brokers.find((b) => b.id === brokerId);
  if (!broker || !broker.isActive || broker.role !== 'BROKER') return null;
  const target = nextLevel(broker.level);
  if (!target) return null;
  const rule = d.promotionRules.find((r) => r.targetLevel === target && r.isActive);
  if (!rule) return null; // never assume criteria the admin has not configured
  const m = promotionMetrics(d, brokerId);
  const eligible =
    m.personalSalesPaise >= rule.personalSalesTargetPaise &&
    m.teamSalesPaise >= rule.teamSalesTargetPaise &&
    m.teamMembers >= rule.minTeamMembers &&
    m.qualifyingTransactions >= rule.minQualifyingTransactions;
  if (!eligible) return null;
  if (d.promotionRequests.some((r) => r.brokerId === brokerId && r.status === 'PENDING')) return null;

  if (rule.requiresApproval) {
    d.promotionRequests.unshift({
      id: uid(),
      brokerId,
      fromLevel: broker.level,
      toLevel: target,
      status: 'PENDING',
      metrics: m,
      createdAt: now(),
    });
    notify(d, 'ADMINS', 'Promotion approval required', `${broker.fullName} (${broker.code}) is eligible for ${target}.`, '/promotions');
    notify(d, userIdForBroker(d, brokerId), 'You are eligible for promotion', `Your promotion to ${target} is awaiting admin approval.`, '/promotions');
    audit(d, actor, 'PROMOTION_ELIGIBLE', 'Broker', brokerId, `${broker.fullName} met ${target} criteria; sent for admin approval.`);
    return 'REQUESTED' as const;
  }
  applyPromotion(d, brokerId, target, 'AUTOMATIC', { id: 'system', name: 'System (auto-promotion)' }, m);
  return 'PROMOTED' as const;
}

export function applyPromotion(
  d: Database,
  brokerId: string,
  to: BrokerLevel,
  mode: 'AUTOMATIC' | 'ADMIN_APPROVED' | 'MANUAL',
  actor: Actor,
  metrics?: PromotionMetrics,
) {
  const broker = d.brokers.find((b) => b.id === brokerId)!;
  const from = broker.level;
  broker.level = to;
  d.promotionHistory.unshift({ id: uid(), brokerId, fromLevel: from, toLevel: to, mode, at: now(), by: actor.name, metrics });
  notify(d, userIdForBroker(d, brokerId), 'Congratulations on your promotion!', `You have been promoted from ${from} to ${to}.`, '/promotions');
  notify(d, 'ADMINS', 'Broker promoted', `${broker.fullName} promoted ${from} → ${to} (${mode.toLowerCase().replace('_', ' ')}).`, `/brokers/${brokerId}`);
  audit(d, actor, 'PROMOTION_APPLIED', 'Broker', brokerId, `${broker.fullName} promoted ${from} → ${to} (${mode}).`);
}

/** After a verified payment: evaluate the seller and every upline (their team sales changed). */
export function evaluateChain(d: Database, sellerId: string, actor: Actor) {
  evaluatePromotion(d, sellerId, actor);
  for (const u of uplineChain(d, sellerId)) evaluatePromotion(d, u.id, actor);
}

export function userIdForBroker(d: Database, brokerId: string) {
  return d.users.find((u) => u.brokerId === brokerId)?.id ?? `broker:${brokerId}`;
}
