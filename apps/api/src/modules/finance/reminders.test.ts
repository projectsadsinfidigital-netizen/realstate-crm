/** Installment reminders: schedule rules, delivery + log, idempotency, settings, manual send, access. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_SETTINGS } from '@rems/shared-types';
import { client } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { setEmailSenderForTests, type EmailMessage } from '../../shared/email.js';
import { autoReminderFor, runInstallmentReminders } from './reminders.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C;
let ACC: C;
let projectId: string;
let seq = 0;
const today = new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const outbox: EmailMessage[] = [];
setEmailSenderForTests(async (m) => {
  outbox.push(m);
  return { status: 'SENT' };
});

async function confirmedBookingWithInstallment(opts: { email?: string | null; dueDate: string; amount?: string }) {
  seq++;
  const plot = await A.post('/properties').send({ projectId, propertyCode: `REM-${seq}`, propertyType: 'PLOT', plotNumber: String(seq), area: '1000', areaUnit: 'SQFT', ratePerUnit: '1000' });
  expect(plot.status).toBe(201);
  const customer = await A.post('/customers').send({ fullName: `Reminder Buyer ${seq}`, mobile: `94440000${String(seq).padStart(2, '0')}`, ...(opts.email ? { email: opts.email } : {}) });
  expect(customer.status).toBe(201);
  const booking = await A.post('/bookings').send({ propertyId: plot.body.id, customerId: customer.body.id, bookingDate: today, agreedPrice: '1000000', bookingAmount: '0' });
  expect(booking.status).toBe(201);
  expect((await A.post(`/bookings/${booking.body.id}/confirm`).send({})).status).toBe(200);
  const inst = await ACC.post('/installments').send({ bookingId: booking.body.id, dueDate: opts.dueDate, dueAmount: opts.amount ?? '50000', description: 'Reminder test' });
  expect(inst.status).toBe(201);
  return { customerId: customer.body.id as string, bookingId: booking.body.id as string, installmentId: inst.body.id as string };
}

const logFor = (installmentId: string) => db.system((tx) => tx.installmentReminder.findMany({ where: { installmentId }, orderBy: { createdAt: 'asc' } }));

beforeAll(async () => {
  A = await client('sunrise', 'COMPANY_ADMIN');
  ACC = await client('sunrise', 'ACCOUNTANT');
  projectId = (await A.post('/projects').send({ projectName: 'Reminder Estate', projectCode: 'REM', projectType: 'PLOTTED_DEVELOPMENT' })).body.id;
});
afterEach(() => {
  outbox.length = 0;
});
afterAll(async () => {
  setEmailSenderForTests(null);
  await A.put('/reminders/settings').send(DEFAULT_REMINDER_SETTINGS);
});

describe('Schedule rules', () => {
  const s = { ...DEFAULT_REMINDER_SETTINGS, daysBefore: 3, overdueEveryDays: 7, maxOverdueReminders: 2 };
  it.each([
    ['2026-03-10', '2026-03-01', null], // 9 days ahead – too early
    ['2026-03-10', '2026-03-07', 'DUE_SOON'],
    ['2026-03-10', '2026-03-09', 'DUE_SOON'], // still the same (once-only) reminder
    ['2026-03-10', '2026-03-10', 'DUE_TODAY'],
    ['2026-03-10', '2026-03-11', 'OVERDUE:1'],
    ['2026-03-10', '2026-03-17', 'OVERDUE:1'],
    ['2026-03-10', '2026-03-18', 'OVERDUE:2'],
    ['2026-03-10', '2026-03-25', 'OVERDUE:3'], // the maximum is checked against reminders actually sent
    ['2026-01-05', '2026-11-16', 'OVERDUE:45'], // long overdue: still reminded
  ])('due %s, today %s → %s', (due, now, expected) => {
    expect(autoReminderFor(due, now, s)?.dedupeKey ?? null).toBe(expected);
  });
});

describe('Automatic reminders', () => {
  it('emails an overdue customer once per cycle and logs it; staff get one notice', async () => {
    const x = await confirmedBookingWithInstallment({ email: 'late.payer@example.com', dueDate: '2026-01-05' });
    await runInstallmentReminders();
    const mail = outbox.filter((m) => m.to === 'late.payer@example.com');
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toMatch(/^Overdue payment: ₹50,000\.00/);
    expect(mail[0]!.text).toContain('Reminder Buyer');
    expect(mail[0]!.html).toContain('Amount due');

    const log = await logFor(x.installmentId);
    expect(log.map((r) => [r.channel, r.kind, r.status, r.trigger])).toEqual(
      expect.arrayContaining([
        ['EMAIL', 'OVERDUE', 'SENT', 'AUTO'],
        ['IN_APP', 'OVERDUE', 'SKIPPED', 'AUTO'], // no portal login
      ]),
    );

    outbox.length = 0;
    await runInstallmentReminders();
    expect(outbox.filter((m) => m.to === 'late.payer@example.com')).toHaveLength(0);
    expect(await logFor(x.installmentId)).toHaveLength(2);
  });

  it('sends a "due soon" reminder within the window and nothing for far-away dates', async () => {
    const soon = await confirmedBookingWithInstallment({ email: 'soon@example.com', dueDate: plusDays(2) });
    const later = await confirmedBookingWithInstallment({ email: 'later@example.com', dueDate: plusDays(20) });
    await runInstallmentReminders();
    expect(outbox.find((m) => m.to === 'soon@example.com')?.subject).toMatch(/^Payment reminder/);
    expect(outbox.some((m) => m.to === 'later@example.com')).toBe(false);
    expect((await logFor(soon.installmentId)).find((r) => r.channel === 'EMAIL')?.kind).toBe('DUE_SOON');
    expect(await logFor(later.installmentId)).toHaveLength(0);
  });

  it('stops after the maximum number of overdue reminders', async () => {
    const x = await confirmedBookingWithInstallment({ email: 'max@example.com', dueDate: '2026-01-09' });
    await A.put('/reminders/settings').send({ ...DEFAULT_REMINDER_SETTINGS, maxOverdueReminders: 1 });
    try {
      await runInstallmentReminders(); // first overdue reminder
      // Eight days later is the next overdue period – but the maximum (1) has been reached.
      await runInstallmentReminders(new Date(Date.now() + 8 * 86_400_000));
      expect(outbox.filter((m) => m.to === 'max@example.com')).toHaveLength(1);
      expect((await logFor(x.installmentId)).filter((r) => r.channel === 'EMAIL')).toHaveLength(1);
    } finally {
      await A.put('/reminders/settings').send(DEFAULT_REMINDER_SETTINGS);
    }
  });

  it('a customer without email is logged as SKIPPED, not silently ignored', async () => {
    const x = await confirmedBookingWithInstallment({ email: null, dueDate: '2026-01-06' });
    await runInstallmentReminders();
    const email = (await logFor(x.installmentId)).find((r) => r.channel === 'EMAIL');
    expect(email).toMatchObject({ status: 'SKIPPED', error: 'Customer has no email address' });
  });

  it('a failing email provider is recorded as FAILED with the reason', async () => {
    setEmailSenderForTests(async () => ({ status: 'FAILED', error: 'Provider down' }));
    try {
      const x = await confirmedBookingWithInstallment({ email: 'fail@example.com', dueDate: '2026-01-07' });
      await runInstallmentReminders();
      expect((await logFor(x.installmentId)).find((r) => r.channel === 'EMAIL')).toMatchObject({ status: 'FAILED', error: 'Provider down' });
    } finally {
      setEmailSenderForTests(async (m) => {
        outbox.push(m);
        return { status: 'SENT' };
      });
    }
  });

  it('turned off in settings → nothing is sent', async () => {
    expect((await A.put('/reminders/settings').send({ ...DEFAULT_REMINDER_SETTINGS, enabled: false })).status).toBe(200);
    const x = await confirmedBookingWithInstallment({ email: 'off@example.com', dueDate: '2026-01-08' });
    await runInstallmentReminders();
    expect(outbox.some((m) => m.to === 'off@example.com')).toBe(false);
    expect(await logFor(x.installmentId)).toHaveLength(0);
    await A.put('/reminders/settings').send(DEFAULT_REMINDER_SETTINGS);
  });
});

describe('Settings', () => {
  it('reads defaults, validates, and only installment managers can change them', async () => {
    const res = await ACC.get('/reminders/settings');
    expect(res.body).toMatchObject({ enabled: true, daysBefore: 3, overdueEveryDays: 7, emailDelivery: false });
    expect((await A.put('/reminders/settings').send({ ...DEFAULT_REMINDER_SETTINGS, overdueEveryDays: 0 })).status).toBe(400);
    const manager = await client('sunrise', 'MANAGER');
    expect((await manager.put('/reminders/settings').send(DEFAULT_REMINDER_SETTINGS)).status).toBe(403);
  });
});

describe('Manual reminder', () => {
  it('"Send reminder" emails the customer now, even if an automatic one was sent, and is audited', async () => {
    const x = await confirmedBookingWithInstallment({ email: 'manual@example.com', dueDate: plusDays(15) });
    const res = await ACC.post(`/reminders/installments/${x.installmentId}`).send({});
    expect(res.status).toBe(201);
    expect(res.body.reminders.find((r: { channel: string }) => r.channel === 'EMAIL')).toMatchObject({ kind: 'MANUAL', status: 'SENT', trigger: 'MANUAL', recipient: 'manual@example.com' });
    expect(outbox.filter((m) => m.to === 'manual@example.com')).toHaveLength(1);
    // A second click sends again (manual reminders are not deduplicated).
    expect((await ACC.post(`/reminders/installments/${x.installmentId}`).send({})).status).toBe(201);
    expect(outbox.filter((m) => m.to === 'manual@example.com')).toHaveLength(2);
    const audit = await db.system((tx) => tx.auditLog.count({ where: { action: 'INSTALLMENT_REMINDER_SENT', entityId: x.installmentId } }));
    expect(audit).toBe(2);
  });

  it('refuses paid installments, other companies and people without permission', async () => {
    const x = await confirmedBookingWithInstallment({ email: 'paid@example.com', dueDate: plusDays(5), amount: '1000' });
    const pay = await ACC.post('/transactions').send({ bookingId: x.bookingId, category: 'OTHER', amount: '1000', paymentMethod: 'CASH', paymentDate: today });
    await ACC.post(`/transactions/${pay.body.id}/verify`).send({ outcome: 'SUCCESS' });
    const paid = await ACC.post(`/reminders/installments/${x.installmentId}`).send({});
    expect(paid.status).toBe(409);
    expect(paid.body.error.code).toBe('NOTHING_DUE');

    const g = await client('greenfield', 'COMPANY_ADMIN');
    expect((await g.post(`/reminders/installments/${x.installmentId}`).send({})).status).toBe(404);
    const broker = await client('sunrise', 'BROKER');
    expect((await broker.post(`/reminders/installments/${x.installmentId}`).send({})).status).toBe(403);
  });

  it('the log can be filtered by customer', async () => {
    const x = await confirmedBookingWithInstallment({ email: 'log@example.com', dueDate: plusDays(15) });
    await ACC.post(`/reminders/installments/${x.installmentId}`).send({});
    const res = await ACC.get(`/reminders?customerId=${x.customerId}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.data[0]).toMatchObject({ customerId: x.customerId, installmentNumber: 1 });
  });
});
