/**
 * EMI (installment) collection overview for the dashboard.
 * Same money rules as everywhere: verified payments are applied to EMIs oldest-first.
 */
import type { EmiDashboardDto, EmiItem } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db } from '../../shared/db.js';
import { allocate, ledgersFor } from '../finance/ledger.js';

const DAY = 86_400_000;
const ZERO = new Prisma.Decimal(0);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export async function emiDashboard(companyId: string, now = new Date()): Promise<EmiDashboardDto> {
  return db.tenant(companyId, async (tx) => {
    const rows = await tx.installment.findMany({
      where: { companyId, cancelledAt: null, booking: { status: { in: ['PENDING', 'CONFIRMED'] } } },
      include: {
        booking: {
          select: {
            id: true,
            bookingNumber: true,
            status: true,
            property: { select: { propertyCode: true, project: { select: { projectName: true } } } },
            customer: { select: { id: true, fullName: true, mobile: true, email: true } },
          },
        },
      },
    });
    const bookingIds = [...new Set(rows.map((r) => r.bookingId))];
    const [ledgers, reminders] = await Promise.all([
      ledgersFor(tx, companyId, bookingIds),
      tx.installmentReminder.groupBy({
        by: ['installmentId'],
        where: { companyId, installmentId: { in: rows.map((r) => r.id) }, status: { in: ['SENT', 'LOGGED'] } },
        _max: { createdAt: true },
      }),
    ]);
    const lastReminder = new Map(reminders.map((r) => [r.installmentId, r._max.createdAt]));

    const today = isoDay(now);
    const week = isoDay(new Date(now.getTime() + 6 * DAY));
    const in30 = isoDay(new Date(now.getTime() + 30 * DAY));
    const month = today.slice(0, 7);

    const all: EmiItem[] = [];
    for (const bookingId of bookingIds) {
      const list = rows.filter((r) => r.bookingId === bookingId);
      const b = list[0]!.booking;
      for (const i of allocate(list, ledgers.get(bookingId)!.netCollected, now)) {
        const daysOverdue = i.status === 'PAID' ? 0 : Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${i.dueDate}T00:00:00Z`)) / DAY));
        all.push({
          id: i.id,
          installmentNumber: i.installmentNumber,
          description: i.description,
          dueDate: i.dueDate,
          dueAmount: i.dueAmount,
          amountPaid: i.amountPaid,
          outstanding: i.outstanding,
          status: i.status,
          daysOverdue,
          booking: { id: b.id, bookingNumber: b.bookingNumber, status: b.status, projectName: b.property.project.projectName, propertyCode: b.property.propertyCode },
          customer: b.customer,
          lastReminderAt: lastReminder.get(i.id)?.toISOString() ?? null,
        });
      }
    }

    const unpaid = all.filter((i) => i.status !== 'PAID');
    const bucket = (xs: EmiItem[]) => ({ count: xs.length, amount: xs.reduce((s, i) => s.add(i.outstanding), ZERO).toFixed(2) });
    const overdueItems = unpaid.filter((i) => i.dueDate < today);
    const monthItems = all.filter((i) => i.dueDate.startsWith(month));
    const sum = (xs: EmiItem[], k: 'dueAmount' | 'amountPaid' | 'outstanding') => xs.reduce((s, i) => s.add(i[k]), ZERO).toFixed(2);

    const next14Days = Array.from({ length: 14 }, (_, d) => {
      const date = isoDay(new Date(now.getTime() + d * DAY));
      const xs = unpaid.filter((i) => i.dueDate === date);
      return { date, ...bucket(xs) };
    });

    const items = [
      ...overdueItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      ...unpaid.filter((i) => i.dueDate >= today && i.dueDate <= in30).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    ].slice(0, 200);

    return {
      asOf: now.toISOString(),
      dueToday: bucket(unpaid.filter((i) => i.dueDate === today)),
      dueThisWeek: bucket(unpaid.filter((i) => i.dueDate >= today && i.dueDate <= week)),
      overdue: { ...bucket(overdueItems), customers: new Set(overdueItems.map((i) => i.customer.id)).size },
      thisMonth: {
        due: sum(monthItems, 'dueAmount'),
        paid: sum(monthItems, 'amountPaid'),
        outstanding: sum(monthItems, 'outstanding'),
        count: monthItems.length,
        paidCount: monthItems.filter((i) => i.status === 'PAID').length,
      },
      next14Days,
      items,
    };
  });
}
