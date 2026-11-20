/**
 * Booking & allotment workflow.
 *
 *  create   → PENDING, property AVAILABLE → RESERVED (row lock + one-live-booking-per-property index)
 *  confirm  → CONFIRMED once the booking amount is collected; property → BOOKED; allotment issued
 *  complete → COMPLETED once nothing is outstanding; property → SOLD; 100 % ownership for the customer
 *  cancel   → request (reason + refund amount entered by staff) → approve/reject by an authorised user.
 *             On approval: booking CANCELLED, property released to AVAILABLE, refund liability recorded,
 *             commission reversed. Nothing is deleted.
 */
import type { Request } from 'express';
import type { z } from 'zod';
import type {
  BookingDetailDto,
  CreateBookingInput,
  Paginated,
  BookingDto,
  bookingListQuerySchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/errors.js';
import { iso, nextCounter, pad, toDate } from '../../shared/counters.js';
import { notifyRoles, notifyUsers } from '../../shared/notify.js';
import { brokerScope } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { reverseForCancellation, processBooking } from '../commissions/engine.js';
import { allocate, ledgerFor, ledgersFor, lockBooking, syncPaymentStatus } from '../finance/ledger.js';
import {
  bookingInclude,
  commissionInclude,
  toBookingDto,
  toCommissionDto,
  toTransactionDto,
  transactionInclude,
} from './mappers.js';

const today = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

async function lockProperty(tx: Tx, companyId: string, propertyId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM properties WHERE id = ${propertyId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  if (!rows.length) throw notFound('Property');
}

async function brokerUserId(tx: Tx, brokerId: string | null) {
  if (!brokerId) return null;
  return (await tx.brokerProfile.findUnique({ where: { id: brokerId }, select: { userId: true } }))?.userId ?? null;
}

/** Loads a booking the actor may see (brokers: only their own). 404 otherwise. */
export async function loadBooking(tx: Tx, req: Request, companyId: string, id: string) {
  const scope = await brokerScope(tx, req);
  const b = await tx.booking.findFirst({
    where: { id, companyId, ...(scope ? { brokerId: scope } : {}) },
    include: bookingInclude,
  });
  if (!b) throw notFound('Booking');
  return b;
}

/** Filters shared by the list and the export (brokers are always limited to their own bookings). */
function bookingWhere(companyId: string, scope: string | null, q: z.infer<typeof bookingListQuerySchema>): Prisma.BookingWhereInput {
  return {
    companyId,
    ...(scope ? { brokerId: scope } : q.brokerId ? { brokerId: q.brokerId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.projectId ? { projectId: q.projectId } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.from || q.to ? { bookingDate: { ...(q.from ? { gte: toDate(q.from)! } : {}), ...(q.to ? { lte: toDate(q.to)! } : {}) } } : {}),
    ...(q.search
      ? {
          OR: [
            { bookingNumber: { contains: q.search, mode: 'insensitive' } },
            { customer: { fullName: { contains: q.search, mode: 'insensitive' } } },
            { property: { propertyCode: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
}

export async function listBookings(req: Request, companyId: string, q: z.infer<typeof bookingListQuerySchema>): Promise<Paginated<BookingDto>> {
  return db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const where = bookingWhere(companyId, scope, q);
    const [rows, total] = await Promise.all([
      tx.booking.findMany({ where, include: bookingInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.booking.count({ where }),
    ]);
    const ledgers = await ledgersFor(tx, companyId, rows.map((r) => r.id));
    return { data: rows.map((r) => toBookingDto(r, ledgers.get(r.id)!)), page: q.page, pageSize: q.pageSize, total };
  });
}

// ------------------------------------------------------------------ export
/** Spreadsheet cell: quoted, and formula-like text neutralised (CSV injection). */
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};
const money = (d: Prisma.Decimal | null | undefined) => (d ? d.toFixed(2) : '');
const dayOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '');
export const BOOKINGS_EXPORT_LIMIT = 10_000;

/**
 * Complete booking details for Excel: one row per booking matching the same filters as the list
 * (brokers: only their own). Money comes from the ledger, installment progress from allocating
 * the net amount received oldest-first – the same figures the booking screen shows.
 */
export async function bookingsCsv(req: Request, companyId: string, q: z.infer<typeof bookingListQuerySchema>): Promise<string> {
  const data = await db.tenant(
    companyId,
    async (tx) => {
      const scope = await brokerScope(tx, req);
      const rows = await tx.booking.findMany({
        where: bookingWhere(companyId, scope, q),
        orderBy: [{ bookingDate: 'desc' }, { createdAt: 'desc' }],
        take: BOOKINGS_EXPORT_LIMIT,
        include: {
          property: {
            select: {
              propertyCode: true, propertyType: true, plotNumber: true, unitNumber: true, block: true, floorNumber: true,
              area: true, areaUnit: true, carpetArea: true, builtUpArea: true, ratePerUnit: true, rateUnit: true, totalPrice: true,
              facing: true, status: true, project: { select: { projectName: true, projectCode: true } }, layout: { select: { layoutName: true } },
            },
          },
          customer: { select: { customerCode: true, fullName: true, mobile: true, email: true, address: true, city: true, state: true, pincode: true } },
          broker: { select: { brokerCode: true, user: { select: { fullName: true } } } },
        },
      });
      const ids = rows.map((r) => r.id);
      const [ledgers, installments, allotments, cancellations, refunds] = await Promise.all([
        ledgersFor(tx, companyId, ids),
        tx.installment.findMany({ where: { companyId, bookingId: { in: ids }, cancelledAt: null } }),
        tx.allotment.findMany({ where: { companyId, bookingId: { in: ids } } }),
        tx.bookingCancellation.findMany({ where: { companyId, bookingId: { in: ids } }, orderBy: { createdAt: 'desc' } }),
        tx.refund.findMany({ where: { companyId, bookingId: { in: ids } } }),
      ]);
      return { rows, ledgers, installments, allotments, cancellations, refunds };
    },
    { timeoutMs: 60_000 },
  );

  const byBooking = <T extends { bookingId: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) m.set(x.bookingId, [...(m.get(x.bookingId) ?? []), x]);
    return m;
  };
  const inst = byBooking(data.installments);
  const allot = new Map(data.allotments.map((a) => [a.bookingId, a]));
  const cancel = byBooking(data.cancellations); // newest first
  const refs = byBooking(data.refunds);

  const header = [
    'Booking no.', 'Booking date', 'Booking status', 'Payment status', 'Project', 'Project code', 'Layout', 'Property code', 'Property type',
    'Plot no.', 'Unit no.', 'Tower / block', 'Floor', 'Area', 'Area unit', 'Carpet area', 'Built-up area', 'Rate', 'Rate unit', 'List price',
    'Facing', 'Property status', 'Customer code', 'Customer name', 'Mobile', 'Email', 'Address', 'Broker code', 'Broker',
    'Agreed price', 'Booking amount', 'Approved adjustments', 'Total payable', 'Collected', 'Refunded', 'Net received',
    'Pending verification', 'Outstanding', 'Installments', 'Installments paid', 'Installments overdue', 'Overdue amount',
    'Next due date', 'Next due amount', 'Allotment no.', 'Allotment date', 'Confirmed on', 'Completed on', 'Cancelled on',
    'Cancellation status', 'Cancellation reason', 'Refund agreed', 'Refunds paid', 'Refunds pending', 'Reference no.', 'Notes', 'Created at',
  ];

  const lines = data.rows.map((b) => {
    const l = data.ledgers.get(b.id)!;
    const schedule = allocate(inst.get(b.id) ?? [], l.netCollected);
    const overdue = schedule.filter((i) => i.status === 'OVERDUE');
    const next = schedule.find((i) => i.status !== 'PAID');
    const c = cancel.get(b.id)?.[0];
    const rf = refs.get(b.id) ?? [];
    const sum = (xs: typeof rf) => xs.reduce((s, x) => s.add(x.amount), new Prisma.Decimal(0));
    const p = b.property;
    const cu = b.customer;
    return [
      b.bookingNumber, dayOf(b.bookingDate), b.status, b.paymentStatus, p.project.projectName, p.project.projectCode, p.layout?.layoutName,
      p.propertyCode, p.propertyType, p.plotNumber, p.unitNumber, p.block, p.floorNumber, p.area.toFixed(2), p.areaUnit,
      p.carpetArea?.toFixed(2), p.builtUpArea?.toFixed(2), money(p.ratePerUnit), p.rateUnit, money(p.totalPrice), p.facing, p.status,
      cu.customerCode, cu.fullName, cu.mobile, cu.email, [cu.address, cu.city, cu.state, cu.pincode].filter(Boolean).join(', '),
      b.broker?.brokerCode, b.broker?.user.fullName ?? 'Direct',
      money(b.agreedPrice), money(b.bookingAmount), money(l.approvedAdjustments), money(l.payable), money(l.collected), money(l.refunded),
      money(l.netCollected), money(l.pending), money(l.outstanding),
      schedule.length, schedule.filter((i) => i.status === 'PAID').length, overdue.length,
      overdue.reduce((s, i) => s.add(i.outstanding), new Prisma.Decimal(0)).toFixed(2),
      next?.dueDate ?? '', next?.outstanding ?? '',
      allot.get(b.id)?.allotmentNumber, dayOf(allot.get(b.id)?.issuedAt), dayOf(b.confirmedAt), dayOf(b.completedAt), dayOf(b.cancelledAt),
      c?.status, c?.reason, money(c?.refundAmount),
      sum(rf.filter((x) => x.status === 'PAID')).toFixed(2), sum(rf.filter((x) => x.status !== 'PAID' && x.status !== 'CANCELLED')).toFixed(2),
      b.referenceNumber, b.notes, b.createdAt.toISOString(),
    ]
      .map(csvCell)
      .join(',');
  });
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

export async function getBookingDetail(req: Request, companyId: string, id: string): Promise<BookingDetailDto> {
  return db.tenant(companyId, async (tx) => {
    const b = await loadBooking(tx, req, companyId, id);
    const [ledger, extra, installments, transactions, adjustments, cancellations, refunds, allotment, commissions, company] = await Promise.all([
      ledgerFor(tx, companyId, id),
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          property: { select: { area: true, areaUnit: true, plotNumber: true, unitNumber: true, block: true, layout: { select: { layoutName: true } } } },
          customer: { select: { email: true, address: true, city: true, state: true, pincode: true } },
        },
      }),
      tx.installment.findMany({ where: { companyId, bookingId: id, cancelledAt: null } }),
      tx.transaction.findMany({ where: { companyId, bookingId: id }, include: transactionInclude, orderBy: { createdAt: 'asc' } }),
      tx.bookingAdjustment.findMany({ where: { companyId, bookingId: id }, orderBy: { createdAt: 'asc' } }),
      tx.bookingCancellation.findMany({ where: { companyId, bookingId: id }, orderBy: { createdAt: 'desc' }, take: 1 }),
      tx.refund.findMany({ where: { companyId, bookingId: id }, orderBy: { createdAt: 'asc' } }),
      tx.allotment.findFirst({ where: { companyId, bookingId: id } }),
      tx.commission.findMany({ where: { companyId, bookingId: id }, include: commissionInclude, orderBy: { createdAt: 'asc' } }),
      tx.company.findUniqueOrThrow({ where: { id: companyId } }),
    ]);
    const scope = await brokerScope(tx, req);
    const c = cancellations[0];
    const dto = toBookingDto(b, ledger);
    return {
      ...dto,
      property: {
        ...dto.property,
        area: extra.property.area.toFixed(4),
        areaUnit: extra.property.areaUnit,
        plotNumber: extra.property.plotNumber,
        unitNumber: extra.property.unitNumber,
        block: extra.property.block,
        layoutName: extra.property.layout?.layoutName ?? null,
      },
      customer: {
        ...dto.customer,
        email: extra.customer.email,
        address: [extra.customer.address, extra.customer.city, extra.customer.state, extra.customer.pincode].filter(Boolean).join(', ') || null,
      },
      installments: allocate(installments, ledger.netCollected),
      transactions: transactions.map(toTransactionDto),
      adjustments: adjustments.map((a) => ({ id: a.id, amount: a.amount.toFixed(2), reason: a.reason, status: a.status, createdAt: a.createdAt.toISOString() })),
      cancellation: c
        ? {
            id: c.id,
            reason: c.reason,
            refundAmount: c.refundAmount.toFixed(2),
            status: c.status,
            decisionRemarks: c.decisionRemarks,
            createdAt: c.createdAt.toISOString(),
            decidedAt: iso(c.decidedAt),
          }
        : null,
      refunds: refunds.map((r) => ({
        id: r.id,
        refundNumber: r.refundNumber,
        bookingId: r.bookingId,
        amount: r.amount.toFixed(2),
        reason: r.reason,
        status: r.status,
        paidAt: iso(r.paidAt),
        createdAt: r.createdAt.toISOString(),
      })),
      allotment: allotment ? { allotmentNumber: allotment.allotmentNumber, issuedAt: allotment.issuedAt.toISOString() } : null,
      // Brokers see only their own commission lines.
      commissions: commissions.filter((x) => !scope || x.brokerId === scope).map(toCommissionDto),
      company: {
        name: company.name,
        legalName: company.legalName,
        address: [company.address, company.city, company.state, company.pincode].filter(Boolean).join(', ') || null,
        gstin: company.gstin,
        phone: company.phone,
      },
    };
  });
}

export async function createBooking(req: Request, companyId: string, input: CreateBookingInput) {
  if (new Prisma.Decimal(input.bookingAmount).gt(input.agreedPrice)) throw badRequest('The booking amount cannot exceed the agreed price.');
  try {
    const id = await db.tenant(companyId, async (tx) => {
      await lockProperty(tx, companyId, input.propertyId);
      const property = await tx.property.findFirstOrThrow({ where: { id: input.propertyId }, include: { project: true } });
      if (property.project.archivedAt) throw new AppError(409, 'ARCHIVED', 'The project is archived.');
      if (property.status !== 'AVAILABLE') {
        throw new AppError(409, 'PROPERTY_NOT_AVAILABLE', `${property.propertyCode} is ${property.status.toLowerCase()} and cannot be booked.`);
      }
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, companyId } });
      if (!customer) throw notFound('Customer');
      if (customer.status !== 'ACTIVE') throw badRequest('The customer is inactive.');
      if (input.brokerId) {
        const broker = await tx.brokerProfile.findFirst({ where: { id: input.brokerId, companyId } });
        if (!broker) throw notFound('Broker');
        if (broker.status !== 'ACTIVE') throw badRequest('The broker is inactive.');
      }

      const n = await nextCounter(tx, companyId, 'booking');
      const booking = await tx.booking.create({
        data: {
          companyId,
          bookingNumber: `BKG-${pad(n, 5)}`,
          projectId: property.projectId,
          propertyId: property.id,
          customerId: input.customerId,
          brokerId: input.brokerId ?? null,
          bookingDate: toDate(input.bookingDate)!,
          agreedPrice: new Prisma.Decimal(input.agreedPrice),
          bookingAmount: new Prisma.Decimal(input.bookingAmount),
          referenceNumber: input.referenceNumber,
          notes: input.notes,
          createdById: req.actor!.userId,
        },
      });
      await tx.property.update({ where: { id: property.id }, data: { status: 'RESERVED', version: { increment: 1 } } });
      await writeAudit(tx, req, {
        companyId,
        action: 'BOOKING_CREATED',
        entityType: 'Booking',
        entityId: booking.id,
        metadata: { bookingNumber: booking.bookingNumber, propertyCode: property.propertyCode, agreedPrice: input.agreedPrice },
      });
      await writeAudit(tx, req, {
        companyId,
        action: 'PROPERTY_STATUS_CHANGED',
        entityType: 'Property',
        entityId: property.id,
        metadata: { from: 'AVAILABLE', to: 'RESERVED', reason: `Booking ${booking.bookingNumber}` },
      });
      const note = {
        type: 'NEW_BOOKING',
        title: 'New booking',
        message: `${booking.bookingNumber}: ${property.propertyCode} for ${customer.fullName}.`,
        link: `/bookings/${booking.id}`,
      };
      await notifyRoles(tx, companyId, ['COMPANY_ADMIN', 'MANAGER'], note);
      await notifyUsers(tx, companyId, [await brokerUserId(tx, booking.brokerId)], note);
      return booking.id;
    });
    return getBookingDetail(req, companyId, id);
  } catch (err) {
    // The partial unique index is the last line of defence against concurrent double booking.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(409, 'PROPERTY_ALREADY_BOOKED', 'This property already has an active booking.');
    }
    throw err;
  }
}

export async function confirmBooking(req: Request, companyId: string, id: string) {
  await db.tenant(companyId, async (tx) => {
    await lockBooking(tx, companyId, id);
    const b = await loadBooking(tx, req, companyId, id);
    if (b.status !== 'PENDING') throw new AppError(409, 'INVALID_STATUS', `A ${b.status.toLowerCase()} booking cannot be confirmed.`);
    const ledger = await ledgerFor(tx, companyId, id);
    if (ledger.netCollected.lt(b.bookingAmount)) {
      throw new AppError(409, 'BOOKING_AMOUNT_NOT_RECEIVED', `The booking amount of ₹${b.bookingAmount.toFixed(2)} has not been received and verified yet.`);
    }
    await tx.booking.update({ where: { id }, data: { status: 'CONFIRMED', confirmedAt: new Date(), confirmedById: req.actor!.userId } });
    await tx.property.update({ where: { id: b.propertyId }, data: { status: 'BOOKED', version: { increment: 1 } } });
    const n = await nextCounter(tx, companyId, 'allotment');
    const allotment = await tx.allotment.create({
      data: { companyId, bookingId: id, allotmentNumber: `ALT-${pad(n, 5)}`, issuedById: req.actor!.userId },
    });
    await writeAudit(tx, req, { companyId, action: 'BOOKING_CONFIRMED', entityType: 'Booking', entityId: id, metadata: { allotmentNumber: allotment.allotmentNumber } });
    await writeAudit(tx, req, {
      companyId,
      action: 'PROPERTY_STATUS_CHANGED',
      entityType: 'Property',
      entityId: b.propertyId,
      metadata: { from: 'RESERVED', to: 'BOOKED', reason: `Booking ${b.bookingNumber} confirmed` },
    });
    await processBooking(tx, companyId, id);
    const customerUser = (await tx.customer.findUnique({ where: { id: b.customerId }, select: { userId: true } }))?.userId;
    await notifyUsers(tx, companyId, [await brokerUserId(tx, b.brokerId), customerUser], {
      type: 'BOOKING_CONFIRMED',
      title: 'Booking confirmed',
      message: `${b.bookingNumber} for ${b.property.propertyCode} is confirmed. Allotment ${allotment.allotmentNumber}.`,
      link: `/bookings/${id}`,
    });
  });
  return getBookingDetail(req, companyId, id);
}

export async function completeBooking(req: Request, companyId: string, id: string) {
  await db.tenant(companyId, async (tx) => {
    await lockBooking(tx, companyId, id);
    const b = await loadBooking(tx, req, companyId, id);
    if (b.status !== 'CONFIRMED') throw new AppError(409, 'INVALID_STATUS', 'Only a confirmed booking can be completed.');
    const ledger = await ledgerFor(tx, companyId, id);
    if (ledger.outstanding.gt(0) || ledger.pending.gt(0)) {
      throw new AppError(409, 'OUTSTANDING_BALANCE', `₹${ledger.outstanding.toFixed(2)} is still outstanding (or payments await verification).`);
    }
    const owners = await tx.ownershipRecord.count({ where: { companyId, propertyId: b.propertyId, endDate: null } });
    if (owners) {
      throw new AppError(409, 'PROPERTY_HAS_OWNERS', 'The property already has registered owners. Record a transfer from the property page instead.');
    }
    await tx.booking.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date() } });
    await tx.property.update({ where: { id: b.propertyId }, data: { status: 'SOLD', version: { increment: 1 } } });
    const record = await tx.ownershipRecord.create({
      data: {
        companyId,
        propertyId: b.propertyId,
        customerId: b.customerId,
        percentage: new Prisma.Decimal(100),
        startDate: today(),
        notes: `Sale completed – booking ${b.bookingNumber}`,
        createdById: req.actor!.userId,
      },
    });
    await writeAudit(tx, req, { companyId, action: 'BOOKING_COMPLETED', entityType: 'Booking', entityId: id });
    await writeAudit(tx, req, {
      companyId,
      action: 'OWNERSHIP_CREATED',
      entityType: 'Property',
      entityId: b.propertyId,
      metadata: { recordId: record.id, customerId: b.customerId, percentage: '100', source: b.bookingNumber },
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'PROPERTY_STATUS_CHANGED',
      entityType: 'Property',
      entityId: b.propertyId,
      metadata: { from: 'BOOKED', to: 'SOLD', reason: `Booking ${b.bookingNumber} completed` },
    });
    await processBooking(tx, companyId, id);
  });
  return getBookingDetail(req, companyId, id);
}

// ------------------------------------------------------------------ cancellation

export async function requestCancellation(req: Request, companyId: string, id: string, reason: string, refundAmount: string) {
  await db.tenant(companyId, async (tx) => {
    await lockBooking(tx, companyId, id);
    const b = await loadBooking(tx, req, companyId, id);
    if (!['PENDING', 'CONFIRMED'].includes(b.status)) {
      throw new AppError(409, 'INVALID_STATUS', b.status === 'COMPLETED' ? 'A completed sale cannot be cancelled; use an ownership transfer.' : 'This booking is already cancelled.');
    }
    if (await tx.bookingCancellation.count({ where: { companyId, bookingId: id, status: 'PENDING' } })) {
      throw conflict('A cancellation request is already waiting for approval.', 'CANCELLATION_PENDING');
    }
    const ledger = await ledgerFor(tx, companyId, id);
    if (new Prisma.Decimal(refundAmount).gt(ledger.netCollected)) {
      throw badRequest(`The refund cannot exceed the amount collected (₹${ledger.netCollected.toFixed(2)}).`);
    }
    const c = await tx.bookingCancellation.create({
      data: { companyId, bookingId: id, reason, refundAmount: new Prisma.Decimal(refundAmount), requestedById: req.actor!.userId },
    });
    await writeAudit(tx, req, { companyId, action: 'BOOKING_CANCELLATION_REQUESTED', entityType: 'Booking', entityId: id, metadata: { reason, refundAmount, requestId: c.id } });
    await notifyRoles(tx, companyId, ['COMPANY_ADMIN'], {
      type: 'BOOKING_CANCELLATION',
      title: 'Cancellation awaiting approval',
      message: `${b.bookingNumber}: ${reason}`,
      link: `/bookings/${id}`,
    });
  });
  return getBookingDetail(req, companyId, id);
}

export async function decideCancellation(
  req: Request,
  companyId: string,
  id: string,
  input: { approve: boolean; remarks: string; refundAmount?: string },
) {
  await db.tenant(companyId, async (tx) => {
    await lockBooking(tx, companyId, id);
    const b = await loadBooking(tx, req, companyId, id);
    const c = await tx.bookingCancellation.findFirst({ where: { companyId, bookingId: id, status: 'PENDING' } });
    if (!c) throw notFound('Pending cancellation request');
    const now = new Date();

    if (!input.approve) {
      await tx.bookingCancellation.update({ where: { id: c.id }, data: { status: 'REJECTED', decidedById: req.actor!.userId, decidedAt: now, decisionRemarks: input.remarks } });
      await writeAudit(tx, req, { companyId, action: 'BOOKING_CANCELLATION_REJECTED', entityType: 'Booking', entityId: id, metadata: { remarks: input.remarks } });
      return;
    }

    const ledger = await ledgerFor(tx, companyId, id);
    const refund = new Prisma.Decimal(input.refundAmount ?? c.refundAmount);
    if (refund.gt(ledger.netCollected)) throw badRequest(`The refund cannot exceed the amount collected (₹${ledger.netCollected.toFixed(2)}).`);

    await tx.bookingCancellation.update({
      where: { id: c.id },
      data: { status: 'APPROVED', refundAmount: refund, decidedById: req.actor!.userId, decidedAt: now, decisionRemarks: input.remarks },
    });
    await tx.booking.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: now } });
    // Inventory is released only now, after authorised approval.
    await tx.property.update({ where: { id: b.propertyId }, data: { status: 'AVAILABLE', version: { increment: 1 } } });
    await tx.installment.updateMany({ where: { companyId, bookingId: id, cancelledAt: null }, data: { cancelledAt: now } });
    // Payments still awaiting verification can no longer be accepted.
    await tx.transaction.updateMany({
      where: { companyId, bookingId: id, status: 'PENDING', type: 'PAYMENT' },
      data: { status: 'FAILED', statusReason: 'Booking cancelled', verifiedById: req.actor!.userId, verifiedAt: now },
    });
    if (refund.gt(0)) {
      const n = await nextCounter(tx, companyId, 'refund');
      await tx.refund.create({
        data: { companyId, refundNumber: `REF-${pad(n, 5)}`, bookingId: id, amount: refund, reason: `Cancellation: ${c.reason}`, createdById: req.actor!.userId },
      });
    }
    await reverseForCancellation(tx, companyId, id, req.actor!.userId);
    await writeAudit(tx, req, {
      companyId,
      action: 'BOOKING_CANCELLED',
      entityType: 'Booking',
      entityId: id,
      metadata: { reason: c.reason, refundAmount: refund.toFixed(2), approvedBy: req.actor!.email, remarks: input.remarks },
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'PROPERTY_STATUS_CHANGED',
      entityType: 'Property',
      entityId: b.propertyId,
      metadata: { from: b.property.status, to: 'AVAILABLE', reason: `Booking ${b.bookingNumber} cancelled` },
    });
    const customerUser = (await tx.customer.findUnique({ where: { id: b.customerId }, select: { userId: true } }))?.userId;
    await notifyUsers(tx, companyId, [await brokerUserId(tx, b.brokerId), customerUser], {
      type: 'BOOKING_CANCELLATION',
      title: 'Booking cancelled',
      message: `${b.bookingNumber} has been cancelled.${refund.gt(0) ? ` Refund of ₹${refund.toFixed(2)} will be processed.` : ''}`,
      link: `/bookings/${id}`,
    });
  });
  return getBookingDetail(req, companyId, id);
}

// ------------------------------------------------------------------ adjustments

export async function addAdjustment(req: Request, companyId: string, id: string, amount: string, reason: string) {
  await db.tenant(companyId, async (tx) => {
    const b = await loadBooking(tx, req, companyId, id);
    if (b.status === 'CANCELLED' || b.status === 'COMPLETED') throw new AppError(409, 'INVALID_STATUS', `Cannot adjust a ${b.status.toLowerCase()} booking.`);
    const a = await tx.bookingAdjustment.create({
      data: { companyId, bookingId: id, amount: new Prisma.Decimal(amount), reason, createdById: req.actor!.userId },
    });
    await writeAudit(tx, req, { companyId, action: 'BOOKING_ADJUSTMENT_REQUESTED', entityType: 'Booking', entityId: id, metadata: { adjustmentId: a.id, amount, reason } });
  });
  return getBookingDetail(req, companyId, id);
}

export async function decideAdjustment(req: Request, companyId: string, adjustmentId: string, approve: boolean, remarks: string | null) {
  const bookingId = await db.tenant(companyId, async (tx) => {
    const a = await tx.bookingAdjustment.findFirst({ where: { id: adjustmentId, companyId } });
    if (!a) throw notFound('Adjustment');
    if (a.status !== 'PENDING') throw conflict('This adjustment has already been decided.', 'ALREADY_DECIDED');
    await lockBooking(tx, companyId, a.bookingId);
    if (approve) {
      const ledger = await ledgerFor(tx, companyId, a.bookingId);
      if (ledger.payable.add(a.amount).lt(ledger.netCollected)) throw badRequest('The adjusted price would be lower than the amount already collected.');
      if (ledger.payable.add(a.amount).lte(0)) throw badRequest('The adjusted price must stay above zero.');
    }
    await tx.bookingAdjustment.update({
      where: { id: a.id },
      data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: req.actor!.userId, decidedAt: new Date() },
    });
    await syncPaymentStatus(tx, companyId, a.bookingId);
    await writeAudit(tx, req, {
      companyId,
      action: approve ? 'BOOKING_ADJUSTMENT_APPROVED' : 'BOOKING_ADJUSTMENT_REJECTED',
      entityType: 'Booking',
      entityId: a.bookingId,
      metadata: { adjustmentId: a.id, amount: a.amount.toFixed(2), remarks },
    });
    return a.bookingId;
  });
  return getBookingDetail(req, companyId, bookingId);
}

