/**
 * Ownership records and transfers.
 *  - history is never overwritten: a transfer ENDS the current record (end_date) and CREATES new ones
 *  - active shares of a property never exceed 100 % (row lock on the property + DB trigger backstop)
 *  - a transfer moves one owner's share; the new owners' shares must add up to exactly that share
 *  - every change is audited; transfers record the authorised user who approved them
 * Ownership created automatically from completed sales arrives with bookings (Phase 4).
 */
import type { Request } from 'express';
import {
  toPaise,
  type CreateOwnershipInput,
  type OwnershipDto,
  type OwnershipTransferDto,
  type Paginated,
  type TransferOwnershipInput,
  type ownershipListQuerySchema,
} from '@rems/shared-types';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { day, dec, nextCounter, pad, toDate } from '../../shared/counters.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import type { Actor } from '../../shared/context.js';

const include = {
  property: { select: { propertyCode: true, project: { select: { projectName: true } } } },
  customer: { select: { fullName: true, customerCode: true } },
} as const;
type Row = Prisma.OwnershipRecordGetPayload<{ include: typeof include }>;

const toDto = (r: Row): OwnershipDto => ({
  id: r.id,
  propertyId: r.propertyId,
  propertyCode: r.property.propertyCode,
  projectName: r.property.project.projectName,
  customerId: r.customerId,
  customerName: r.customer.fullName,
  customerCode: r.customer.customerCode,
  percentage: dec(r.percentage)!,
  startDate: day(r.startDate)!,
  endDate: day(r.endDate),
  verificationStatus: r.verificationStatus,
  createdByTransferId: r.createdByTransferId,
  endedByTransferId: r.endedByTransferId,
  notes: r.notes,
  createdAt: r.createdAt.toISOString(),
});

/** Locks the property row for the rest of the transaction (serialises ownership changes per property). */
async function lockProperty(tx: Tx, companyId: string, propertyId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM properties WHERE id = ${propertyId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  if (!rows.length) throw notFound('Property');
}

async function activeTotalPaise(tx: Tx, companyId: string, propertyId: string) {
  const agg = await tx.ownershipRecord.aggregate({
    where: { companyId, propertyId, endDate: null },
    _sum: { percentage: true },
  });
  return toPaise((agg._sum.percentage ?? new Prisma.Decimal(0)).toFixed(2));
}

async function assertCustomers(tx: Tx, companyId: string, ids: string[]) {
  if (new Set(ids).size !== ids.length) throw badRequest('The same customer is listed more than once.');
  const found = await tx.customer.count({ where: { companyId, id: { in: ids } } });
  if (found !== ids.length) throw notFound('Customer');
}

export async function listOwnerships(
  companyId: string,
  q: Partial<z.infer<typeof ownershipListQuerySchema>> & { page: number; pageSize: number },
): Promise<Paginated<OwnershipDto>> {
  const where: Prisma.OwnershipRecordWhereInput = {
    companyId,
    ...(q.propertyId ? { propertyId: q.propertyId } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.activeOnly ? { endDate: null } : {}),
    ...(q.search
      ? {
          OR: [
            { customer: { fullName: { contains: q.search, mode: 'insensitive' } } },
            { property: { propertyCode: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  return db.tenant(companyId, async (tx) => {
    const [rows, total] = await Promise.all([
      tx.ownershipRecord.findMany({
        where,
        include,
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      tx.ownershipRecord.count({ where }),
    ]);
    return { data: rows.map(toDto), page: q.page, pageSize: q.pageSize, total };
  });
}

export async function getOwnership(companyId: string, id: string) {
  const r = await db.tenant(companyId, (tx) => tx.ownershipRecord.findFirst({ where: { id, companyId }, include }));
  if (!r) throw notFound('Ownership record');
  return toDto(r);
}

export async function createOwnership(req: Request, companyId: string, input: CreateOwnershipInput) {
  const ids = await db.tenant(companyId, async (tx) => {
    await lockProperty(tx, companyId, input.propertyId);
    await assertCustomers(tx, companyId, input.owners.map((o) => o.customerId));

    const existing = await tx.ownershipRecord.findMany({
      where: { companyId, propertyId: input.propertyId, endDate: null, customerId: { in: input.owners.map((o) => o.customerId) } },
    });
    if (existing.length) throw badRequest('A listed customer already holds an active share. Use a transfer to change shares.');

    const adding = input.owners.reduce((s, o) => s + toPaise(o.percentage), 0n);
    const current = await activeTotalPaise(tx, companyId, input.propertyId);
    if (current + adding > 10_000n) {
      throw new AppError(422, 'OWNERSHIP_EXCEEDS_100', `Active ownership would be ${Number(current + adding) / 100}% (maximum 100%).`);
    }

    const created: string[] = [];
    for (const o of input.owners) {
      const r = await tx.ownershipRecord.create({
        data: {
          companyId,
          propertyId: input.propertyId,
          customerId: o.customerId,
          percentage: new Prisma.Decimal(o.percentage),
          startDate: toDate(input.startDate)!,
          notes: input.notes,
          createdById: req.actor?.userId ?? null,
        },
      });
      created.push(r.id);
    }
    await writeAudit(tx, req, {
      companyId,
      action: 'OWNERSHIP_CREATED',
      entityType: 'Property',
      entityId: input.propertyId,
      metadata: { owners: input.owners, startDate: input.startDate, recordIds: created },
    });
    return created;
  });
  return db.tenant(companyId, async (tx) =>
    (await tx.ownershipRecord.findMany({ where: { id: { in: ids } }, include })).map(toDto),
  );
}

export async function transferOwnership(req: Request, companyId: string, actor: Actor, recordId: string, input: TransferOwnershipInput) {
  return db.tenant(companyId, async (tx) => {
    const record = await tx.ownershipRecord.findFirst({ where: { id: recordId, companyId } });
    if (!record) throw notFound('Ownership record');
    await lockProperty(tx, companyId, record.propertyId);
    // Re-read under the lock.
    const fresh = await tx.ownershipRecord.findUniqueOrThrow({ where: { id: recordId } });
    if (fresh.endDate) throw new AppError(409, 'ALREADY_ENDED', 'This ownership record has already ended.');

    const transferDate = toDate(input.transferDate)!;
    if (transferDate < fresh.startDate) throw badRequest('The transfer date cannot be before the ownership start date.');

    await assertCustomers(tx, companyId, input.newOwners.map((o) => o.customerId));
    const newTotal = input.newOwners.reduce((s, o) => s + toPaise(o.percentage), 0n);
    if (newTotal !== toPaise(fresh.percentage.toFixed(2))) {
      throw new AppError(
        422,
        'SHARE_MISMATCH',
        `New owners' shares add up to ${Number(newTotal) / 100}% but the transferred share is ${fresh.percentage.toFixed(2)}%.`,
      );
    }

    const n = await nextCounter(tx, companyId, 'ownership_transfer');
    const transfer = await tx.ownershipTransfer.create({
      data: {
        companyId,
        propertyId: fresh.propertyId,
        transferNumber: `TRF-${pad(n)}`,
        transferDate,
        reason: input.reason,
        approvedById: actor.userId,
      },
    });
    await tx.ownershipRecord.update({ where: { id: fresh.id }, data: { endDate: transferDate, endedByTransferId: transfer.id } });
    for (const o of input.newOwners) {
      await tx.ownershipRecord.create({
        data: {
          companyId,
          propertyId: fresh.propertyId,
          customerId: o.customerId,
          percentage: new Prisma.Decimal(o.percentage),
          startDate: transferDate,
          createdByTransferId: transfer.id,
          createdById: actor.userId,
        },
      });
    }
    await writeAudit(tx, req, {
      companyId,
      action: 'OWNERSHIP_TRANSFERRED',
      entityType: 'Property',
      entityId: fresh.propertyId,
      metadata: {
        transferNumber: transfer.transferNumber,
        fromRecordId: fresh.id,
        fromCustomerId: fresh.customerId,
        percentage: fresh.percentage.toFixed(2),
        newOwners: input.newOwners,
        reason: input.reason,
      },
    });
    return { transferId: transfer.id, transferNumber: transfer.transferNumber };
  });
}

export async function setVerification(req: Request, companyId: string, id: string, status: 'PENDING' | 'VERIFIED' | 'REJECTED') {
  const r = await db.tenant(companyId, async (tx) => {
    const before = await tx.ownershipRecord.findFirst({ where: { id, companyId } });
    if (!before) throw notFound('Ownership record');
    const updated = await tx.ownershipRecord.update({ where: { id }, data: { verificationStatus: status }, include });
    await writeAudit(tx, req, {
      companyId,
      action: 'OWNERSHIP_VERIFICATION_CHANGED',
      entityType: 'Property',
      entityId: before.propertyId,
      metadata: { recordId: id, from: before.verificationStatus, to: status },
    });
    return updated;
  });
  return toDto(r);
}

export async function listTransfers(companyId: string, propertyId: string): Promise<OwnershipTransferDto[]> {
  return db.tenant(companyId, async (tx) => {
    const rows = await tx.ownershipTransfer.findMany({
      where: { companyId, propertyId },
      include: {
        createdRecords: { include: { customer: { select: { fullName: true } } } },
        endedRecords: { include: { customer: { select: { fullName: true } } } },
      },
      orderBy: { transferDate: 'desc' },
    });
    const approverIds = [...new Set(rows.map((r) => r.approvedById))];
    const approvers = new Map(
      (await tx.user.findMany({ where: { companyId, id: { in: approverIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]),
    );
    return rows.map((t) => ({
      id: t.id,
      transferNumber: t.transferNumber,
      propertyId: t.propertyId,
      transferDate: day(t.transferDate)!,
      reason: t.reason,
      approvedByName: approvers.get(t.approvedById) ?? null,
      from: t.endedRecords.map((r) => ({ customerName: r.customer.fullName, percentage: dec(r.percentage)! })),
      to: t.createdRecords.map((r) => ({ customerName: r.customer.fullName, percentage: dec(r.percentage)! })),
      createdAt: t.createdAt.toISOString(),
    }));
  });
}
