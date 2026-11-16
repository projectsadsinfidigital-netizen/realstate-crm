/**
 * Commission engine (P1/P2/P3…).
 *
 * Rules agreed for this company setup:
 *  - P1 = 2 % direct. P2/P3 have NO rate until the Company Admin enters one → no commission for them.
 *  - Basis (per seller's rule): COLLECTED_AMOUNT (default; each successful payment), BOOKING_AMOUNT
 *    (once collected) or AGREED_PRICE (once fully collected). Never on money not collected.
 *  - Upline commission is OFF until enabled in settings. STACKED = uplines earn on top;
 *    SPLIT = upline amounts are taken out of the seller's direct commission.
 *  - New commission is PENDING until approved (approvalRequired, default true).
 *  - Every record has a dedupe key (unique in the DB) – re-running never double-pays.
 *  - Ledger rows are immutable (DB column grants). Corrections are new REVERSAL / ADJUSTMENT rows.
 *
 * Reversal policy (please confirm – spec item "commission reversal rules"):
 *  - bounced/reversed payment: commission from that payment is voided if unpaid, clawed back if paid
 *  - refund: refunded amount × original rate is clawed back per beneficiary (capped at what they hold)
 *  - approved cancellation: all unpaid commission of the booking is voided; paid/payable is clawed back
 */
import type { CommissionSettings } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';
import { nextCounter, pad } from '../../shared/counters.js';
import { notifyUsers } from '../../shared/notify.js';
import { ledgerFor } from '../finance/ledger.js';
import { loadBrokers, uplineChain, type BrokerRow } from '../brokers/hierarchy.js';

const ZERO = new Prisma.Decimal(0);
const pct = (amount: Prisma.Decimal, rate: Prisma.Decimal) => amount.mul(rate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export const DEFAULT_COMMISSION_SETTINGS: CommissionSettings = {
  approvalRequired: true,
  uplineEnabled: false,
  uplineDepth: 0,
  uplineMode: 'STACKED',
  requireConfirmedBooking: true,
  requireKycVerified: false,
  requireActiveBroker: true,
};

export async function commissionSettings(tx: Tx, companyId: string): Promise<CommissionSettings> {
  const row = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'commission' } } });
  return { ...DEFAULT_COMMISSION_SETTINGS, ...((row?.value as object | null) ?? {}) };
}

/** Rule of a level valid on `date` (effective_from ≤ date < effective_to). */
export async function ruleFor(tx: Tx, companyId: string, levelId: string, date: Date) {
  return tx.commissionRule.findFirst({
    where: {
      companyId,
      levelId,
      effectiveFrom: { lte: date },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: date } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}

/** Levels P1–P3 and the one known rate (P1 = 2 % direct on collected money). Used for new companies. */
export async function createDefaultCommissionSetup(tx: Tx, companyId: string, today = new Date()) {
  const levels = [];
  for (const [code, rank] of [['P1', 1], ['P2', 2], ['P3', 3]] as const) {
    levels.push(
      await tx.commissionLevel.upsert({
        where: { companyId_code: { companyId, code } },
        create: { companyId, code, name: code, rank },
        update: {},
      }),
    );
  }
  const p1 = levels[0]!;
  if (!(await tx.commissionRule.count({ where: { companyId, levelId: p1.id } }))) {
    await tx.commissionRule.create({
      data: {
        companyId,
        levelId: p1.id,
        directRate: new Prisma.Decimal('2'),
        basis: 'COLLECTED_AMOUNT',
        effectiveFrom: new Date(`${today.toISOString().slice(0, 10)}T00:00:00.000Z`),
      },
    });
  }
  return levels;
}

async function nextNumber(tx: Tx, companyId: string) {
  return `COM-${pad(await nextCounter(tx, companyId, 'commission'), 5)}`;
}

async function userIdOfBroker(tx: Tx, brokerId: string) {
  return (await tx.brokerProfile.findUnique({ where: { id: brokerId }, select: { userId: true } }))?.userId ?? null;
}

interface Event {
  key: string;
  eligible: Prisma.Decimal;
  date: Date;
  transactionId: string | null;
}

/**
 * Generates any commission that is due for a booking and not generated yet.
 * Idempotent: call it after every payment success, booking confirmation or rule change.
 * Must run inside the booking-locked transaction.
 */
export async function processBooking(tx: Tx, companyId: string, bookingId: string): Promise<number> {
  const booking = await tx.booking.findFirst({
    where: { id: bookingId, companyId },
    include: { customer: { select: { kycStatus: true } } },
  });
  if (!booking?.brokerId) return 0;
  const settings = await commissionSettings(tx, companyId);

  if (booking.status === 'CANCELLED') return 0;
  if (settings.requireConfirmedBooking && !['CONFIRMED', 'COMPLETED'].includes(booking.status)) return 0;
  if (settings.requireKycVerified && booking.customer.kycStatus !== 'VERIFIED') return 0;

  const brokers = await loadBrokers(tx, companyId);
  const seller = brokers.find((b) => b.id === booking.brokerId);
  if (!seller) return 0;

  const ledger = await ledgerFor(tx, companyId, bookingId);
  const payments = await tx.transaction.findMany({
    where: { companyId, bookingId, type: 'PAYMENT', status: { in: ['SUCCESS', 'REFUNDED'] } },
    orderBy: { paymentDate: 'asc' },
  });
  if (!payments.length) return 0;
  const lastPaymentDate = payments[payments.length - 1]!.paymentDate;

  const sellerRule = await ruleFor(tx, companyId, seller.levelId, lastPaymentDate);
  const basis = sellerRule?.basis ?? 'COLLECTED_AMOUNT';

  const events: Event[] = [];
  if (basis === 'COLLECTED_AMOUNT') {
    for (const p of payments) events.push({ key: `TX:${p.id}`, eligible: p.amount, date: p.paymentDate, transactionId: p.id });
  } else if (basis === 'BOOKING_AMOUNT') {
    if (booking.bookingAmount.gt(0) && ledger.netCollected.gte(booking.bookingAmount)) {
      events.push({ key: `BOOKING:${booking.id}`, eligible: booking.bookingAmount, date: lastPaymentDate, transactionId: null });
    }
  } else if (ledger.netCollected.gte(ledger.payable)) {
    events.push({ key: `FULL:${booking.id}`, eligible: booking.agreedPrice, date: lastPaymentDate, transactionId: null });
  }

  let created = 0;
  for (const ev of events) created += await generateForEvent(tx, companyId, booking.id, seller, brokers, settings, basis, ev);
  return created;
}

async function generateForEvent(
  tx: Tx,
  companyId: string,
  bookingId: string,
  seller: BrokerRow,
  brokers: BrokerRow[],
  settings: CommissionSettings,
  basis: 'COLLECTED_AMOUNT' | 'BOOKING_AMOUNT' | 'AGREED_PRICE',
  ev: Event,
) {
  type Beneficiary = { broker: BrokerRow; kind: 'DIRECT' | 'UPLINE'; generation: number | null; rate: Prisma.Decimal; ruleId: string | null; cap: Prisma.Decimal | null };
  const list: Beneficiary[] = [];

  const sRule = await ruleFor(tx, companyId, seller.levelId, ev.date);
  list.push({ broker: seller, kind: 'DIRECT', generation: null, rate: sRule?.directRate ?? ZERO, ruleId: sRule?.id ?? null, cap: sRule?.capAmount ?? null });

  if (settings.uplineEnabled && settings.uplineDepth > 0) {
    const chain = uplineChain(brokers, seller.id).slice(0, settings.uplineDepth);
    for (const [i, u] of chain.entries()) {
      const r = await ruleFor(tx, companyId, u.levelId, ev.date);
      list.push({ broker: u, kind: 'UPLINE', generation: i + 1, rate: r?.uplineRate ?? ZERO, ruleId: r?.id ?? null, cap: r?.capAmount ?? null });
    }
  }

  // Amounts before caps.
  const amounts = list.map((b) => pct(ev.eligible, b.rate));
  if (settings.uplineMode === 'SPLIT') {
    const uplineTotal = amounts.slice(1).reduce((s, a) => s.add(a), ZERO);
    amounts[0] = Prisma.Decimal.max(ZERO, amounts[0]!.sub(uplineTotal));
  }

  let created = 0;
  for (const [i, b] of list.entries()) {
    let amount = amounts[i]!;
    if (amount.lte(0)) continue;
    if (settings.requireActiveBroker && b.broker.status !== 'ACTIVE') continue;
    const dedupeKey = `${ev.key}:${b.broker.id}:${b.kind}`;
    if (await tx.commission.count({ where: { companyId, dedupeKey } })) continue;

    if (b.cap) {
      const held = await tx.commission.aggregate({
        where: { companyId, bookingId, brokerId: b.broker.id, status: { notIn: ['REJECTED', 'REVERSED'] } },
        _sum: { amount: true },
      });
      amount = Prisma.Decimal.min(amount, Prisma.Decimal.max(ZERO, b.cap.sub(held._sum.amount ?? 0)));
      if (amount.lte(0)) continue;
    }

    await tx.commission.create({
      data: {
        companyId,
        commissionNumber: await nextNumber(tx, companyId),
        dedupeKey,
        bookingId,
        transactionId: ev.transactionId,
        brokerId: b.broker.id,
        sellingBrokerId: seller.id,
        kind: b.kind,
        uplineGeneration: b.generation,
        levelSnapshot: b.broker.level.code,
        rateSnapshot: b.rate,
        basis,
        ruleId: b.ruleId,
        eligibleAmount: ev.eligible,
        amount,
        status: settings.approvalRequired ? 'PENDING' : 'APPROVED',
      },
    });
    created++;
    await notifyUsers(tx, companyId, [b.broker.user.id], {
      type: 'COMMISSION_GENERATED',
      title: 'Commission generated',
      message: `₹${amount.toFixed(2)} (${b.rate.toFixed(3)}% ${b.kind.toLowerCase()}) ${settings.approvalRequired ? 'awaiting approval' : 'approved'}.`,
      link: '/my-commission',
    });
  }
  return created;
}

/** Negative clawback entry for a commission that was already paid or is in a payout. */
async function clawback(tx: Tx, companyId: string, original: { id: string; brokerId: string; bookingId: string | null; sellingBrokerId: string | null; levelSnapshot: string; rateSnapshot: Prisma.Decimal; basis: 'COLLECTED_AMOUNT' | 'BOOKING_AMOUNT' | 'AGREED_PRICE' | null }, amount: Prisma.Decimal, eligible: Prisma.Decimal, dedupeKey: string, remarks: string, transactionId: string | null) {
  if (amount.lte(0)) return false;
  if (await tx.commission.count({ where: { companyId, dedupeKey } })) return false;
  await tx.commission.create({
    data: {
      companyId,
      commissionNumber: await nextNumber(tx, companyId),
      dedupeKey,
      bookingId: original.bookingId,
      transactionId,
      brokerId: original.brokerId,
      sellingBrokerId: original.sellingBrokerId,
      kind: 'REVERSAL',
      levelSnapshot: original.levelSnapshot,
      rateSnapshot: original.rateSnapshot,
      basis: original.basis,
      eligibleAmount: eligible.neg(),
      amount: amount.neg(),
      status: 'APPROVED',
      reversalOfId: original.id,
      remarks,
    },
  });
  return true;
}

/** Voids (if unpaid) or claws back (if paid / in a payout) one commission row. */
export async function reverseCommission(tx: Tx, companyId: string, commissionId: string, reason: string, actorUserId: string | null) {
  const c = await tx.commission.findFirst({ where: { id: commissionId, companyId } });
  if (!c || c.kind === 'REVERSAL' || ['REJECTED', 'REVERSED'].includes(c.status)) return 'NOTHING' as const;
  if (c.status === 'PENDING' || c.status === 'APPROVED') {
    await tx.commission.update({ where: { id: c.id }, data: { status: 'REVERSED', decidedById: actorUserId, decidedAt: new Date() } });
    return 'VOIDED' as const;
  }
  await clawback(tx, companyId, c, c.amount, c.eligibleAmount, `REV:${c.id}`, reason, c.transactionId);
  return 'CLAWED_BACK' as const;
}

/** A successful payment was reversed (e.g. cheque bounced): reverse the commission it generated. */
export async function reverseForPayment(tx: Tx, companyId: string, transactionId: string, reason: string, actorUserId: string | null) {
  const rows = await tx.commission.findMany({ where: { companyId, transactionId, kind: { in: ['DIRECT', 'UPLINE'] } } });
  for (const r of rows) await reverseCommission(tx, companyId, r.id, reason, actorUserId);
  await notifyAffected(tx, companyId, rows.map((r) => r.brokerId), 'Commission reversed', reason);
}

/** Money refunded on a booking: claw back refund × original rate per beneficiary, capped at what they hold. */
export async function reverseForRefund(tx: Tx, companyId: string, bookingId: string, refundTxId: string, refundAmount: Prisma.Decimal) {
  const originals = await tx.commission.findMany({
    where: { companyId, bookingId, kind: { in: ['DIRECT', 'UPLINE'] }, status: { notIn: ['REJECTED', 'REVERSED'] } },
    orderBy: { createdAt: 'asc' },
  });
  const byBeneficiary = new Map<string, (typeof originals)[number]>();
  for (const o of originals) if (!byBeneficiary.has(`${o.brokerId}:${o.kind}`)) byBeneficiary.set(`${o.brokerId}:${o.kind}`, o);
  const affected: string[] = [];
  for (const o of byBeneficiary.values()) {
    const held = await tx.commission.aggregate({
      where: { companyId, bookingId, brokerId: o.brokerId, status: { notIn: ['REJECTED', 'REVERSED'] } },
      _sum: { amount: true },
    });
    const amount = Prisma.Decimal.min(pct(refundAmount, o.rateSnapshot), Prisma.Decimal.max(ZERO, new Prisma.Decimal(held._sum.amount ?? 0)));
    if (await clawback(tx, companyId, o, amount, refundAmount, `REFUND:${refundTxId}:${o.brokerId}:${o.kind}`, 'Refund to customer', refundTxId)) {
      affected.push(o.brokerId);
    }
  }
  await notifyAffected(tx, companyId, affected, 'Commission reversed', 'A refund was paid on one of your bookings.');
}

/** Approved cancellation: void unpaid commission, claw back paid / payable commission. */
export async function reverseForCancellation(tx: Tx, companyId: string, bookingId: string, actorUserId: string | null) {
  const rows = await tx.commission.findMany({ where: { companyId, bookingId, kind: { in: ['DIRECT', 'UPLINE', 'ADJUSTMENT'] } } });
  for (const r of rows) await reverseCommission(tx, companyId, r.id, 'Booking cancelled', actorUserId);
  await notifyAffected(tx, companyId, rows.map((r) => r.brokerId), 'Commission reversed', 'A booking was cancelled.');
}

async function notifyAffected(tx: Tx, companyId: string, brokerIds: string[], title: string, message: string) {
  const users = await Promise.all([...new Set(brokerIds)].map((id) => userIdOfBroker(tx, id)));
  await notifyUsers(tx, companyId, users, { type: 'COMMISSION_REVERSED', title, message, link: '/my-commission' });
}
