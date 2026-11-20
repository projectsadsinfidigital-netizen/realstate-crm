/** Bookings export (?format=csv): complete details, same filters as the list, broker scope, CSV safety. */
import { beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { db } from '../../shared/db.js';
import { client, seeded } from '../../test/helpers.js';

type C = Awaited<ReturnType<typeof client>>;
let owner: C;
let broker: C;
let s: Awaited<ReturnType<typeof seeded>>;

/** Minimal CSV parser for the export (quoted cells, CRLF rows). */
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

const run = Date.now() % 100000;
let seq = 0;
/** Own property + customer per booking, so the test never depends on what other test files used up. */
async function createBooking(customerName: string, brokerId: string | null) {
  const n = ++seq;
  const property = await db.system(async (tx) => {
    const project = await tx.project.findFirstOrThrow({ where: { companyId: s.sunrise.id, archivedAt: null }, orderBy: { createdAt: 'asc' } });
    return tx.property.create({
      data: {
        companyId: s.sunrise.id,
        projectId: project.id,
        propertyCode: `EXP-${run}-${n}`,
        propertyType: 'PLOT',
        area: new Prisma.Decimal(1000),
        areaUnit: 'SQFT',
        rateUnit: 'SQFT',
        ratePerUnit: new Prisma.Decimal(1000),
        totalPrice: new Prisma.Decimal(1000000),
      },
    });
  });
  const mobile = `9${String(run).padStart(5, '0')}${String(n).padStart(4, '0')}`;
  const customer = await owner.post('/customers').send({ fullName: customerName, mobile });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  const res = await owner.post('/bookings').send({
    propertyId: property.id,
    customerId: customer.body.id,
    ...(brokerId ? { brokerId } : {}),
    bookingDate: new Date().toISOString().slice(0, 10),
    agreedPrice: '1000000',
    bookingAmount: '100000',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

beforeAll(async () => {
  owner = await client('sunrise', 'OWNER');
  broker = await client('sunrise', 'BROKER');
  s = await seeded();
  const brokerProfile = await db.system((tx) => tx.brokerProfile.findFirstOrThrow({ where: { companyId: s.sunrise.id } }));
  await createBooking('=HYPERLINK("http://evil.example")', null);
  await createBooking('Export Broker Buyer', brokerProfile.id);
});

describe('Bookings export', () => {
  it('downloads complete details of every matching booking as a CSV Excel opens', async () => {
    const res = await owner.get('/bookings?format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="bookings-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    const rows = parseCsv(res.text.slice(1));
    const header = rows[0]!;
    for (const col of ['Booking no.', 'Customer name', 'Mobile', 'Broker', 'Agreed price', 'Net received', 'Outstanding', 'Installments overdue', 'Next due date', 'Allotment no.', 'Cancellation status', 'Refunds paid']) {
      expect(header).toContain(col);
    }
    const list = await owner.get('/bookings?pageSize=100');
    expect(rows.length - 1).toBe(list.body.total);
    expect(rows.slice(1).every((r) => r.length === header.length)).toBe(true);

    // Money columns match the list.
    const first = list.body.data[0];
    const line = rows.find((r) => r[0] === first.bookingNumber)!;
    expect(line[header.indexOf('Outstanding')]).toBe(first.summary.outstanding);
    expect(line[header.indexOf('Net received')]).toBe(first.summary.netCollected);
  });

  it('applies the same search and filters as the list', async () => {
    const res = await owner.get(`/bookings?format=csv&search=EXP-${run}-2`);
    const rows = parseCsv(res.text.slice(1));
    expect(rows).toHaveLength(2);
    expect(rows[1]![rows[0]!.indexOf('Customer name')]).toBe('Export Broker Buyer');
  });

  it('brokers export only their own bookings', async () => {
    const res = await broker.get('/bookings?format=csv');
    expect(res.status).toBe(200);
    const rows = parseCsv(res.text.slice(1));
    const own = await broker.get('/bookings?pageSize=100');
    expect(rows.length - 1).toBe(own.body.total);
    expect(rows.slice(1).every((r) => r[rows[0]!.indexOf('Customer name')] !== '=HYPERLINK("http://evil.example")')).toBe(true);
  });

  it('neutralises spreadsheet formulas in exported text', async () => {
    const res = await owner.get('/bookings?format=csv');
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(res.text).not.toMatch(/(^|,)"=HYPERLINK/m);
  });

  it('needs bookings:read', async () => {
    const customer = await client('sunrise', 'CUSTOMER');
    expect((await customer.get('/bookings?format=csv')).status).toBe(403);
  });
});
