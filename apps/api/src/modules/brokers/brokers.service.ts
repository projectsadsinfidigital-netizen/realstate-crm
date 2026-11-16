/**
 * Broker profiles and hierarchy.
 *  - a broker is a company user with the BROKER role + a profile (code, referral code, level, upline)
 *  - uplines must be in the same company (composite FK), never oneself (CHECK) and never one's own
 *    downline (DB trigger) – cycles are impossible
 *  - every upline change is kept in broker_referrals; brokers are deactivated, never deleted
 *  - brokers (self:broker) only see themselves and their downline
 */
import { randomInt } from 'node:crypto';
import type { Request } from 'express';
import type { z } from 'zod';
import type {
  BrokerDashboardDto,
  BrokerDto,
  CreateBrokerInput,
  Paginated,
  brokerListQuerySchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../shared/errors.js';
import { authAdmin } from '../../shared/auth-admin.js';
import { day, nextCounter, pad, toDate } from '../../shared/counters.js';
import { notifyUsers } from '../../shared/notify.js';
import { brokerScope } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';
import { ledgersFor } from '../finance/ledger.js';
import { bookingInclude, toBookingDto } from '../bookings/mappers.js';
import { allMetrics, buildTree, downlineIds, loadBrokers } from './hierarchy.js';

export const brokerInclude = {
  user: { select: { id: true, fullName: true, email: true, phone: true } },
  level: { select: { id: true, code: true, name: true } },
  upline: { select: { id: true, brokerCode: true, user: { select: { fullName: true } } } },
  projects: {
    // The filter also drops projects hidden by RLS (an upline viewing a downline broker).
    where: { project: { archivedAt: null } },
    select: { project: { select: { id: true, projectName: true, projectCode: true } } },
    orderBy: { project: { projectName: 'asc' } },
  },
  _count: { select: { downline: true } },
} satisfies Prisma.BrokerProfileInclude;
const include = brokerInclude;
type Row = Prisma.BrokerProfileGetPayload<{ include: typeof include }>;

export const toBrokerDto = (b: Row): BrokerDto => ({
  id: b.id,
  brokerCode: b.brokerCode,
  referralCode: b.referralCode,
  fullName: b.user.fullName,
  email: b.user.email,
  phone: b.user.phone,
  userId: b.user.id,
  level: b.level,
  upline: b.upline ? { id: b.upline.id, brokerCode: b.upline.brokerCode, fullName: b.upline.user.fullName } : null,
  status: b.status,
  joiningDate: day(b.joiningDate)!,
  directDownline: b._count.downline,
  assignedProjects: b.projects.map((p) => p.project),
  createdAt: b.createdAt.toISOString(),
});

/** Ids a broker-scoped user may see: self + whole downline. null = everyone. */
async function visibleIds(tx: Tx, req: Request, companyId: string) {
  const self = await brokerScope(tx, req);
  if (!self) return null;
  return [self, ...downlineIds(await loadBrokers(tx, companyId), self)];
}

export async function loadVisibleBroker(tx: Tx, req: Request, companyId: string, id: string) {
  const visible = await visibleIds(tx, req, companyId);
  if (visible && !visible.includes(id)) throw notFound('Broker');
  const b = await tx.brokerProfile.findFirst({ where: { id, companyId }, include });
  if (!b) throw notFound('Broker');
  return b;
}

export async function listBrokers(req: Request, companyId: string, q: z.infer<typeof brokerListQuerySchema>): Promise<Paginated<BrokerDto>> {
  return db.tenant(companyId, async (tx) => {
    const visible = await visibleIds(tx, req, companyId);
    const where: Prisma.BrokerProfileWhereInput = {
      companyId,
      ...(visible ? { id: { in: visible } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.levelId ? { levelId: q.levelId } : {}),
      ...(q.search
        ? {
            OR: [
              { brokerCode: { contains: q.search, mode: 'insensitive' } },
              { referralCode: { contains: q.search, mode: 'insensitive' } },
              { user: { fullName: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      tx.brokerProfile.findMany({ where, include, orderBy: { createdAt: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.brokerProfile.count({ where }),
    ]);
    return { data: rows.map(toBrokerDto), page: q.page, pageSize: q.pageSize, total };
  });
}

function referralCodeFor(name: string) {
  const letters = name.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3).padEnd(3, 'X');
  return `${letters}${randomInt(10000, 99999)}`;
}

/** Creates the login (or links an existing one), BROKER role and profile at level P1. */
export async function createBroker(req: Request, companyId: string, input: CreateBrokerInput) {
  const pre = await db.tenant(companyId, async (tx) => {
    await assertWithinLimit(tx, companyId, 'brokers');
    if (await tx.user.count({ where: { companyId, email: input.email } })) {
      throw conflict('This email is already a user of your company.', 'DUPLICATE');
    }
    let uplineId: string | null = input.uplineBrokerId ?? null;
    if (input.referralCode) {
      const sponsor = await tx.brokerProfile.findFirst({ where: { companyId, referralCode: input.referralCode.toUpperCase() } });
      if (!sponsor) throw badRequest('Unknown referral code.');
      uplineId = sponsor.id;
    }
    if (uplineId) {
      const upline = await tx.brokerProfile.findFirst({ where: { id: uplineId, companyId } });
      if (!upline) throw notFound('Upline broker');
      if (upline.status !== 'ACTIVE') throw badRequest('The upline broker is inactive.');
    }
    const [role, level] = await Promise.all([
      tx.role.findFirst({ where: { companyId, key: 'BROKER' } }),
      tx.commissionLevel.findFirst({ where: { companyId }, orderBy: { rank: 'asc' } }),
    ]);
    if (!role || !level) throw new AppError(500, 'SETUP_MISSING', 'Broker role or levels are not set up for this company.');
    return { uplineId, roleId: role.id, levelId: level.id };
  });

  const admin = authAdmin();
  let authUserId = await admin.findUserIdByEmail(input.email);
  let created = false;
  if (!authUserId) {
    authUserId = await admin.createUser(input.email, input.password);
    created = true;
  }
  try {
    const brokerId = await db.tenant(companyId, async (tx) => {
      // Locked re-check in the insert transaction (the first check ran before the login was created).
      await assertWithinLimit(tx, companyId, 'brokers');
      const user = await tx.user.create({
        data: { companyId, authUserId: authUserId!, email: input.email, fullName: input.fullName, phone: input.phone },
      });
      await tx.userRole.create({ data: { userId: user.id, roleId: pre.roleId, assignedById: req.actor?.userId } });
      const n = await nextCounter(tx, companyId, 'broker');
      let referralCode = referralCodeFor(input.fullName);
      while (await tx.brokerProfile.count({ where: { companyId, referralCode } })) referralCode = referralCodeFor(input.fullName);
      const b = await tx.brokerProfile.create({
        data: {
          companyId,
          userId: user.id,
          brokerCode: `BRK-${pad(n)}`,
          referralCode,
          uplineBrokerId: pre.uplineId,
          levelId: pre.levelId,
          joiningDate: toDate(input.joiningDate)!,
        },
      });
      await tx.brokerReferral.create({ data: { companyId, brokerId: b.id, toUplineId: pre.uplineId, reason: input.referralCode ? `Referral code ${input.referralCode}` : 'Registration', changedById: req.actor?.userId } });
      await writeAudit(tx, req, {
        companyId,
        action: 'BROKER_REGISTERED',
        entityType: 'Broker',
        entityId: b.id,
        metadata: { brokerCode: b.brokerCode, uplineId: pre.uplineId, linkedExistingLogin: !created },
      });
      if (pre.uplineId) {
        const upUser = (await tx.brokerProfile.findUnique({ where: { id: pre.uplineId }, select: { userId: true } }))?.userId;
        await notifyUsers(tx, companyId, [upUser], { type: 'BROKER_REFERRAL', title: 'New team member', message: `${input.fullName} joined your team.`, link: '/network' });
      }
      return b.id;
    });
    return getBroker(req, companyId, brokerId);
  } catch (err) {
    if (created) await admin.deleteUser(authUserId).catch(() => {});
    throw err;
  }
}

export async function getBroker(req: Request, companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => {
    const b = await loadVisibleBroker(tx, req, companyId, id);
    const metrics = (await allMetrics(tx, companyId)).get(id)!;
    const [history, promotions] = await Promise.all([
      tx.brokerReferral.findMany({ where: { companyId, brokerId: id }, orderBy: { createdAt: 'desc' } }),
      tx.promotionHistory.findMany({ where: { companyId, brokerId: id }, orderBy: { recommendedAt: 'desc' } }),
    ]);
    const names = new Map(
      (
        await tx.brokerProfile.findMany({
          where: { companyId, id: { in: history.flatMap((h) => [h.fromUplineId, h.toUplineId]).filter((x): x is string => !!x) } },
          select: { id: true, user: { select: { fullName: true } } },
        })
      ).map((x) => [x.id, x.user.fullName]),
    );
    return {
      broker: toBrokerDto(b),
      metrics,
      uplineHistory: history.map((h) => ({
        from: h.fromUplineId ? (names.get(h.fromUplineId) ?? '—') : null,
        to: h.toUplineId ? (names.get(h.toUplineId) ?? '—') : null,
        reason: h.reason,
        createdAt: h.createdAt.toISOString(),
      })),
      promotions: promotions.map((p) => ({
        id: p.id,
        fromLevelCode: p.fromLevelCode,
        toLevelCode: p.toLevelCode,
        status: p.status,
        recommendedAt: p.recommendedAt.toISOString(),
        effectiveDate: day(p.effectiveDate),
        remarks: p.remarks,
      })),
    };
  });
}

export async function changeUpline(req: Request, companyId: string, id: string, uplineBrokerId: string | null, reason: string) {
  await db.tenant(companyId, async (tx) => {
    const b = await tx.brokerProfile.findFirst({ where: { id, companyId } });
    if (!b) throw notFound('Broker');
    if (uplineBrokerId === id) throw badRequest('A broker cannot be their own upline.');
    if (uplineBrokerId) {
      const up = await tx.brokerProfile.findFirst({ where: { id: uplineBrokerId, companyId } });
      if (!up) throw notFound('Upline broker');
      if (downlineIds(await loadBrokers(tx, companyId), id).includes(uplineBrokerId)) {
        throw new AppError(422, 'HIERARCHY_CYCLE', 'The new upline is in this broker’s own downline.');
      }
    }
    if (b.uplineBrokerId === uplineBrokerId) throw conflict('That is already the upline.', 'NO_CHANGE');
    await tx.brokerProfile.update({ where: { id }, data: { uplineBrokerId } });
    await tx.brokerReferral.create({ data: { companyId, brokerId: id, fromUplineId: b.uplineBrokerId, toUplineId: uplineBrokerId, reason, changedById: req.actor!.userId } });
    await writeAudit(tx, req, { companyId, action: 'BROKER_UPLINE_CHANGED', entityType: 'Broker', entityId: id, metadata: { from: b.uplineBrokerId, to: uplineBrokerId, reason } });
  });
  return getBroker(req, companyId, id);
}

export async function setStatus(req: Request, companyId: string, id: string, status: 'ACTIVE' | 'INACTIVE', reason: string) {
  await db.tenant(companyId, async (tx) => {
    const b = await tx.brokerProfile.findFirst({ where: { id, companyId } });
    if (!b) throw notFound('Broker');
    if (b.status === status) throw conflict(`The broker is already ${status.toLowerCase()}.`, 'NO_CHANGE');
    if (status === 'ACTIVE') await assertWithinLimit(tx, companyId, 'brokers', 0);
    await tx.brokerProfile.update({ where: { id }, data: { status } });
    await writeAudit(tx, req, { companyId, action: 'BROKER_STATUS_CHANGED', entityType: 'Broker', entityId: id, metadata: { from: b.status, to: status, reason } });
  });
  return getBroker(req, companyId, id);
}

/**
 * Replaces the broker's project assignments. Projects must belong to this company and not be
 * archived. Bookings already made stay visible to the broker even after a project is removed.
 */
export async function setProjects(req: Request, companyId: string, id: string, projectIds: string[]) {
  const wanted = [...new Set(projectIds)];
  await db.tenant(companyId, async (tx) => {
    const b = await tx.brokerProfile.findFirst({ where: { id, companyId }, include: { projects: { select: { projectId: true } } } });
    if (!b) throw notFound('Broker');
    const found = await tx.project.findMany({ where: { companyId, id: { in: wanted }, archivedAt: null }, select: { id: true } });
    if (found.length !== wanted.length) throw badRequest('One or more projects do not exist or are archived.');

    const before = b.projects.map((p) => p.projectId);
    const added = wanted.filter((p) => !before.includes(p));
    const removed = before.filter((p) => !wanted.includes(p));
    if (!added.length && !removed.length) return;

    if (removed.length) await tx.brokerProject.deleteMany({ where: { companyId, brokerId: id, projectId: { in: removed } } });
    if (added.length) {
      await tx.brokerProject.createMany({
        data: added.map((projectId) => ({ companyId, brokerId: id, projectId, assignedById: req.actor!.userId })),
      });
    }
    await writeAudit(tx, req, { companyId, action: 'BROKER_PROJECTS_CHANGED', entityType: 'Broker', entityId: id, metadata: { added, removed } });
    if (added.length) {
      await notifyUsers(tx, companyId, [b.userId], {
        type: 'BROKER_PROJECTS_ASSIGNED',
        title: 'New projects assigned',
        message: `You have been assigned ${added.length} new project${added.length > 1 ? 's' : ''}.`,
        link: '/projects',
      });
    }
  });
  return getBroker(req, companyId, id);
}

/** Manual level change by an authorised admin (recorded in promotion history as APPROVED). */
export async function setLevel(req: Request, companyId: string, id: string, levelId: string, effectiveDate: string, reason: string) {
  // The level changes immediately, so a future effective date would be misleading (no scheduled promotions).
  if (effectiveDate > new Date().toISOString().slice(0, 10)) throw badRequest('The effective date cannot be in the future.');
  await db.tenant(companyId, async (tx) => {
    const b = await tx.brokerProfile.findFirst({ where: { id, companyId }, include: { level: true, user: true } });
    if (!b) throw notFound('Broker');
    const level = await tx.commissionLevel.findFirst({ where: { id: levelId, companyId } });
    if (!level) throw notFound('Level');
    if (level.id === b.levelId) throw conflict('The broker is already at this level.', 'NO_CHANGE');
    await tx.promotionHistory.create({
      data: {
        companyId,
        brokerId: id,
        fromLevelCode: b.level.code,
        toLevelCode: level.code,
        status: 'APPROVED',
        decidedById: req.actor!.userId,
        decidedAt: new Date(),
        effectiveDate: toDate(effectiveDate),
        remarks: `Manual: ${reason}`,
      },
    });
    await tx.brokerProfile.update({ where: { id }, data: { levelId } });
    await writeAudit(tx, req, { companyId, action: 'BROKER_LEVEL_CHANGED', entityType: 'Broker', entityId: id, metadata: { from: b.level.code, to: level.code, reason } });
    await notifyUsers(tx, companyId, [b.userId], { type: 'BROKER_PROMOTION', title: 'Your level changed', message: `You are now ${level.code}.`, link: '/my-dashboard' });
  });
  return getBroker(req, companyId, id);
}

export async function networkTree(req: Request, companyId: string) {
  return db.tenant(companyId, async (tx) => {
    const self = await brokerScope(tx, req);
    const brokers = await loadBrokers(tx, companyId);
    const metrics = await allMetrics(tx, companyId, brokers);
    return { roots: buildTree(brokers, metrics, self ?? undefined) };
  });
}

/** Dashboard for the signed-in broker. */
export async function myDashboard(req: Request, companyId: string): Promise<BrokerDashboardDto> {
  return db.tenant(companyId, async (tx) => {
    const self = await brokerScope(tx, req);
    if (!self) throw forbidden('This dashboard is for brokers.');
    const b = await tx.brokerProfile.findUniqueOrThrow({ where: { id: self }, include: { ...include, level: { select: { id: true, code: true, name: true, rank: true } } } });
    const metrics = (await allMetrics(tx, companyId)).get(self)!;
    const sums = await tx.commission.groupBy({ by: ['status'], where: { companyId, brokerId: self }, _sum: { amount: true } });
    const s = (st: string) => (sums.find((x) => x.status === st)?._sum.amount ?? new Prisma.Decimal(0)).toFixed(2);
    const bookings = await tx.booking.findMany({ where: { companyId, brokerId: self }, include: bookingInclude, orderBy: { createdAt: 'desc' }, take: 8 });
    const ledgers = await ledgersFor(tx, companyId, bookings.map((x) => x.id));
    const next = await tx.commissionLevel.findFirst({ where: { companyId, rank: b.level.rank + 1 } });
    const rule = next ? await tx.promotionRule.findFirst({ where: { companyId, targetLevelId: next.id, isActive: true } }) : null;
    const m = (v: Prisma.Decimal | null) => (v === null ? null : v.toFixed(2));
    return {
      broker: toBrokerDto(b),
      metrics,
      commission: { pending: s('PENDING'), approved: s('APPROVED'), payable: s('PAYABLE'), paid: s('PAID'), reversed: s('REVERSED') },
      recentBookings: bookings.map((x) => toBookingDto(x, ledgers.get(x.id)!)),
      nextLevel: next
        ? {
            code: next.code,
            rule: rule
              ? {
                  id: rule.id,
                  targetLevel: { id: next.id, code: next.code },
                  minPersonalBookingValue: m(rule.minPersonalBookingValue),
                  minPersonalCollected: m(rule.minPersonalCollected),
                  minTeamBookings: rule.minTeamBookings,
                  minTeamCollected: m(rule.minTeamCollected),
                  minActiveTeamMembers: rule.minActiveTeamMembers,
                  requiresApproval: rule.requiresApproval,
                  isActive: rule.isActive,
                }
              : null,
          }
        : null,
    };
  });
}
