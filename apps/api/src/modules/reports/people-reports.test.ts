/** Customer and broker reports: date-wise figures, filters, scope, CSV export, access. */
import { beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { db } from '../../shared/db.js';
import { client, seeded } from '../../test/helpers.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C;
let ACC: C;
let s: Awaited<ReturnType<typeof seeded>>;
let brokerId: string;
let brokerCode: string;
const today = new Date().toISOString().slice(0, 10);
const run = Date.now() % 100000;
const name = `Report Buyer ${run}`;
let customerId: string;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

beforeAll(async () => {
  A = await client('sunrise', 'COMPANY_ADMIN');
  ACC = await client('sunrise', 'ACCOUNTANT');
  s = await seeded();
  const broker = await db.system((tx) => tx.brokerProfile.findFirstOrThrow({ where: { companyId: s.sunrise.id } }));
  brokerId = broker.id;
  brokerCode = broker.brokerCode;

  const property = await db.system(async (tx) => {
    const project = await tx.project.findFirstOrThrow({ where: { companyId: s.sunrise.id, archivedAt: null }, orderBy: { createdAt: 'asc' } });
    return tx.property.create({
      data: {
        companyId: s.sunrise.id,
        projectId: project.id,
        propertyCode: `RPT-${run}`,
        propertyType: 'PLOT',
        area: new Prisma.Decimal(1000),
        areaUnit: 'SQFT',
        rateUnit: 'SQFT',
        ratePerUnit: new Prisma.Decimal(2000),
        totalPrice: new Prisma.Decimal(2000000),
      },
    });
  });
  const c = await A.post('/customers').send({ fullName: name, mobile: `8${String(run).padStart(5, '0')}1234`, city: 'Pune' });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  customerId = c.body.id;
  const b = await A.post('/bookings').send({ propertyId: property.id, customerId, brokerId, bookingDate: today, agreedPrice: '2000000', bookingAmount: '200000' });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  for (const [i, amount] of ['200000', '50000'].entries()) {
    const pay = await ACC.post('/transactions').send({ bookingId: b.body.id, category: 'OTHER', amount, paymentMethod: 'UPI', transactionReference: `RPT-UTR-${run}-${i}`, paymentDate: today });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect((await ACC.post(`/transactions/${pay.body.id}/verify`).send({ outcome: 'SUCCESS' })).status).toBe(200);
  }
});

describe('Customer report', () => {
  it('lists customers with broker, bookings and payments for the period', async () => {
    const r = await A.get(`/reports/customers?from=${today}&to=${today}&search=${encodeURIComponent(name)}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.rows).toHaveLength(1);
    const row = r.body.rows[0];
    expect(row).toMatchObject({
      fullName: name,
      city: 'Pune',
      bookings: 1,
      bookingsInPeriod: 1,
      agreedValue: '2000000.00',
      receivedInPeriod: '250000.00',
      totalReceived: '250000.00',
      outstanding: '1750000.00',
      lastPaymentDate: today,
      units: [`RPT-${run}`],
    });
    expect(row.brokers[0]).toContain(`(${brokerCode})`);
    expect(r.body.totals.customers).toBe(1);
  });

  it('active scope hides customers with nothing in the period; all scope shows them with zeros', async () => {
    const past = '2001-01-01';
    const active = await A.get(`/reports/customers?from=${past}&to=${past}&search=${encodeURIComponent(name)}`);
    expect(active.body.rows).toHaveLength(0);
    const all = await A.get(`/reports/customers?from=${past}&to=${past}&scope=all&search=${encodeURIComponent(name)}`);
    expect(all.body.rows).toHaveLength(1);
    expect(all.body.rows[0]).toMatchObject({ bookingsInPeriod: 0, receivedInPeriod: '0.00', totalReceived: '250000.00' });
  });

  it('filters by broker', async () => {
    const other = await A.get(`/reports/customers?scope=all&brokerId=${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}&search=${encodeURIComponent(name)}`);
    expect(other.body.rows).toHaveLength(0);
    const own = await A.get(`/reports/customers?scope=all&brokerId=${brokerId}&search=${encodeURIComponent(name)}`);
    expect(own.body.rows).toHaveLength(1);
  });

  it('exports to CSV with clean headers', async () => {
    const r = await A.get(`/reports/customers?format=csv&from=${today}&to=${today}&search=${encodeURIComponent(name)}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/customers-report-\d{4}-\d{2}-\d{2}\.csv/);
    expect(r.text.charCodeAt(0)).toBe(0xfeff);
    const rows = parseCsv(r.text.slice(1));
    const h = rows[0]!;
    for (const col of ['Customer code', 'Customer name', 'Mobile', 'Broker(s)', 'Unit(s)', 'Total received (net)', 'Outstanding', 'Last payment date']) expect(h).toContain(col);
    expect(rows).toHaveLength(2);
    expect(rows[1]![h.indexOf('Customer name')]).toBe(name);
    expect(rows[1]![h.indexOf('Outstanding')]).toBe('1750000.00');
  });

  it('rejects a reversed date range', async () => {
    expect((await A.get('/reports/customers?from=2026-02-01&to=2026-01-01')).status).toBe(400);
  });
});

describe('Broker report', () => {
  it('shows the broker with customers, bookings and collections for the period', async () => {
    const r = await A.get(`/reports/brokers?from=${today}&to=${today}&brokerId=${brokerId}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = r.body.rows[0];
    expect(row.brokerCode).toBe(brokerCode);
    expect(row.customerNames).toContain(name);
    expect(row.bookingsInPeriod).toBeGreaterThanOrEqual(1);
    expect(Number(row.salesInPeriod)).toBeGreaterThanOrEqual(2000000);
    expect(Number(row.collectedInPeriod)).toBeGreaterThanOrEqual(250000);
    expect(row.level).toMatch(/\(.+\)/);
  });

  it('exports to CSV', async () => {
    const r = await A.get(`/reports/brokers?format=csv&scope=all&brokerId=${brokerId}`);
    const rows = parseCsv(r.text.slice(1));
    const h = rows[0]!;
    for (const col of ['Broker code', 'Broker name', 'Customers', 'Customer names', 'Total sales value', 'Commission payable (unpaid)']) expect(h).toContain(col);
    expect(rows[1]![h.indexOf('Broker code')]).toBe(brokerCode);
  });
});

describe('Access', () => {
  it('needs reports:financial and is never available to brokers or customers', async () => {
    for (const role of ['BROKER', 'CUSTOMER'] as const) {
      const c = await client('sunrise', role);
      expect((await c.get('/reports/customers')).status).toBe(403);
      expect((await c.get('/reports/brokers?format=csv')).status).toBe(403);
    }
  });

  it('only sees its own company', async () => {
    const B = await client('greenfield', 'COMPANY_ADMIN');
    const r = await B.get(`/reports/customers?scope=all&search=${encodeURIComponent(name)}`);
    expect(r.body.rows ?? []).toHaveLength(0);
  });
});
