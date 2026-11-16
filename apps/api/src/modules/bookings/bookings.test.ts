/** Phase 4: bookings, allotment, payments, installments, cancellation, refunds, receipts, portal. */
import { beforeAll, describe, expect, it } from 'vitest';
import { client, seeded } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { runInstallmentReminders } from '../finance/reminders.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C; // sunrise admin
let ACC: C; // sunrise accountant
let projectId: string;
let layoutId: string;
let seq = 0;
const today = new Date().toISOString().slice(0, 10);

async function newPlot(price = '1000000') {
  seq++;
  const r = await A.post('/properties').send({
    projectId,
    layoutId,
    propertyCode: `BK-${seq}`,
    propertyType: 'PLOT',
    plotNumber: String(seq),
    area: '1000',
    areaUnit: 'SQFT',
    ratePerUnit: String(Number(price) / 1000),
  });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

async function newCustomer() {
  seq++;
  const r = await A.post('/customers').send({ fullName: `Buyer ${seq}`, mobile: `97${String(seq).padStart(8, '0')}` });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

async function book(propertyId: string, customerId: string, extra: Record<string, unknown> = {}) {
  return A.post('/bookings').send({ propertyId, customerId, bookingDate: today, agreedPrice: '1000000', bookingAmount: '100000', ...extra });
}

async function pay(bookingId: string, amount: string, ref?: string, method = 'UPI') {
  const r = await ACC.post('/transactions').send({
    bookingId,
    category: 'OTHER',
    amount,
    paymentMethod: method,
    transactionReference: method === 'CASH' ? undefined : (ref ?? `REF-${++seq}`),
    paymentDate: today,
  });
  return r;
}

async function payAndVerify(bookingId: string, amount: string) {
  const r = await pay(bookingId, amount);
  expect(r.status).toBe(201);
  const v = await ACC.post(`/transactions/${r.body.id}/verify`).send({ outcome: 'SUCCESS' });
  expect(v.status).toBe(200);
  return v.body;
}

beforeAll(async () => {
  A = await client('sunrise', 'COMPANY_ADMIN');
  ACC = await client('sunrise', 'ACCOUNTANT');
  projectId = (await A.post('/projects').send({ projectName: 'Booking Test Estate', projectCode: 'BTE', projectType: 'PLOTTED_DEVELOPMENT' })).body.id;
  layoutId = (await A.post('/layouts').send({ projectId, layoutName: 'Sector 1', layoutCode: 'S1', gridColumns: 4 })).body.id;
});

describe('Booking creation & double-booking protection', () => {
  it('reserves the property; a second booking is refused', async () => {
    const p = await newPlot();
    const c = await newCustomer();
    const r = await book(p, c);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'PENDING', paymentStatus: 'UNPAID', agreedPrice: '1000000.00' });
    expect(r.body.bookingNumber).toMatch(/^BKG-\d{5}$/);
    expect((await A.get(`/properties/${p}`)).body.status).toBe('RESERVED');
    const second = await book(p, await newCustomer());
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PROPERTY_NOT_AVAILABLE');
  });

  it('two simultaneous bookings for the same property: exactly one succeeds', async () => {
    const p = await newPlot();
    const [c1, c2] = [await newCustomer(), await newCustomer()];
    const results = await Promise.all([book(p, c1), book(p, c2)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const live = await db.system((tx) => tx.booking.count({ where: { propertyId: p, status: { not: 'CANCELLED' } } }));
    expect(live).toBe(1);
  });

  it('the database refuses a second live booking even if the application check is bypassed', async () => {
    const p = await newPlot();
    const c = await newCustomer();
    const first = await book(p, c);
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    await expect(
      db.tenant(company.id, (tx) =>
        tx.booking.create({
          data: { companyId: company.id, bookingNumber: 'HACK-1', projectId, propertyId: p, customerId: c, bookingDate: new Date(), agreedPrice: 1, bookingAmount: 0 },
        }),
      ),
    ).rejects.toThrow();
    expect(first.status).toBe(201);
  });

  it('validates amounts and roles', async () => {
    const p = await newPlot();
    expect((await book(p, await newCustomer(), { bookingAmount: '2000000' })).status).toBe(400);
    expect((await ACC.post('/bookings').send({ propertyId: p, customerId: await newCustomer(), bookingDate: today, agreedPrice: '1', bookingAmount: '0' })).status).toBe(403);
  });
});

describe('Payments, confirmation, installments, completion', () => {
  let bookingId: string;
  let propertyId: string;
  let customerId: string;

  beforeAll(async () => {
    propertyId = await newPlot();
    customerId = await newCustomer();
    bookingId = (await book(propertyId, customerId)).body.id;
  });

  it('a recorded payment is PENDING and not counted as received', async () => {
    const r = await pay(bookingId, '100000', 'UTR-BOOK-1');
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('PENDING');
    const b = (await A.get(`/bookings/${bookingId}`)).body;
    expect(b.summary).toMatchObject({ collected: '0.00', pendingVerification: '100000.00', outstanding: '1000000.00' });
  });

  it('duplicate references and overpayments are rejected', async () => {
    expect((await pay(bookingId, '1000', 'utr-book-1')).body.error.code).toBe('DUPLICATE_REFERENCE');
    const over = await pay(bookingId, '900001');
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('OVERPAYMENT');
    expect((await ACC.post('/transactions').send({ bookingId, category: 'OTHER', amount: '10', paymentMethod: 'UPI', paymentDate: today })).status).toBe(400);
  });

  it('cannot confirm before the booking amount is verified; verification issues a receipt', async () => {
    expect((await A.post(`/bookings/${bookingId}/confirm`).send({})).body.error.code).toBe('BOOKING_AMOUNT_NOT_RECEIVED');
    const tx = (await A.get(`/bookings/${bookingId}`)).body.transactions[0];
    const v = await ACC.post(`/transactions/${tx.id}/verify`).send({ outcome: 'SUCCESS' });
    expect(v.body).toMatchObject({ status: 'SUCCESS' });
    expect(v.body.receiptNumber).toMatch(/^RCT-\d{6}$/);
    const receipt = await ACC.get(`/transactions/${tx.id}/receipt`);
    expect(receipt.body).toMatchObject({ booking: { outstandingAfter: '900000.00' }, transaction: { amount: '100000.00' } });
  });

  it('confirm → CONFIRMED, property BOOKED, allotment issued', async () => {
    const r = await A.post(`/bookings/${bookingId}/confirm`).send({});
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('CONFIRMED');
    expect(r.body.allotment.allotmentNumber).toMatch(/^ALT-\d{5}$/);
    expect((await A.get(`/properties/${propertyId}`)).body.status).toBe('BOOKED');
  });

  it('schedule: booking amount + 3 equal installments; money allocated oldest first', async () => {
    const g = await ACC.post('/installments/generate').send({ bookingId, count: 3, firstDueDate: '2027-01-10', intervalMonths: 1 });
    expect(g.status).toBe(201);
    const inst = (await A.get(`/bookings/${bookingId}`)).body.installments;
    expect(inst.map((i: { dueAmount: string }) => i.dueAmount)).toEqual(['100000.00', '300000.00', '300000.00', '300000.00']);
    expect(inst[0]).toMatchObject({ status: 'PAID', amountPaid: '100000.00' });
    expect(inst[1]).toMatchObject({ status: 'PENDING', amountPaid: '0.00' });
    expect((await ACC.post('/installments/generate').send({ bookingId, count: 1, firstDueDate: '2027-06-01', intervalMonths: 1 })).status).toBe(400);
  });

  it('failed payments never count; a bounced payment is reversed', async () => {
    const failed = await pay(bookingId, '50000');
    await ACC.post(`/transactions/${failed.body.id}/verify`).send({ outcome: 'FAILED', reason: 'UPI timeout' });
    const bounced = await payAndVerify(bookingId, '150000');
    let s = (await A.get(`/bookings/${bookingId}`)).body.summary;
    expect(s).toMatchObject({ netCollected: '250000.00', outstanding: '750000.00' });
    const inst = (await A.get(`/bookings/${bookingId}`)).body.installments;
    expect(inst[1]).toMatchObject({ status: 'PARTIALLY_PAID', amountPaid: '150000.00' });

    const rev = await ACC.post(`/transactions/${bounced.id}/reverse`).send({ reason: 'Cheque bounced' });
    expect(rev.body.status).toBe('REVERSED');
    s = (await A.get(`/bookings/${bookingId}`)).body.summary;
    expect(s).toMatchObject({ netCollected: '100000.00', outstanding: '900000.00' });
  });

  it('adjustments change the payable amount only after approval', async () => {
    const add = await A.post(`/bookings/${bookingId}/adjustments`).send({ amount: '50000', reason: 'Corner plot premium' });
    expect(add.body.summary.payable).toBe('1000000.00');
    const adj = add.body.adjustments[0];
    expect((await ACC.post(`/adjustments/${adj.id}/decision`).send({ approve: true })).status).toBe(403);
    const ok = await A.post(`/adjustments/${adj.id}/decision`).send({ approve: true });
    expect(ok.body.summary).toMatchObject({ approvedAdjustments: '50000.00', payable: '1050000.00', outstanding: '950000.00' });
  });

  it('cannot complete with an outstanding balance; completing creates 100% ownership', async () => {
    expect((await A.post(`/bookings/${bookingId}/complete`).send({})).body.error.code).toBe('OUTSTANDING_BALANCE');
    await payAndVerify(bookingId, '950000');
    const done = await A.post(`/bookings/${bookingId}/complete`).send({});
    expect(done.body).toMatchObject({ status: 'COMPLETED', paymentStatus: 'PAID' });
    expect((await A.get(`/properties/${propertyId}`)).body.status).toBe('SOLD');
    const owners = (await A.get(`/ownership?propertyId=${propertyId}`)).body.data;
    expect(owners).toHaveLength(1);
    expect(owners[0]).toMatchObject({ customerId, percentage: '100.00' });
    expect((await pay(bookingId, '1')).body.error.code).toBe('OVERPAYMENT');
  });

  it('financial records are immutable for the application role', async () => {
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    await expect(db.tenant(company.id, (tx) => tx.transaction.deleteMany({ where: { bookingId } }))).rejects.toThrow(/permission denied/i);
    await expect(db.tenant(company.id, (tx) => tx.transaction.updateMany({ where: { bookingId }, data: { amount: 1 } }))).rejects.toThrow(/permission denied/i);
    await expect(db.tenant(company.id, (tx) => tx.booking.deleteMany({ where: { id: bookingId } }))).rejects.toThrow(/permission denied/i);
  });
});

describe('Cancellation & refunds', () => {
  let bookingId: string;
  let propertyId: string;

  beforeAll(async () => {
    propertyId = await newPlot();
    bookingId = (await book(propertyId, await newCustomer())).body.id;
    await payAndVerify(bookingId, '100000');
    await A.post(`/bookings/${bookingId}/confirm`).send({});
  });

  it('request → property stays booked until an authorised approval', async () => {
    expect((await A.post(`/bookings/${bookingId}/cancel`).send({ reason: 'Customer withdrew', refundAmount: '150000' })).status).toBe(400);
    const req = await A.post(`/bookings/${bookingId}/cancel`).send({ reason: 'Customer withdrew', refundAmount: '80000' });
    expect(req.body.cancellation).toMatchObject({ status: 'PENDING', refundAmount: '80000.00' });
    expect(req.body.status).toBe('CONFIRMED');
    expect((await A.get(`/properties/${propertyId}`)).body.status).toBe('BOOKED');
    expect((await A.post(`/bookings/${bookingId}/cancel`).send({ reason: 'Again', refundAmount: '0' })).body.error.code).toBe('CANCELLATION_PENDING');
    const mgr = await client('sunrise', 'MANAGER');
    expect((await mgr.post(`/bookings/${bookingId}/cancellation/decision`).send({ approve: true, remarks: 'ok fine' })).status).toBe(403);
  });

  it('approval cancels, releases the property and records the refund liability', async () => {
    const r = await A.post(`/bookings/${bookingId}/cancellation/decision`).send({ approve: true, remarks: 'As per policy', refundAmount: '75000' });
    expect(r.body).toMatchObject({ status: 'CANCELLED', cancellation: { status: 'APPROVED', refundAmount: '75000.00' } });
    expect(r.body.refunds).toHaveLength(1);
    expect(r.body.refunds[0]).toMatchObject({ amount: '75000.00', status: 'PENDING' });
    expect((await A.get(`/properties/${propertyId}`)).body.status).toBe('AVAILABLE');
    // history kept: booking still readable with its payments
    expect(r.body.transactions).toHaveLength(1);
  });

  it('paying the refund creates a REFUND transaction and reduces money held', async () => {
    const refundId = (await A.get(`/bookings/${bookingId}`)).body.refunds[0].id;
    const paid = await ACC.post(`/refunds/${refundId}/pay`).send({ paymentMethod: 'BANK_TRANSFER', transactionReference: 'NEFT-REF-1', paymentDate: today });
    expect(paid.body.status).toBe('PAID');
    const b = (await A.get(`/bookings/${bookingId}`)).body;
    expect(b.summary).toMatchObject({ collected: '100000.00', refunded: '75000.00', netCollected: '25000.00', outstanding: '0.00' });
    expect(b.transactions.some((t: { type: string }) => t.type === 'REFUND')).toBe(true);
    expect((await ACC.post(`/refunds/${refundId}/pay`).send({ paymentMethod: 'CASH', paymentDate: today })).status).toBe(409);
  });

  it('the released property can be booked again', async () => {
    expect((await book(propertyId, await newCustomer())).status).toBe(201);
  });

  it('refund of a single payment marks it REFUNDED when fully refunded', async () => {
    const p = await newPlot();
    const id = (await book(p, await newCustomer())).body.id;
    const t = await payAndVerify(id, '100000');
    const ref = await ACC.post(`/transactions/${t.id}/refund`).send({ amount: '100000', reason: 'Paid twice by mistake' });
    expect(ref.status).toBe(201);
    expect((await ACC.post(`/transactions/${t.id}/refund`).send({ amount: '1', reason: 'too much' })).status).toBe(400);
    await ACC.post(`/refunds/${ref.body.id}/pay`).send({ paymentMethod: 'CASH', paymentDate: today });
    expect((await ACC.get(`/transactions/${t.id}`)).body.status).toBe('REFUNDED');
    expect((await A.get(`/bookings/${id}`)).body.summary.netCollected).toBe('0.00');
  });
});

describe('Scoping: brokers, customers, other companies', () => {
  it('a broker sees only bookings where they are the broker', async () => {
    const { users } = await seeded();
    const brokerProfile = await db.system((tx) =>
      tx.brokerProfile.findFirstOrThrow({ where: { userId: users.find((u) => u.email === 'sunrise.broker@example.com')!.id } }),
    );
    const mine = (await book(await newPlot(), await newCustomer(), { brokerId: brokerProfile.id })).body.id;
    const other = (await book(await newPlot(), await newCustomer())).body.id;
    const broker = await client('sunrise', 'BROKER');
    const list = (await broker.get('/bookings?pageSize=100')).body.data.map((b: { id: string }) => b.id);
    expect(list).toContain(mine);
    expect(list).not.toContain(other);
    expect((await broker.get(`/bookings/${other}`)).status).toBe(404);
    expect((await broker.post(`/bookings/${mine}/confirm`).send({})).status).toBe(403);
  });

  it('the customer portal shows only the customer’s own bookings and receipts', async () => {
    const { sunrise } = await seeded();
    const own = await db.system((tx) => tx.customer.findFirstOrThrow({ where: { companyId: sunrise.id, customerCode: 'SUN-C0001' } }));
    const b = (await book(await newPlot(), own.id)).body.id;
    const t = await payAndVerify(b, '100000');
    const otherBooking = (await book(await newPlot(), await newCustomer())).body.id;
    const otherTx = await payAndVerify(otherBooking, '100000');

    const customer = await client('sunrise', 'CUSTOMER');
    const portal = await customer.get('/portal');
    expect(portal.status).toBe(200);
    expect(portal.body.bookings.map((x: { id: string }) => x.id)).toEqual([b]);
    expect(portal.body.bookings[0].broker).toBeNull();
    expect((await customer.get(`/portal/receipts/${t.id}`)).status).toBe(200);
    expect((await customer.get(`/portal/receipts/${otherTx.id}`)).status).toBe(404);
    expect((await customer.get('/bookings')).status).toBe(403);
    expect((await customer.post('/transactions').send({})).status).toBe(403);
  });

  it('Company B cannot see or touch Company A bookings and payments', async () => {
    const id = (await book(await newPlot(), await newCustomer())).body.id;
    const t = await payAndVerify(id, '100000');
    const B = await client('greenfield', 'COMPANY_ADMIN');
    expect((await B.get(`/bookings/${id}`)).status).toBe(404);
    expect((await B.get(`/transactions/${t.id}`)).status).toBe(404);
    expect((await B.get(`/transactions/${t.id}/receipt`)).status).toBe(404);
    expect((await B.post(`/bookings/${id}/confirm`).send({})).status).toBe(404);
    expect((await B.post('/transactions').send({ bookingId: id, category: 'OTHER', amount: '1', paymentMethod: 'CASH', paymentDate: today })).status).toBe(404);
    expect((await B.post(`/transactions/${t.id}/reverse`).send({ reason: 'hack attempt' })).status).toBe(404);
  });
});

describe('Plot grid', () => {
  it('auto-places plots in plot-number order; positions are editable and unique', async () => {
    const grid = (await A.get(`/layouts/${layoutId}/grid`)).body;
    expect(grid.layout.gridColumns).toBe(4);
    const sorted = [...grid.plots].sort((a: { row: number; col: number }, b: { row: number; col: number }) => a.row * 4 + a.col - (b.row * 4 + b.col));
    const numbers = sorted.map((p: { plotNumber: string }) => Number(p.plotNumber));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));

    const [p1, p2] = sorted;
    expect((await A.patch(`/properties/${p1.id}/position`).send({ layoutRow: 20, layoutCol: 3 })).status).toBe(200);
    const clash = await A.patch(`/properties/${p2.id}/position`).send({ layoutRow: 20, layoutCol: 3 });
    expect(clash.body.error.code).toBe('CELL_TAKEN');
    expect((await A.patch(`/properties/${p2.id}/position`).send({ layoutRow: 0, layoutCol: 4 })).status).toBe(400);
    const moved = (await A.get(`/layouts/${layoutId}/grid`)).body.plots.find((p: { id: string }) => p.id === p1.id);
    expect(moved).toMatchObject({ row: 20, col: 3, placed: true });
  });
});

describe('Installment reminders', () => {
  it('overdue installments notify admins/accountants once', async () => {
    // No booking amount and nothing paid yet → the installment due in the past is overdue.
    const id = (await book(await newPlot(), await newCustomer(), { bookingAmount: '0' })).body.id;
    expect((await A.post(`/bookings/${id}/confirm`).send({})).body.status).toBe('CONFIRMED');
    await ACC.post('/installments').send({ bookingId: id, dueDate: '2026-01-05', dueAmount: '50000', description: 'Overdue test' });
    const first = await runInstallmentReminders();
    const customerId = (await db.system((tx) => tx.booking.findUniqueOrThrow({ where: { id } }))).customerId;
    const link = `/customers/${customerId}/statement`;
    const count = await db.system((tx) => tx.notification.count({ where: { type: 'INSTALLMENT_OVERDUE', link } }));
    expect(first.reminders).toBeGreaterThan(0);
    expect(count).toBeGreaterThan(0);
    const second = await runInstallmentReminders();
    expect(second.reminders).toBe(0); // already reminded today…
    const after = await db.system((tx) => tx.notification.count({ where: { type: 'INSTALLMENT_OVERDUE', link } }));
    expect(after).toBe(count); // …and staff are not notified twice
    const overdue = await ACC.get(`/installments?due=overdue&bookingId=${id}`);
    expect(overdue.body.data).toHaveLength(1);
  });
});
