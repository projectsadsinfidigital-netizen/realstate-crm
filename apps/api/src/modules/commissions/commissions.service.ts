import type { Request } from 'express';
import type { z } from 'zod';
import type {
  CommissionConfigDto,
  CommissionDto,
  CommissionRuleDto,
  CommissionRuleInput,
  CommissionSettings,
  CommissionSummary,
  Paginated,
  PayoutDto,
  commissionListQuerySchema,
  markPayoutPaidSchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { day, iso, nextCounter, pad, toDate } from '../../shared/counters.js';
import { notifyUsers } from '../../shared/notify.js';
import { brokerScope } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { commissionInclude, toCommissionDto } from '../bookings/mappers.js';
import { lockBooking } from '../finance/ledger.js';
import { commissionSettings, processBooking, reverseCommission } from './engine.js';

type RuleRow = Prisma.CommissionRuleGetPayload<{ include: { level: { select: { code: true } } } }>;

const toRuleDto = (r: RuleRow): CommissionRuleDto => ({
  id: r.id,
  levelId: r.levelId,
  levelCode: r.level.code,
  directRate: r.directRate?.toFixed(3) ?? null,
  uplineRate: r.uplineRate?.toFixed(3) ?? null,
  basis: r.basis,
  capAmount: r.capAmount?.toFixed(2) ?? null,
  effectiveFrom: day(r.effectiveFrom)!,
  effectiveTo: day(r.effectiveTo),
  createdAt: r.createdAt.toISOString(),
});

// ------------------------------------------------------------------ configuration

export async function getConfig(companyId: string): Promise<CommissionConfigDto> {
  return db.tenant(companyId, async (tx) => {
    const today = new Date();
    const [levels, rules, settings, counts] = await Promise.all([
      tx.commissionLevel.findMany({ where: { companyId }, orderBy: { rank: 'asc' } }),
      tx.commissionRule.findMany({ where: { companyId }, include: { level: { select: { code: true } } }, orderBy: [{ levelId: 'asc' }, { effectiveFrom: 'desc' }] }),
      commissionSettings(tx, companyId),
      tx.brokerProfile.groupBy({ by: ['levelId'], where: { companyId }, _count: true }),
    ]);
    const current = (levelId: string) =>
      rules.find((r) => r.levelId === levelId && r.effectiveFrom <= today && (!r.effectiveTo || r.effectiveTo > today)) ?? null;
    return {
      levels: levels.map((l) => {
        const r = current(l.id);
        return {
          id: l.id,
          code: l.code,
          name: l.name,
          rank: l.rank,
          currentRule: r ? toRuleDto(r) : null,
          brokerCount: counts.find((c) => c.levelId === l.id)?._count ?? 0,
        };
      }),
      rules: rules.map(toRuleDto),
      settings,
    };
  });
}

/**
 * New rule version for a level. The open rule (if any) is closed the day the new one starts.
 * History is never recalculated: existing commission keeps its rate snapshot.
 */
export async function addRule(req: Request, companyId: string, input: CommissionRuleInput) {
  await db.tenant(companyId, async (tx) => {
    const level = await tx.commissionLevel.findFirst({ where: { id: input.levelId, companyId } });
    if (!level) throw notFound('Level');
    const from = toDate(input.effectiveFrom)!;
    const later = await tx.commissionRule.count({ where: { companyId, levelId: level.id, effectiveFrom: { gte: from } } });
    if (later) throw conflict('A rule starting on or after this date already exists for this level.', 'RULE_OVERLAP');
    await tx.commissionRule.updateMany({ where: { companyId, levelId: level.id, effectiveTo: null }, data: { effectiveTo: from } });
    const rule = await tx.commissionRule.create({
      data: {
        companyId,
        levelId: level.id,
        directRate: input.directRate === null ? null : new Prisma.Decimal(input.directRate),
        uplineRate: input.uplineRate === null ? null : new Prisma.Decimal(input.uplineRate),
        basis: input.basis,
        capAmount: input.capAmount === null ? null : new Prisma.Decimal(input.capAmount),
        effectiveFrom: from,
        createdById: req.actor!.userId,
      },
    });
    await writeAudit(tx, req, { companyId, action: 'COMMISSION_RULE_CREATED', entityType: 'CommissionRule', entityId: rule.id, metadata: { level: level.code, ...input } });
  });
  return getConfig(companyId);
}

export async function saveSettings(req: Request, companyId: string, settings: CommissionSettings) {
  await db.tenant(companyId, async (tx) => {
    const before = await commissionSettings(tx, companyId);
    await tx.companySetting.upsert({
      where: { companyId_key: { companyId, key: 'commission' } },
      create: { companyId, key: 'commission', value: settings as unknown as Prisma.InputJsonValue, updatedById: req.actor!.userId },
      update: { value: settings as unknown as Prisma.InputJsonValue, updatedById: req.actor!.userId },
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'COMMISSION_SETTINGS_UPDATED',
      entityType: 'CompanySetting',
      metadata: { before, after: settings } as unknown as Prisma.InputJsonValue,
    });
  });
  return getConfig(companyId);
}

export async function renameLevel(req: Request, companyId: string, levelId: string, name: string) {
  await db.tenant(companyId, async (tx) => {
    const l = await tx.commissionLevel.findFirst({ where: { id: levelId, companyId } });
    if (!l) throw notFound('Level');
    await tx.commissionLevel.update({ where: { id: levelId }, data: { name } });
    await writeAudit(tx, req, { companyId, action: 'COMMISSION_LEVEL_RENAMED', entityType: 'CommissionLevel', entityId: levelId, metadata: { from: l.name, to: name } });
  });
  return getConfig(companyId);
}

// ------------------------------------------------------------------ ledger

export async function listCommissions(
  req: Request,
  companyId: string,
  q: z.infer<typeof commissionListQuerySchema>,
): Promise<Paginated<CommissionDto> & { summary: CommissionSummary }> {
  return db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const where: Prisma.CommissionWhereInput = {
      companyId,
      ...(scope ? { brokerId: scope } : q.brokerId ? { brokerId: q.brokerId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.bookingId ? { bookingId: q.bookingId } : {}),
      ...(q.search
        ? {
            OR: [
              { commissionNumber: { contains: q.search, mode: 'insensitive' } },
              { broker: { user: { fullName: { contains: q.search, mode: 'insensitive' } } } },
              { booking: { bookingNumber: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [rows, total, sums] = await Promise.all([
      tx.commission.findMany({ where, include: commissionInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.commission.count({ where }),
      tx.commission.groupBy({ by: ['status'], where: { ...where, status: undefined }, _sum: { amount: true } }),
    ]);
    const s = (st: string) => (sums.find((x) => x.status === st)?._sum.amount ?? new Prisma.Decimal(0)).toFixed(2);
    return {
      data: rows.map(toCommissionDto),
      page: q.page,
      pageSize: q.pageSize,
      total,
      summary: { pending: s('PENDING'), approved: s('APPROVED'), payable: s('PAYABLE'), paid: s('PAID'), reversed: s('REVERSED') },
    };
  });
}

export async function decideCommission(req: Request, companyId: string, id: string, approve: boolean, remarks: string | null) {
  return db.tenant(companyId, async (tx) => {
    const c = await tx.commission.findFirst({ where: { id, companyId }, include: { broker: { select: { userId: true } } } });
    if (!c) throw notFound('Commission');
    if (c.status !== 'PENDING') throw conflict(`This commission is already ${c.status.toLowerCase()}.`, 'ALREADY_DECIDED');
    await tx.commission.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: req.actor!.userId, decidedAt: new Date() } });
    await writeAudit(tx, req, { companyId, action: approve ? 'COMMISSION_APPROVED' : 'COMMISSION_REJECTED', entityType: 'Commission', entityId: id, metadata: { amount: c.amount.toFixed(2), remarks } });
    await notifyUsers(tx, companyId, [c.broker.userId], {
      type: approve ? 'COMMISSION_APPROVED' : 'COMMISSION_REJECTED',
      title: approve ? 'Commission approved' : 'Commission rejected',
      message: `${c.commissionNumber}: ₹${c.amount.toFixed(2)}${remarks ? ` – ${remarks}` : ''}`,
      link: '/my-commission',
    });
    return toCommissionDto(await tx.commission.findUniqueOrThrow({ where: { id }, include: commissionInclude }));
  });
}

export async function reverseOne(req: Request, companyId: string, id: string, reason: string) {
  return db.tenant(companyId, async (tx) => {
    const c = await tx.commission.findFirst({ where: { id, companyId } });
    if (!c) throw notFound('Commission');
    const result = await reverseCommission(tx, companyId, id, reason, req.actor!.userId);
    if (result === 'NOTHING') throw new AppError(409, 'NOT_REVERSIBLE', 'This commission cannot be reversed.');
    await writeAudit(tx, req, { companyId, action: 'COMMISSION_REVERSED', entityType: 'Commission', entityId: id, metadata: { reason, result } });
    return { result };
  });
}

export async function addAdjustment(req: Request, companyId: string, input: { brokerId: string; bookingId?: string | null; amount: string; reason: string }) {
  return db.tenant(companyId, async (tx) => {
    const broker = await tx.brokerProfile.findFirst({ where: { id: input.brokerId, companyId }, include: { level: true } });
    if (!broker) throw notFound('Broker');
    if (input.bookingId && !(await tx.booking.count({ where: { id: input.bookingId, companyId } }))) throw notFound('Booking');
    const n = await nextCounter(tx, companyId, 'commission');
    const c = await tx.commission.create({
      data: {
        companyId,
        commissionNumber: `COM-${pad(n, 5)}`,
        dedupeKey: `ADJ:${n}`,
        bookingId: input.bookingId ?? null,
        brokerId: broker.id,
        kind: 'ADJUSTMENT',
        levelSnapshot: broker.level.code,
        rateSnapshot: new Prisma.Decimal(0),
        eligibleAmount: new Prisma.Decimal(0),
        amount: new Prisma.Decimal(input.amount),
        status: 'PENDING',
        remarks: input.reason,
      },
      include: commissionInclude,
    });
    await writeAudit(tx, req, { companyId, action: 'COMMISSION_ADJUSTMENT_CREATED', entityType: 'Commission', entityId: c.id, metadata: input });
    return toCommissionDto(c);
  });
}

/** Re-runs the engine (idempotent) for one booking or all live bookings. */
export async function recalculate(req: Request, companyId: string, bookingId?: string) {
  const ids = await db.tenant(companyId, async (tx) =>
    (await tx.booking.findMany({ where: { companyId, status: { in: ['CONFIRMED', 'COMPLETED'] }, brokerId: { not: null }, ...(bookingId ? { id: bookingId } : {}) }, select: { id: true } })).map(
      (b) => b.id,
    ),
  );
  if (bookingId && !ids.length) throw badRequest('Commission is only calculated for confirmed or completed bookings with a broker.');
  let created = 0;
  for (const id of ids) {
    created += await db.tenant(companyId, async (tx) => {
      await lockBooking(tx, companyId, id);
      return processBooking(tx, companyId, id);
    });
  }
  await db.tenant(companyId, (tx) => writeAudit(tx, req, { companyId, action: 'COMMISSION_RECALCULATED', entityType: 'Commission', metadata: { bookings: ids.length, created } }));
  return { bookings: ids.length, created };
}

// ------------------------------------------------------------------ payouts

const payoutInclude = {
  broker: { select: { id: true, brokerCode: true, user: { select: { fullName: true, id: true } } } },
  _count: { select: { commissions: true } },
} satisfies Prisma.CommissionPayoutInclude;
type PayoutRow = Prisma.CommissionPayoutGetPayload<{ include: typeof payoutInclude }>;

const toPayoutDto = (p: PayoutRow): PayoutDto => ({
  id: p.id,
  payoutNumber: p.payoutNumber,
  broker: { id: p.broker.id, brokerCode: p.broker.brokerCode, fullName: p.broker.user.fullName },
  totalAmount: p.totalAmount.toFixed(2),
  status: p.status,
  method: p.method,
  reference: p.reference,
  notes: p.notes,
  commissionCount: p._count.commissions,
  createdAt: p.createdAt.toISOString(),
  approvedAt: iso(p.approvedAt),
  paidAt: iso(p.paidAt),
});

export async function listPayouts(req: Request, companyId: string, status?: string) {
  return db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const rows = await tx.commissionPayout.findMany({
      where: { companyId, ...(scope ? { brokerId: scope } : {}), ...(status ? { status: status as PayoutRow['status'] } : {}) },
      include: payoutInclude,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(toPayoutDto);
  });
}

/** Bundles every approved, unpaid line of a broker (incl. clawbacks) into one payout. */
export async function createPayout(req: Request, companyId: string, brokerId: string, notes: string | null) {
  return db.tenant(companyId, async (tx) => {
    const broker = await tx.brokerProfile.findFirst({ where: { id: brokerId, companyId } });
    if (!broker) throw notFound('Broker');
    const lines = await tx.commission.findMany({ where: { companyId, brokerId, status: 'APPROVED', payoutId: null } });
    const total = lines.reduce((s, l) => s.add(l.amount), new Prisma.Decimal(0));
    if (!lines.length || total.lte(0)) throw badRequest('There is no positive approved commission to pay this broker.');
    const n = await nextCounter(tx, companyId, 'payout');
    const payout = await tx.commissionPayout.create({
      data: { companyId, payoutNumber: `PAY-${pad(n, 5)}`, brokerId, totalAmount: total, notes, createdById: req.actor!.userId },
    });
    await tx.commission.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { status: 'PAYABLE', payoutId: payout.id } });
    await writeAudit(tx, req, { companyId, action: 'PAYOUT_CREATED', entityType: 'CommissionPayout', entityId: payout.id, metadata: { brokerId, total: total.toFixed(2), lines: lines.length } });
    return toPayoutDto(await tx.commissionPayout.findUniqueOrThrow({ where: { id: payout.id }, include: payoutInclude }));
  });
}

async function loadPayout(tx: Tx, companyId: string, id: string) {
  const p = await tx.commissionPayout.findFirst({ where: { id, companyId }, include: payoutInclude });
  if (!p) throw notFound('Payout');
  return p;
}

export async function approvePayout(req: Request, companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => {
    const p = await loadPayout(tx, companyId, id);
    if (p.status !== 'PENDING_APPROVAL') throw conflict(`The payout is ${p.status.toLowerCase().replace('_', ' ')}.`, 'INVALID_STATUS');
    await tx.commissionPayout.update({ where: { id }, data: { status: 'APPROVED', approvedById: req.actor!.userId, approvedAt: new Date() } });
    await writeAudit(tx, req, { companyId, action: 'PAYOUT_APPROVED', entityType: 'CommissionPayout', entityId: id, metadata: { total: p.totalAmount.toFixed(2) } });
    return toPayoutDto(await loadPayout(tx, companyId, id));
  });
}

/** Records that the money was transferred (outside the system). */
export async function markPayoutPaid(req: Request, companyId: string, id: string, input: z.infer<typeof markPayoutPaidSchema>) {
  return db.tenant(companyId, async (tx) => {
    const p = await loadPayout(tx, companyId, id);
    if (p.status !== 'APPROVED') throw conflict('Only an approved payout can be marked as paid.', 'INVALID_STATUS');
    const paidAt = toDate(input.paidDate)!;
    await tx.commissionPayout.update({ where: { id }, data: { status: 'PAID', method: input.method, reference: input.reference, paidAt, paidById: req.actor!.userId } });
    await tx.commission.updateMany({ where: { payoutId: id, companyId }, data: { status: 'PAID', paidAt } });
    await writeAudit(tx, req, { companyId, action: 'PAYOUT_PAID', entityType: 'CommissionPayout', entityId: id, metadata: { total: p.totalAmount.toFixed(2), method: input.method, reference: input.reference } });
    await notifyUsers(tx, companyId, [p.broker.user.id], {
      type: 'COMMISSION_PAID',
      title: 'Commission paid',
      message: `${p.payoutNumber}: ₹${p.totalAmount.toFixed(2)} paid${input.reference ? ` (ref ${input.reference})` : ''}.`,
      link: '/my-commission',
    });
    return toPayoutDto(await loadPayout(tx, companyId, id));
  });
}

export async function cancelPayout(req: Request, companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => {
    const p = await loadPayout(tx, companyId, id);
    if (!['PENDING_APPROVAL', 'APPROVED'].includes(p.status)) throw conflict('A paid payout cannot be cancelled.', 'INVALID_STATUS');
    await tx.commissionPayout.update({ where: { id }, data: { status: 'CANCELLED' } });
    await tx.commission.updateMany({ where: { payoutId: id, companyId }, data: { status: 'APPROVED', payoutId: null } });
    await writeAudit(tx, req, { companyId, action: 'PAYOUT_CANCELLED', entityType: 'CommissionPayout', entityId: id });
    return toPayoutDto(await loadPayout(tx, companyId, id));
  });
}
