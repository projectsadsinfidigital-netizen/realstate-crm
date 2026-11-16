/** EMI dashboard: buckets (today / week / overdue), month collection, 14-day strip, worklist order, access. */
import { beforeAll, describe, expect, it } from 'vitest';
import { client } from '../../test/helpers.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C;
let ACC: C;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const ids: Record<string, string> = {};

beforeAll(async () => {
  // Greenfield has no other installments, so the totals are exact.
  A = await client('greenfield', 'COMPANY_ADMIN');
  ACC = await client('greenfield', 'ACCOUNTANT');
  const projectId = (await A.post('/projects').send({ projectName: 'EMI Estate', projectCode: 'EMI', projectType: 'PLOTTED_DEVELOPMENT' })).body.id;
  const plot = await A.post('/properties').send({ projectId, propertyCode: 'EMI-1', propertyType: 'PLOT', plotNumber: '1', area: '1000', areaUnit: 'SQFT', ratePerUnit: '1000' });
  const customer = await A.post('/customers').send({ fullName: 'EMI Buyer', mobile: '9333000001', email: 'emi.buyer@example.com' });
  const booking = await A.post('/bookings').send({ propertyId: plot.body.id, customerId: customer.body.id, bookingDate: day(0), agreedPrice: '1000000', bookingAmount: '0' });
  expect((await A.post(`/bookings/${booking.body.id}/confirm`).send({})).status).toBe(200);
  for (const [key, due, amount] of [
    ['overdue', day(-10), '10000'],
    ['today', day(0), '20000'],
    ['week', day(4), '30000'],
    ['later', day(20), '40000'],
  ] as const) {
    const r = await ACC.post('/installments').send({ bookingId: booking.body.id, dueDate: due, dueAmount: amount });
    expect(r.status).toBe(201);
    ids[key] = r.body.id;
  }
  // 15,000 verified: pays the overdue EMI (10,000) and 5,000 of today's.
  const pay = await ACC.post('/transactions').send({ bookingId: booking.body.id, category: 'INSTALLMENT', amount: '15000', paymentMethod: 'CASH', paymentDate: day(0) });
  expect((await ACC.post(`/transactions/${pay.body.id}/verify`).send({ outcome: 'SUCCESS' })).status).toBe(200);
});

describe('GET /reports/emis', () => {
  it('buckets unpaid EMIs by due date, using verified payments oldest-first', async () => {
    const res = await ACC.get('/reports/emis');
    expect(res.status).toBe(200);
    const d = res.body;
    expect(d.overdue).toEqual({ count: 0, amount: '0.00', customers: 0 });
    expect(d.dueToday).toEqual({ count: 1, amount: '15000.00' });
    expect(d.dueThisWeek).toEqual({ count: 2, amount: '45000.00' });
    expect(d.next14Days).toHaveLength(14);
    expect(d.next14Days[0]).toEqual({ date: day(0), count: 1, amount: '15000.00' });
    expect(d.next14Days[4]).toEqual({ date: day(4), count: 1, amount: '30000.00' });
  });

  it('lists the worklist in due-date order with customer contact details', async () => {
    const d = (await ACC.get('/reports/emis')).body;
    expect(d.items.map((i: { id: string }) => i.id)).toEqual([ids.today, ids.week, ids.later]);
    expect(d.items[0]).toMatchObject({ outstanding: '15000.00', amountPaid: '5000.00', status: 'PARTIALLY_PAID', customer: { fullName: 'EMI Buyer', mobile: '9333000001' } });
  });

  it('this month: due vs paid of EMIs falling due this calendar month', async () => {
    const d = (await ACC.get('/reports/emis')).body;
    expect(Number(d.thisMonth.due)).toBeGreaterThanOrEqual(20000);
    expect(Number(d.thisMonth.paid) + Number(d.thisMonth.outstanding)).toBeCloseTo(Number(d.thisMonth.due), 2);
  });

  it('shows the last reminder date after a reminder is sent', async () => {
    expect((await ACC.post(`/reminders/installments/${ids.week}`).send({})).status).toBe(201);
    const d = (await ACC.get('/reports/emis')).body;
    expect(d.items.find((i: { id: string }) => i.id === ids.week).lastReminderAt).toEqual(expect.any(String));
  });

  it('brokers and customers cannot see it', async () => {
    for (const role of ['BROKER', 'CUSTOMER']) {
      expect((await (await client('greenfield', role)).get('/reports/emis')).status).toBe(403);
    }
  });
});
