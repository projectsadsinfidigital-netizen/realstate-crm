/**
 * Installment reminders to customers – automatic (daily job) and manual ("Send reminder").
 *
 * Schedule (per company settings, see shared-types/reminders.ts):
 *   DUE_SOON   once, when the due date is within `daysBefore` days
 *   DUE_TODAY  once, on the due date
 *   OVERDUE    first run after the due date, then every `overdueEveryDays` days; stops after
 *              `maxOverdueReminders` reminders have been sent (0 = no limit)
 * Only unpaid amounts count (money is allocated to installments oldest-first, verified payments only).
 *
 * Channels: EMAIL to the customer's email (EMAIL_PROVIDER decides whether it is really delivered)
 * and IN_APP for customers with a portal login. Every attempt is logged in installment_reminders.
 *
 * Idempotency: the row is inserted as PENDING first; the unique (installment, channel, dedupe_key)
 * claims that reminder, so a second job run (or a second server) skips it. Then the email is sent
 * outside any transaction and the row gets its result.
 */
import type { Request } from 'express';
import {
  DEFAULT_REMINDER_SETTINGS,
  reminderSettingsSchema,
  type InstallmentDto,
  type ReminderChannel,
  type ReminderDto,
  type ReminderKind,
  type ReminderSettings,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { escapeHtml, sendEmail } from '../../shared/email.js';
import { notifyRoles, notifyUsers } from '../../shared/notify.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { allocate, ledgersFor } from './ledger.js';

const DAY = 86_400_000;
const SETTINGS_KEY = 'reminders';

// ------------------------------------------------------------------ settings

export async function getReminderSettings(tx: Tx, companyId: string): Promise<ReminderSettings> {
  const row = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key: SETTINGS_KEY } } });
  const parsed = reminderSettingsSchema.partial().safeParse(row?.value ?? {});
  return { ...DEFAULT_REMINDER_SETTINGS, ...(parsed.success ? parsed.data : {}) };
}

export async function saveReminderSettings(req: Request, companyId: string, input: ReminderSettings) {
  return db.tenant(companyId, async (tx) => {
    const before = await getReminderSettings(tx, companyId);
    await tx.companySetting.upsert({
      where: { companyId_key: { companyId, key: SETTINGS_KEY } },
      create: { companyId, key: SETTINGS_KEY, value: input, updatedById: req.actor?.userId },
      update: { value: input, updatedById: req.actor?.userId },
    });
    await writeAudit(tx, req, { companyId, action: 'REMINDER_SETTINGS_UPDATED', entityType: 'Company', entityId: companyId, metadata: { from: before, to: input } });
    return input;
  });
}

// ------------------------------------------------------------------ what is due

interface Target {
  installment: InstallmentDto;
  booking: { id: string; bookingNumber: string };
  customer: { id: string; fullName: string; email: string | null; userId: string | null };
}

const targetInclude = {
  booking: {
    select: {
      id: true,
      bookingNumber: true,
      status: true,
      customer: { select: { id: true, fullName: true, email: true, userId: true } },
    },
  },
} satisfies Prisma.InstallmentInclude;

/** Unpaid installments (with their unpaid part) of confirmed bookings. */
async function unpaidTargets(tx: Tx, companyId: string, where: Prisma.InstallmentWhereInput, now: Date): Promise<Target[]> {
  const rows = await tx.installment.findMany({
    where: { companyId, cancelledAt: null, booking: { status: 'CONFIRMED' }, ...where },
    include: targetInclude,
  });
  if (!rows.length) return [];
  // Allocation needs every installment of the booking, not only the filtered ones.
  const bookingIds = [...new Set(rows.map((r) => r.bookingId))];
  const all = await tx.installment.findMany({ where: { companyId, bookingId: { in: bookingIds }, cancelledAt: null } });
  const ledgers = await ledgersFor(tx, companyId, bookingIds);
  const wanted = new Set(rows.map((r) => r.id));
  const out: Target[] = [];
  for (const bookingId of bookingIds) {
    const meta = rows.find((r) => r.bookingId === bookingId)!.booking;
    for (const i of allocate(all.filter((x) => x.bookingId === bookingId), ledgers.get(bookingId)!.netCollected, now)) {
      if (!wanted.has(i.id) || i.status === 'PAID') continue;
      out.push({ installment: i, booking: { id: meta.id, bookingNumber: meta.bookingNumber }, customer: meta.customer });
    }
  }
  return out;
}

/** Which automatic reminder (if any) is due today for this installment. */
export function autoReminderFor(dueDate: string, today: string, s: ReminderSettings): { kind: ReminderKind; dedupeKey: string } | null {
  const daysUntil = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  if (daysUntil > 0) return daysUntil <= s.daysBefore ? { kind: 'DUE_SOON', dedupeKey: 'DUE_SOON' } : null;
  if (daysUntil === 0) return { kind: 'DUE_TODAY', dedupeKey: 'DUE_TODAY' };
  // One reminder per `overdueEveryDays` period; the maximum count is checked against reminders
  // actually sent (see the job), so long-overdue installments still get reminded.
  const overdueDays = -daysUntil;
  const cycle = Math.floor((overdueDays - 1) / s.overdueEveryDays) + 1;
  return { kind: 'OVERDUE', dedupeKey: `OVERDUE:${cycle}` };
}

// ------------------------------------------------------------------ message

const inr = (v: string) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function message(kind: ReminderKind, t: Target, company: { name: string; email: string | null; phone: string | null }) {
  const amount = inr(t.installment.outstanding);
  const due = longDate(t.installment.dueDate);
  const what = `installment ${t.installment.installmentNumber} of booking ${t.booking.bookingNumber}`;
  const headline =
    kind === 'OVERDUE'
      ? `Your ${what} (${amount}) was due on ${due} and is still unpaid.`
      : kind === 'DUE_TODAY'
        ? `Your ${what} (${amount}) is due today, ${due}.`
        : `This is a friendly reminder that your ${what} (${amount}) is due on ${due}.`;
  const subject =
    kind === 'OVERDUE' ? `Overdue payment: ${amount} for ${t.booking.bookingNumber}` : `Payment reminder: ${amount} due on ${due} (${t.booking.bookingNumber})`;
  const contact = [company.phone, company.email].filter(Boolean).join(' · ');
  const text = [
    `Dear ${t.customer.fullName},`,
    '',
    headline,
    t.installment.description ? `Details: ${t.installment.description}` : '',
    '',
    'If you have already paid, please ignore this message – it can take a little time for a payment to be verified.',
    contact ? `Questions? Contact us: ${contact}` : '',
    '',
    `Regards,`,
    company.name,
  ]
    .filter((l, i, a) => l !== '' || a[i - 1] !== '')
    .join('\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;max-width:560px">
<p style="margin:0 0 4px;font-size:12px;color:#64748b">${escapeHtml(company.name)}</p>
<h2 style="margin:0 0 16px;font-size:18px">${kind === 'OVERDUE' ? 'Payment overdue' : 'Payment reminder'}</h2>
<p>Dear ${escapeHtml(t.customer.fullName)},</p>
<p>${escapeHtml(headline)}</p>
<table style="border-collapse:collapse;margin:12px 0;width:100%">
<tr><td style="padding:6px 0;color:#64748b">Booking</td><td style="padding:6px 0;text-align:right">${escapeHtml(t.booking.bookingNumber)}</td></tr>
<tr><td style="padding:6px 0;color:#64748b">Installment</td><td style="padding:6px 0;text-align:right">#${t.installment.installmentNumber}${t.installment.description ? ` · ${escapeHtml(t.installment.description)}` : ''}</td></tr>
<tr><td style="padding:6px 0;color:#64748b">Due date</td><td style="padding:6px 0;text-align:right">${escapeHtml(due)}</td></tr>
<tr><td style="padding:6px 0;color:#64748b;border-top:1px solid #e2e8f0">Amount due</td><td style="padding:6px 0;text-align:right;font-weight:bold;border-top:1px solid #e2e8f0">${escapeHtml(amount)}</td></tr>
</table>
<p style="color:#64748b">If you have already paid, please ignore this message – it can take a little time for a payment to be verified.</p>
${contact ? `<p style="color:#64748b">Questions? ${escapeHtml(contact)}</p>` : ''}
<p>Regards,<br>${escapeHtml(company.name)}</p></div>`;
  return { subject, text, html, inApp: { title: kind === 'OVERDUE' ? 'Payment overdue' : 'Payment reminder', message: headline } };
}

// ------------------------------------------------------------------ delivery

type Claimed = { id: string; channel: ReminderChannel };

/**
 * Sends one reminder for one installment on every channel. Returns the ids of the new log rows
 * (including SKIPPED ones); empty when this reminder had already been sent.
 * `dedupeKey` null (manual) never collides; otherwise an existing row for the key means "already sent".
 */
async function deliver(
  companyId: string,
  t: Target,
  kind: ReminderKind,
  trigger: 'AUTO' | 'MANUAL',
  dedupeKey: string | null,
  sentById: string | null,
): Promise<string[]> {
  const { company, claimed, logged } = await db.tenant(companyId, async (tx) => {
    const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, email: true, phone: true } });
    const claimed: Claimed[] = [];
    const logged: string[] = [];
    for (const channel of ['EMAIL', 'IN_APP'] as const) {
      if (dedupeKey && (await tx.installmentReminder.count({ where: { installmentId: t.installment.id, channel, dedupeKey } }))) continue;
      const recipient = channel === 'EMAIL' ? t.customer.email : t.customer.userId ? t.customer.fullName : null;
      const id = crypto.randomUUID();
      // ON CONFLICT DO NOTHING: if another run already claimed this reminder, nothing is inserted
      // (a unique violation would abort the whole transaction instead).
      const { count } = await tx.installmentReminder.createMany({
        data: {
          id,
          companyId,
          installmentId: t.installment.id,
          bookingId: t.booking.id,
          customerId: t.customer.id,
          kind,
          channel,
          recipient,
          status: recipient ? 'PENDING' : 'SKIPPED',
          error: recipient ? null : channel === 'EMAIL' ? 'Customer has no email address' : 'Customer has no portal login',
          amountDue: new Prisma.Decimal(t.installment.outstanding),
          dueDate: new Date(`${t.installment.dueDate}T00:00:00Z`),
          dedupeKey,
          trigger,
          sentById,
        },
        skipDuplicates: true,
      });
      if (count && recipient) claimed.push({ id, channel });
      if (count) logged.push(id);
    }
    return { company, claimed, logged };
  });

  const msg = message(kind, t, company);
  for (const c of claimed) {
    if (c.channel === 'EMAIL') {
      const r = await sendEmail({ to: t.customer.email!, subject: msg.subject, text: msg.text, html: msg.html, replyTo: company.email });
      await db.tenant(companyId, (tx) =>
        tx.installmentReminder.update({ where: { id: c.id }, data: { status: r.status, error: r.status === 'FAILED' ? r.error : null } }),
      );
    } else {
      await db.tenant(companyId, async (tx) => {
        await notifyUsers(tx, companyId, [t.customer.userId], {
          type: kind === 'OVERDUE' ? 'INSTALLMENT_OVERDUE' : 'INSTALLMENT_DUE',
          title: msg.inApp.title,
          message: msg.inApp.message,
          link: '/portal',
          dedupeKey: dedupeKey ? `REM:${t.installment.id}:${dedupeKey}` : null,
        });
        await tx.installmentReminder.update({ where: { id: c.id }, data: { status: 'SENT' } });
      });
    }
  }
  return logged;
}

// ------------------------------------------------------------------ automatic job

export async function runInstallmentReminders(now = new Date()) {
  const companies = await db.system((tx) => tx.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } }));
  const today = now.toISOString().slice(0, 10);
  let reminders = 0;

  for (const { id: companyId } of companies) {
    const { settings, targets } = await db.tenant(companyId, async (tx) => {
      const settings = await getReminderSettings(tx, companyId);
      if (!settings.enabled) return { settings, targets: [] as Target[] };
      // Only installments that can need a reminder today: due within the window, or already past due.
      const horizon = new Date(now.getTime() + settings.daysBefore * DAY);
      const targets = await unpaidTargets(tx, companyId, { dueDate: { lte: horizon } }, now);
      return { settings, targets };
    });

    for (const t of targets) {
      const due = autoReminderFor(t.installment.dueDate, today, settings);
      if (!due) continue;
      if (due.kind === 'OVERDUE' && settings.maxOverdueReminders > 0) {
        const sentBefore = await db.tenant(companyId, async (tx) =>
          (
            await tx.installmentReminder.findMany({
              where: { installmentId: t.installment.id, kind: 'OVERDUE', trigger: 'AUTO', dedupeKey: { not: due.dedupeKey } },
              distinct: ['dedupeKey'],
              select: { dedupeKey: true },
            })
          ).length,
        );
        if (sentBefore >= settings.maxOverdueReminders) continue;
      }
      const sent = await deliver(companyId, t, due.kind, 'AUTO', due.dedupeKey, null);
      if (sent.length) reminders++;
      // Staff get one in-app notice per overdue installment.
      if (due.kind === 'OVERDUE') {
        await db.tenant(companyId, (tx) =>
          notifyRoles(tx, companyId, ['COMPANY_ADMIN', 'ACCOUNTANT'], {
            type: 'INSTALLMENT_OVERDUE',
            title: 'Installment overdue',
            message: `${t.customer.fullName} · ${t.booking.bookingNumber} #${t.installment.installmentNumber}: ${inr(t.installment.outstanding)} was due on ${t.installment.dueDate}.`,
            link: `/customers/${t.customer.id}/statement`,
            dedupeKey: `INST_OVERDUE:${t.installment.id}`,
          }),
        );
      }
    }
  }
  return { reminders };
}

// ------------------------------------------------------------------ manual + reading the log

const toDto = (r: Prisma.InstallmentReminderGetPayload<object>, meta: Map<string, { bookingNumber: string; installmentNumber: number; customerName: string }>): ReminderDto => {
  const m = meta.get(r.installmentId);
  return {
    id: r.id,
    kind: r.kind as ReminderKind,
    channel: r.channel as ReminderChannel,
    recipient: r.recipient,
    status: r.status as ReminderDto['status'],
    error: r.error,
    trigger: r.trigger as ReminderDto['trigger'],
    amountDue: r.amountDue.toFixed(2),
    dueDate: r.dueDate.toISOString().slice(0, 10),
    bookingNumber: m?.bookingNumber ?? '',
    installmentNumber: m?.installmentNumber ?? 0,
    customerId: r.customerId,
    customerName: m?.customerName ?? '',
    createdAt: r.createdAt.toISOString(),
  };
};

async function withMeta(tx: Tx, companyId: string, rows: Prisma.InstallmentReminderGetPayload<object>[]) {
  const inst = await tx.installment.findMany({
    where: { companyId, id: { in: [...new Set(rows.map((r) => r.installmentId))] } },
    select: { id: true, installmentNumber: true, booking: { select: { bookingNumber: true, customer: { select: { fullName: true } } } } },
  });
  const meta = new Map(inst.map((i) => [i.id, { bookingNumber: i.booking.bookingNumber, installmentNumber: i.installmentNumber, customerName: i.booking.customer.fullName }]));
  return rows.map((r) => toDto(r, meta));
}

/** Staff "Send reminder" for one installment (any unpaid installment, any time). */
export async function sendManualReminder(req: Request, companyId: string, installmentId: string): Promise<ReminderDto[]> {
  const target = await db.tenant(companyId, async (tx) => {
    const inst = await tx.installment.findFirst({ where: { id: installmentId, companyId }, include: targetInclude });
    if (!inst) throw notFound('Installment');
    if (inst.cancelledAt) throw new AppError(409, 'INSTALLMENT_CANCELLED', 'This installment was cancelled.');
    if (inst.booking.status !== 'CONFIRMED') throw new AppError(409, 'BOOKING_NOT_CONFIRMED', 'Reminders are sent only for confirmed bookings.');
    const [t] = await unpaidTargets(tx, companyId, { id: installmentId }, new Date());
    if (!t) throw new AppError(409, 'NOTHING_DUE', 'This installment is already paid.');
    return t;
  });
  const ids = await deliver(companyId, target, 'MANUAL', 'MANUAL', null, req.actor?.userId ?? null);
  return db.tenant(companyId, async (tx) => {
    await writeAudit(tx, req, {
      companyId,
      action: 'INSTALLMENT_REMINDER_SENT',
      entityType: 'Installment',
      entityId: installmentId,
      metadata: { customerId: target.customer.id, amount: target.installment.outstanding },
    });
    const rows = await tx.installmentReminder.findMany({ where: { companyId, id: { in: ids } }, orderBy: { channel: 'asc' } });
    return withMeta(tx, companyId, rows);
  });
}

export async function listReminders(companyId: string, filter: { customerId?: string; page: number; pageSize: number }) {
  return db.tenant(companyId, async (tx) => {
    const where: Prisma.InstallmentReminderWhereInput = { companyId, ...(filter.customerId ? { customerId: filter.customerId } : {}) };
    const [rows, total] = await Promise.all([
      tx.installmentReminder.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (filter.page - 1) * filter.pageSize, take: filter.pageSize }),
      tx.installmentReminder.count({ where }),
    ]);
    return { data: await withMeta(tx, companyId, rows), page: filter.page, pageSize: filter.pageSize, total };
  });
}
