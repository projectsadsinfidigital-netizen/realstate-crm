/**
 * Installment schedules. The schedule is a plan; money is allocated to it automatically
 * (oldest due first) from successful payments, so "paid / outstanding / overdue" can never drift.
 */
import type { Request } from 'express';
import type { z } from 'zod';
import type { InstallmentDto, Paginated, generateScheduleSchema, installmentListQuerySchema } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { toDate } from '../../shared/counters.js';
import { brokerScope } from '../../shared/scope.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { allocate, ledgersFor, lockBooking } from '../finance/ledger.js';
import { addMonths } from '../subscriptions/billing.service.js';

async function editableBooking(tx: Tx, companyId: string, bookingId: string) {
  if (!(await lockBooking(tx, companyId, bookingId))) throw notFound('Booking');
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  if (b.status === 'CANCELLED' || b.status === 'COMPLETED') throw new AppError(409, 'INVALID_STATUS', `The booking is ${b.status.toLowerCase()}.`);
  return b;
}

async function nextNumber(tx: Tx, bookingId: string) {
  const max = await tx.installment.aggregate({ where: { bookingId }, _max: { installmentNumber: true } });
  return (max._max.installmentNumber ?? 0) + 1;
}

export async function addInstallment(req: Request, companyId: string, input: { bookingId: string; dueDate: string; dueAmount: string; description: string | null }) {
  return db.tenant(companyId, async (tx) => {
    await editableBooking(tx, companyId, input.bookingId);
    const i = await tx.installment.create({
      data: {
        companyId,
        bookingId: input.bookingId,
        installmentNumber: await nextNumber(tx, input.bookingId),
        dueDate: toDate(input.dueDate)!,
        dueAmount: new Prisma.Decimal(input.dueAmount),
        description: input.description,
      },
    });
    await writeAudit(tx, req, { companyId, action: 'INSTALLMENT_ADDED', entityType: 'Booking', entityId: input.bookingId, metadata: { number: i.installmentNumber, dueDate: input.dueDate, dueAmount: input.dueAmount } });
    return i.id;
  });
}

/**
 * Creates `count` equal installments for whatever is not yet scheduled.
 * If the booking has no schedule yet, the booking amount becomes installment 1 (due on the booking date).
 */
export async function generateSchedule(req: Request, companyId: string, input: z.infer<typeof generateScheduleSchema>) {
  return db.tenant(companyId, async (tx) => {
    const b = await editableBooking(tx, companyId, input.bookingId);
    const ledger = (await ledgersFor(tx, companyId, [b.id])).get(b.id)!;
    const existing = await tx.installment.findMany({ where: { companyId, bookingId: b.id, cancelledAt: null } });
    let scheduled = existing.reduce((s, i) => s.add(i.dueAmount), new Prisma.Decimal(0));
    let number = await nextNumber(tx, b.id);

    if (!existing.length && b.bookingAmount.gt(0)) {
      await tx.installment.create({
        data: { companyId, bookingId: b.id, installmentNumber: number++, dueDate: b.bookingDate, dueAmount: b.bookingAmount, description: 'Booking amount' },
      });
      scheduled = scheduled.add(b.bookingAmount);
    }
    const remaining = ledger.payable.sub(scheduled);
    if (remaining.lte(0)) throw badRequest('The full payable amount is already scheduled.');

    const each = remaining.div(input.count).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
    const first = toDate(input.firstDueDate)!;
    for (let k = 0; k < input.count; k++) {
      const amount = k === input.count - 1 ? remaining.sub(each.mul(input.count - 1)) : each;
      await tx.installment.create({
        data: {
          companyId,
          bookingId: b.id,
          installmentNumber: number++,
          dueDate: addMonths(first, k * input.intervalMonths),
          dueAmount: amount,
          description: `Installment ${k + 1} of ${input.count}`,
        },
      });
    }
    await writeAudit(tx, req, {
      companyId,
      action: 'INSTALLMENT_SCHEDULE_GENERATED',
      entityType: 'Booking',
      entityId: b.id,
      metadata: { count: input.count, firstDueDate: input.firstDueDate, intervalMonths: input.intervalMonths, amount: remaining.toFixed(2) },
    });
  });
}

export async function cancelInstallment(req: Request, companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => {
    const i = await tx.installment.findFirst({ where: { id, companyId } });
    if (!i) throw notFound('Installment');
    await editableBooking(tx, companyId, i.bookingId);
    const ledger = (await ledgersFor(tx, companyId, [i.bookingId])).get(i.bookingId)!;
    const all = await tx.installment.findMany({ where: { companyId, bookingId: i.bookingId, cancelledAt: null } });
    const row = allocate(all, ledger.netCollected).find((x) => x.id === id);
    if (row && Number(row.amountPaid) > 0) throw new AppError(409, 'INSTALLMENT_PAID', 'Money has already been allocated to this installment.');
    await tx.installment.update({ where: { id }, data: { cancelledAt: new Date() } });
    await writeAudit(tx, req, { companyId, action: 'INSTALLMENT_CANCELLED', entityType: 'Booking', entityId: i.bookingId, metadata: { number: i.installmentNumber } });
  });
}

/** Installments across bookings with derived status; ?due=upcoming|overdue filters. */
export async function listInstallments(req: Request, companyId: string, q: z.infer<typeof installmentListQuerySchema>): Promise<Paginated<InstallmentDto>> {
  return db.tenant(companyId, async (tx) => {
    const scope = await brokerScope(tx, req);
    const rows = await tx.installment.findMany({
      where: {
        companyId,
        cancelledAt: null,
        ...(q.bookingId ? { bookingId: q.bookingId } : {}),
        booking: { status: { in: ['PENDING', 'CONFIRMED'] }, ...(scope ? { brokerId: scope } : {}) },
      },
      include: { booking: { select: { bookingNumber: true, status: true, customer: { select: { id: true, fullName: true } } } } },
    });
    const byBooking = new Map<string, typeof rows>();
    for (const r of rows) byBooking.set(r.bookingId, [...(byBooking.get(r.bookingId) ?? []), r]);
    const ledgers = await ledgersFor(tx, companyId, [...byBooking.keys()]);
    const today = new Date().toISOString().slice(0, 10);
    const in30 = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    let all: InstallmentDto[] = [];
    for (const [bookingId, list] of byBooking) {
      const meta = list[0]!.booking;
      all.push(
        ...allocate(list, ledgers.get(bookingId)!.netCollected).map((i) => ({ ...i, bookingNumber: meta.bookingNumber, bookingStatus: meta.status, customerId: meta.customer.id, customerName: meta.customer.fullName })),
      );
    }
    if (q.due === 'overdue') all = all.filter((i) => i.status === 'OVERDUE');
    if (q.due === 'upcoming') all = all.filter((i) => i.status !== 'PAID' && i.status !== 'OVERDUE' && i.dueDate <= in30 && i.dueDate >= today);
    all.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return { data: all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), page: q.page, pageSize: q.pageSize, total: all.length };
  });
}
