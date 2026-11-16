/** Customer account statement: totals, installment allocation, payments, CSV export, access. */
import { beforeAll, describe, expect, it } from 'vitest';
import { client, demoUser, seeded } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C;
let ACC: C;
let customerId: string;
let bookingNumber: string;
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  A = await client('sunrise', 'COMPANY_ADMIN');
  ACC = await client('sunrise', 'ACCOUNTANT');
  const projectId = (await A.post('/projects').send({ projectName: 'Statement Estate', projectCode: 'STM', projectType: 'PLOTTED_DEVELOPMENT' })).body.id;
  const property = await A.post('/properties').send({
    projectId,
    propertyCode: 'STM-1',
    propertyType: 'PLOT',
    plotNumber: '1',
    area: '1000',
    areaUnit: 'SQFT',
    ratePerUnit: '1000',
  });
  expect(property.status).toBe(201);
  const customer = await A.post('/customers').send({ fullName: 'Statement Buyer', mobile: '9666000001' });
  expect(customer.status).toBe(201);
  customerId = customer.body.id;

  const booking = await A.post('/bookings').send({
    propertyId: property.body.id,
    customerId,
    bookingDate: today,
    agreedPrice: '1000000',
    bookingAmount: '100000',
  });
  expect(booking.status).toBe(201);
  bookingNumber = booking.body.bookingNumber;
  const bookingId = booking.body.id;

  // One installment already past due, one far in the future.
  for (const [dueDate, dueAmount, description] of [
    ['2026-01-05', '300000', 'First installment'],
    ['2099-01-05', '700000', 'Final installment'],
  ]) {
    expect((await ACC.post('/installments').send({ bookingId, dueDate, dueAmount, description })).status).toBe(201);
  }

  // 2,00,000 verified; 50,000 still pending verification.
  const paid = await ACC.post('/transactions').send({ bookingId, category: 'OTHER', amount: '200000', paymentMethod: 'UPI', transactionReference: 'STM-UPI-1', paymentDate: today });
  expect(paid.status).toBe(201);
  expect((await ACC.post(`/transactions/${paid.body.id}/verify`).send({ outcome: 'SUCCESS' })).status).toBe(200);
  const pending = await ACC.post('/transactions').send({ bookingId, category: 'OTHER', amount: '50000', paymentMethod: 'UPI', transactionReference: 'STM-UPI-2', paymentDate: today });
  expect(pending.status).toBe(201);
});

describe('Customer statement', () => {
  it('totals count only verified money; overdue is the unpaid part of past-due installments', async () => {
    const res = await ACC.get(`/customers/${customerId}/statement`);
    expect(res.status).toBe(200);
    expect(res.body.customer).toMatchObject({ fullName: 'Statement Buyer', mobile: '9666000001' });
    expect(res.body.totals).toEqual({
      bookings: 1,
      payable: '1000000.00',
      netCollected: '200000.00',
      refunded: '0.00',
      pendingVerification: '50000.00',
      outstanding: '800000.00',
      overdue: '100000.00',
    });
  });

  it('allocates money to installments oldest first', async () => {
    const res = await ACC.get(`/customers/${customerId}/statement`);
    const [b] = res.body.bookings;
    expect(b).toMatchObject({ bookingNumber, projectName: 'Statement Estate', propertyCode: 'STM-1' });
    expect(b.installments.map((i: { amountPaid: string; outstanding: string; status: string }) => [i.amountPaid, i.outstanding, i.status])).toEqual([
      ['200000.00', '100000.00', 'OVERDUE'],
      ['0.00', '700000.00', 'PENDING'],
    ]);
  });

  it('lists the verified and the pending payment, oldest first', async () => {
    const res = await ACC.get(`/customers/${customerId}/statement`);
    expect(res.body.transactions.map((t: { amount: string; status: string }) => [t.amount, t.status])).toEqual([
      ['200000.00', 'SUCCESS'],
      ['50000.00', 'PENDING'],
    ]);
  });

  it('exports a CSV that opens in Excel', async () => {
    const res = await ACC.get(`/customers/${customerId}/statement?format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="Statement_.+\.csv"/);
    const text: string = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('"Installment schedule"');
    expect(text).toContain('"Payments and refunds"');
    expect(text).toContain(`"${bookingNumber}","1","2026-01-05","First installment","300000.00","200000.00","100000.00","Overdue"`);
  });

  it('needs both customer and payment access; brokers are refused', async () => {
    const broker = await client('sunrise', 'BROKER');
    expect((await broker.get(`/customers/${customerId}/statement`)).status).toBe(403);
  });

  it('a customer of another company is not found', async () => {
    const s = await seeded();
    const other = await db.system((tx) => tx.customer.findFirstOrThrow({ where: { companyId: s.greenfield.id } }));
    expect((await ACC.get(`/customers/${other.id}/statement`)).status).toBe(404);
  });

  it('customers download only their own statement from the portal', async () => {
    const me = await client('sunrise', 'CUSTOMER');
    const res = await me.get('/portal/statement');
    expect(res.status).toBe(200);
    expect(res.body.customer.fullName).toBe(demoUser('sunrise', 'CUSTOMER').fullName);
    expect(res.body.customer.id).not.toBe(customerId);
    expect((await me.get('/portal/statement?format=csv')).headers['content-type']).toMatch(/text\/csv/);
    expect((await me.get(`/customers/${customerId}/statement`)).status).toBe(403);
  });
});
