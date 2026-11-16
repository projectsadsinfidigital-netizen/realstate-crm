/** Phase 3: projects, layouts, property inventory, customers, ownership, documents, dashboard. */
import { beforeAll, describe, expect, it } from 'vitest';
import { client } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { calculateTotalPrice } from './pricing.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C; // sunrise admin
let B: C; // greenfield admin
let projectId: string;
let layoutId: string;

beforeAll(async () => {
  A = await client('sunrise', 'COMPANY_ADMIN');
  B = await client('greenfield', 'COMPANY_ADMIN');
  const p = await A.post('/projects').send({
    projectName: 'Lakeview Plots',
    projectCode: 'lv-1',
    projectType: 'PLOTTED_DEVELOPMENT',
    city: 'Pune',
    startDate: '2026-01-01',
    completionDate: '2027-12-31',
  });
  projectId = p.body.id;
  const l = await A.post('/layouts').send({ projectId, layoutName: 'Phase 1', layoutCode: 'p1', totalPlots: 50 });
  layoutId = l.body.id;
});

describe('Price calculation', () => {
  it.each([
    ['1200', 'SQFT', '2500', 'SQFT', '3000000.00'],
    ['200', 'SQYD', '2500', 'SQFT', '4500000.00'],
    ['100', 'SQM', '1000', 'SQFT', '1076391.04'],
    ['1', 'ACRE', '10', 'SQFT', '435600.00'],
    // 1000.5 × 1999.99 = 2000989.995 → half-up → 2000990.00
    ['1000.5', 'SQFT', '1999.99', 'SQFT', '2000990.00'],
  ] as const)('%s %s × ₹%s/%s = ₹%s', (area, au, rate, ru, expected) => {
    expect(calculateTotalPrice(area, au, rate, ru).toFixed(2)).toBe(expected);
  });
});

describe('Projects', () => {
  it('creates with upper-cased code; duplicate code → 409; bad dates → 400', async () => {
    const p = await A.get(`/projects/${projectId}`);
    expect(p.body).toMatchObject({ projectCode: 'LV-1', status: 'PLANNING', layoutCount: 1 });
    expect((await A.post('/projects').send({ projectName: 'Dup', projectCode: 'LV-1', projectType: 'OTHER' })).status).toBe(409);
    const bad = await A.post('/projects').send({ projectName: 'Bad', projectCode: 'BAD', projectType: 'OTHER', startDate: '2027-01-01', completionDate: '2026-01-01' });
    expect(bad.status).toBe(400);
  });

  it('updates, filters, records history; archive hides it, restore brings it back', async () => {
    const tmp = await A.post('/projects').send({ projectName: 'Temp Tower', projectCode: 'TMP', projectType: 'RESIDENTIAL' });
    expect((await A.patch(`/projects/${tmp.body.id}`).send({ status: 'ACTIVE' })).body.status).toBe('ACTIVE');
    expect((await A.get('/projects?projectType=RESIDENTIAL')).body.data.some((x: { id: string }) => x.id === tmp.body.id)).toBe(true);

    await A.delete(`/projects/${tmp.body.id}`);
    expect((await A.get('/projects?pageSize=100')).body.data.some((x: { id: string }) => x.id === tmp.body.id)).toBe(false);
    expect((await A.patch(`/projects/${tmp.body.id}`).send({ projectName: 'No' })).body.error.code).toBe('ARCHIVED');
    await A.post(`/projects/${tmp.body.id}/restore`).send({});
    const history = await A.get(`/projects/${tmp.body.id}/history`);
    expect(history.body.data.map((h: { action: string }) => h.action)).toEqual(
      expect.arrayContaining(['PROJECT_CREATED', 'PROJECT_UPDATED', 'PROJECT_ARCHIVED', 'PROJECT_RESTORED']),
    );
  });

  it('roles: broker can read projects but not create them; customer cannot read', async () => {
    const broker = await client('sunrise', 'BROKER');
    expect((await broker.get('/projects')).status).toBe(200);
    expect((await broker.post('/projects').send({ projectName: 'Nope', projectCode: 'NOPE', projectType: 'OTHER' })).status).toBe(403);
    expect((await (await client('sunrise', 'CUSTOMER')).get('/projects')).status).toBe(403);
  });
});

describe('Layouts', () => {
  it('duplicate layout code in the same project → 409', async () => {
    expect((await A.post('/layouts').send({ projectId, layoutName: 'Again', layoutCode: 'P1' })).status).toBe(409);
  });

  it('a partial update changes only the fields sent (defaults are not re-applied)', async () => {
    const l = await A.post('/layouts').send({ projectId, layoutName: 'Partial', layoutCode: 'PART', status: 'INACTIVE', gridColumns: 6 });
    expect(l.status).toBe(201);
    const r = await A.patch(`/layouts/${l.body.id}`).send({ layoutName: 'Partial renamed' });
    expect(r.status).toBe(200);
    const grid = (await A.get(`/layouts/${l.body.id}/grid`)).body;
    expect(grid.layout).toMatchObject({ layoutName: 'Partial renamed', gridColumns: 6 });
    expect((await A.get(`/layouts/${l.body.id}`)).body.status).toBe('INACTIVE');

    const p = await A.post('/projects').send({ projectName: 'Partial Project', projectCode: 'PARTP', projectType: 'OTHER', status: 'ACTIVE' });
    expect((await A.patch(`/projects/${p.body.id}`).send({ city: 'Nashik' })).body).toMatchObject({ city: 'Nashik', status: 'ACTIVE' });
  });
});

describe('Property inventory', () => {
  let plotId: string;

  it('creates a plot with server-computed price (client price is ignored)', async () => {
    const res = await A.post('/properties').send({
      projectId,
      layoutId,
      propertyCode: 'lv-p1-1',
      propertyType: 'PLOT',
      plotNumber: '1',
      area: '200',
      areaUnit: 'SQYD',
      ratePerUnit: '2500',
      rateUnit: 'SQFT',
      totalPrice: '1',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ propertyCode: 'LV-P1-1', totalPrice: '4500000.00', status: 'AVAILABLE', version: 0 });
    plotId = res.body.id;
  });

  it('rejects a duplicate plot number in the same layout (case-insensitive) and a duplicate code', async () => {
    const dupPlot = await A.post('/properties').send({ projectId, layoutId, propertyCode: 'OTHER-CODE', propertyType: 'PLOT', plotNumber: '1', area: '1', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(dupPlot.status).toBe(409);
    const dupCode = await A.post('/properties').send({ projectId, layoutId, propertyCode: 'LV-P1-1', propertyType: 'PLOT', plotNumber: '99', area: '1', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(dupCode.status).toBe(409);
  });

  it('type rules: a flat needs a unit number', async () => {
    const res = await A.post('/properties').send({ projectId, propertyCode: 'F-1', propertyType: 'FLAT', area: '900', areaUnit: 'SQFT', ratePerUnit: '5000' });
    expect(res.status).toBe(400);
  });

  it('bulk-creates plots 2–11 with the same price', async () => {
    const res = await A.post('/properties/bulk').send({ projectId, layoutId, codePrefix: 'LV-P1', from: 2, to: 11, area: '1500', areaUnit: 'SQFT', ratePerUnit: '2000' });
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(10);
    const list = await A.get(`/properties?layoutId=${layoutId}&pageSize=100`);
    expect(list.body.total).toBe(11);
    // a range overlapping existing plots is rejected as a whole
    expect((await A.post('/properties/bulk').send({ projectId, layoutId, codePrefix: 'LV-P1', from: 11, to: 12, area: '1', areaUnit: 'SQFT', ratePerUnit: '1' })).status).toBe(409);
  });

  it('filters by status / price and exports CSV', async () => {
    const cheap = await A.get(`/properties?projectId=${projectId}&maxPrice=3000000`);
    expect(cheap.body.data.every((p: { totalPrice: string }) => Number(p.totalPrice) <= 3_000_000)).toBe(true);
    expect(cheap.body.total).toBe(10);
    const csv = await A.get(`/properties?projectId=${projectId}&format=csv`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\r\n')).toHaveLength(12); // header + 11
  });

  it('update recalculates price and bumps version', async () => {
    const res = await A.patch(`/properties/${plotId}`).send({ ratePerUnit: '3000' });
    expect(res.body).toMatchObject({ totalPrice: '5400000.00', version: 1 });
  });

  it('status: allowed manual transitions, optimistic locking, reason required', async () => {
    const stale = await A.patch(`/properties/${plotId}/status`).send({ status: 'BLOCKED', version: 0, reason: 'Legal hold' });
    expect(stale.body.error.code).toBe('STALE');
    const ok = await A.patch(`/properties/${plotId}/status`).send({ status: 'BLOCKED', version: 1, reason: 'Legal hold' });
    expect(ok.body).toMatchObject({ status: 'BLOCKED', version: 2 });
    expect((await A.patch(`/properties/${plotId}/status`).send({ status: 'BOOKED', version: 2, reason: 'x x x' })).status).toBe(400);
    const back = await A.patch(`/properties/${plotId}/status`).send({ status: 'AVAILABLE', version: 2, reason: 'Hold lifted' });
    expect(back.body.status).toBe('AVAILABLE');

    const history = await A.get(`/properties/${plotId}/history`);
    expect(history.body.data.filter((h: { action: string }) => h.action === 'PROPERTY_STATUS_CHANGED')).toHaveLength(2);
  });

  it('price is locked once booked (set by the booking workflow)', async () => {
    await db.system((tx) => tx.property.update({ where: { id: plotId }, data: { status: 'BOOKED' } }));
    try {
      expect((await A.patch(`/properties/${plotId}`).send({ ratePerUnit: '1' })).body.error.code).toBe('PRICE_LOCKED');
      expect((await A.patch(`/properties/${plotId}`).send({ facing: 'East' })).status).toBe(200);
      const p = (await A.get(`/properties/${plotId}`)).body;
      expect((await A.patch(`/properties/${plotId}/status`).send({ status: 'AVAILABLE', version: p.version, reason: 'try' })).body.error.code).toBe('INVALID_TRANSITION');
    } finally {
      await db.system((tx) => tx.property.update({ where: { id: plotId }, data: { status: 'AVAILABLE' } }));
    }
  });

  it('a property cannot be put into another company’s project or layout', async () => {
    const gProject = await db.system((tx) => tx.project.findFirstOrThrow({ where: { company: { slug: 'greenfield' } } }));
    const res = await A.post('/properties').send({ projectId: gProject.id, propertyCode: 'HACK', propertyType: 'PLOT', plotNumber: '1', area: '1', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(res.status).toBe(404);
    const otherLayoutProject = await A.post('/projects').send({ projectName: 'Other', projectCode: 'OTH', projectType: 'OTHER' });
    const mismatch = await A.post('/properties').send({ projectId: otherLayoutProject.body.id, layoutId, propertyCode: 'MIS', propertyType: 'PLOT', plotNumber: '1', area: '1', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(mismatch.status).toBe(400);
  });
});

describe('Customers', () => {
  it('creates with sequential code and normalised mobile; duplicate mobile → 409', async () => {
    const res = await A.post('/customers').send({ fullName: 'Rahul Deshmukh', mobile: '+91 98765 43210', panNumber: 'abcde1234f', aadhaarLast4: '1234' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ mobile: '9876543210', panNumber: 'ABCDE1234F', kycStatus: 'PENDING' });
    expect(res.body.customerCode).toMatch(/^CUS-\d{4}$/);
    const dup = await A.post('/customers').send({ fullName: 'Someone', mobile: '09876543210' });
    expect(dup.body.error.code).toBe('DUPLICATE_MOBILE');
    expect((await A.post('/customers').send({ fullName: 'Bad', mobile: '12345' })).status).toBe(400);
    expect((await A.post('/customers').send({ fullName: 'Bad', mobile: '9000000001', aadhaarLast4: '123456789012' })).status).toBe(400);
  });

  it('broker can register a purchaser but not browse customers; KYC masked without kyc:read', async () => {
    const broker = await client('sunrise', 'BROKER');
    const created = await broker.post('/customers').send({ fullName: 'Broker Buyer', mobile: '9111111111', panNumber: 'PQRSX6789K' });
    expect(created.status).toBe(201);
    expect((await broker.get('/customers')).status).toBe(403);

    const manager = await client('sunrise', 'MANAGER'); // has customers:read, no kyc:read
    const view = await manager.get(`/customers/${created.body.id}`);
    expect(view.body.customer.panNumber).toBe('******789K');
    const admin = await A.get(`/customers/${created.body.id}`);
    expect(admin.body.customer.panNumber).toBe('PQRSX6789K');
  });

  it('KYC verification is audited without exposing KYC values', async () => {
    const c = (await A.get('/customers?search=Rahul')).body.data[0];
    const res = await A.patch(`/customers/${c.id}`).send({ kycStatus: 'VERIFIED', panNumber: 'ZZZZZ9999Z' });
    expect(res.body.kycStatus).toBe('VERIFIED');
    const h = (await A.get(`/customers/${c.id}/history`)).body.data[0];
    expect(h.action).toBe('CUSTOMER_KYC_STATUS_CHANGED');
    expect(JSON.stringify(h.metadata)).not.toContain('ZZZZZ9999Z');
  });
});

describe('Ownership', () => {
  let propertyId: string;
  let c1: string, c2: string, c3: string;

  beforeAll(async () => {
    propertyId = (await A.get(`/properties?layoutId=${layoutId}&search=LV-P1-2`)).body.data[0].id;
    c1 = (await A.post('/customers').send({ fullName: 'Owner One', mobile: '9222222221' })).body.id;
    c2 = (await A.post('/customers').send({ fullName: 'Owner Two', mobile: '9222222222' })).body.id;
    c3 = (await A.post('/customers').send({ fullName: 'Buyer Three', mobile: '9222222223' })).body.id;
  });

  it('joint ownership up to 100%; over 100% rejected', async () => {
    const res = await A.post('/ownership').send({ propertyId, startDate: '2026-02-01', owners: [{ customerId: c1, percentage: '60' }, { customerId: c2, percentage: '40' }] });
    expect(res.status).toBe(201);
    expect(res.body.data).toHaveLength(2);
    const over = await A.post('/ownership').send({ propertyId, startDate: '2026-02-01', owners: [{ customerId: c3, percentage: '0.01' }] });
    expect(over.body.error.code).toBe('OWNERSHIP_EXCEEDS_100');
  });

  it('the database itself refuses > 100% even if application checks are bypassed', async () => {
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    await expect(
      db.tenant(company.id, (tx) =>
        tx.ownershipRecord.create({ data: { companyId: company.id, propertyId, customerId: c3, percentage: 5, startDate: new Date('2026-03-01') } }),
      ),
    ).rejects.toThrow(/ownership/);
  });

  it('transfer: shares must match; old record ended (not deleted); history preserved', async () => {
    const records = (await A.get(`/ownership?propertyId=${propertyId}`)).body.data;
    const r2 = records.find((r: { customerId: string }) => r.customerId === c2);

    const mismatch = await A.post(`/ownership/${r2.id}/transfer`).send({ transferDate: '2026-06-01', reason: 'Sale of share', newOwners: [{ customerId: c3, percentage: '30' }] });
    expect(mismatch.body.error.code).toBe('SHARE_MISMATCH');
    const early = await A.post(`/ownership/${r2.id}/transfer`).send({ transferDate: '2025-01-01', reason: 'Too early', newOwners: [{ customerId: c3, percentage: '40' }] });
    expect(early.status).toBe(400);

    const ok = await A.post(`/ownership/${r2.id}/transfer`).send({ transferDate: '2026-06-01', reason: 'Sale of share', newOwners: [{ customerId: c3, percentage: '40' }] });
    expect(ok.status).toBe(201);
    expect(ok.body.transferNumber).toMatch(/^TRF-\d{4}$/);

    const active = (await A.get(`/ownership?propertyId=${propertyId}`)).body.data;
    expect(active.map((r: { customerName: string; percentage: string }) => `${r.customerName}:${r.percentage}`).sort()).toEqual(['Buyer Three:40.00', 'Owner One:60.00']);
    const all = (await A.get(`/ownership?propertyId=${propertyId}&activeOnly=false`)).body.data;
    expect(all).toHaveLength(3);
    expect(all.find((r: { id: string }) => r.id === r2.id)).toMatchObject({ endDate: '2026-06-01' });

    expect((await A.post(`/ownership/${r2.id}/transfer`).send({ transferDate: '2026-07-01', reason: 'Again', newOwners: [{ customerId: c1, percentage: '40' }] })).body.error.code).toBe('ALREADY_ENDED');

    const transfers = (await A.get(`/ownership/transfers?propertyId=${propertyId}`)).body.data;
    expect(transfers[0]).toMatchObject({ from: [{ customerName: 'Owner Two', percentage: '40.00' }], to: [{ customerName: 'Buyer Three', percentage: '40.00' }] });
  });

  it('ownership history cannot be deleted by the application role', async () => {
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    await expect(db.tenant(company.id, (tx) => tx.ownershipRecord.deleteMany({}))).rejects.toThrow(/permission denied/i);
  });

  it('only authorised users change ownership; customer profile shows it', async () => {
    const mgr = await client('sunrise', 'MANAGER'); // ownership:read only
    expect((await mgr.post('/ownership').send({ propertyId, startDate: '2026-01-01', owners: [{ customerId: c1, percentage: '1' }] })).status).toBe(403);
    const profile = await A.get(`/customers/${c3}`);
    expect(profile.body.ownership).toHaveLength(1);
  });
});

describe('Documents', () => {
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  let customerId: string;

  beforeAll(async () => {
    customerId = (await A.post('/customers').send({ fullName: 'Doc Holder', mobile: '9333333333' })).body.id;
  });

  const upload = (c: C, fields: Record<string, string>, file: Buffer, name: string, type: string) => {
    let r = c.post('/documents');
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r.attach('file', file, { filename: name, contentType: type });
  };

  it('uploads a project PDF and downloads it through a short-lived signed link', async () => {
    const up = await upload(A, { entityType: 'project', entityId: projectId, category: 'PROJECT', title: 'Approval' }, PDF, 'approval.pdf', 'application/pdf');
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ title: 'Approval', mimeType: 'application/pdf', sizeBytes: PDF.length });

    const list = await A.get(`/documents?entityType=project&entityId=${projectId}`);
    expect(list.body.data).toHaveLength(1);

    const link = await A.get(`/documents/${up.body.id}`);
    expect(link.body.url).toMatch(/^\/api\/v1\/files\//);
    const file = await (await import('../../test/helpers.js')).api().get(link.body.url);
    expect(file.status).toBe(200);
    expect(Buffer.from(file.body).subarray(0, 5).toString()).toBe('%PDF-');

    const tampered = await (await import('../../test/helpers.js')).api().get(`${link.body.url}x`);
    expect(tampered.status).toBe(404);
  });

  it('rejects disallowed types and content that does not match the declared type', async () => {
    const exe = await upload(A, { entityType: 'project', entityId: projectId, category: 'PROJECT', title: 'x' }, Buffer.from('MZ....'), 'a.exe', 'application/octet-stream');
    expect(exe.status).toBe(415);
    const fake = await upload(A, { entityType: 'project', entityId: projectId, category: 'PROJECT', title: 'x' }, Buffer.from('MZ not a pdf'), 'a.pdf', 'application/pdf');
    expect(fake.body.error.code).toBe('FILE_CONTENT_MISMATCH');
    const wrongCategory = await upload(A, { entityType: 'project', entityId: projectId, category: 'CUSTOMER_KYC', title: 'x' }, PDF, 'a.pdf', 'application/pdf');
    expect(wrongCategory.status).toBe(400);
  });

  it('KYC documents are invisible to users without kyc:read', async () => {
    const kyc = await upload(A, { entityType: 'customer', entityId: customerId, category: 'CUSTOMER_KYC', title: 'PAN card' }, PNG, 'pan.png', 'image/png');
    expect(kyc.status).toBe(201);
    const manager = await client('sunrise', 'MANAGER');
    expect((await manager.get(`/documents?entityType=customer&entityId=${customerId}`)).body.data).toHaveLength(0);
    expect((await manager.get(`/documents/${kyc.body.id}`)).status).toBe(404);
    expect((await A.get(`/documents/${kyc.body.id}`)).status).toBe(200);
  });

  it('Company B cannot list, download or archive Company A documents', async () => {
    const doc = (await A.get(`/documents?entityType=project&entityId=${projectId}`)).body.data[0];
    expect((await B.get(`/documents?entityType=project&entityId=${projectId}`)).status).toBe(404);
    expect((await B.get(`/documents/${doc.id}`)).status).toBe(404);
    expect((await B.delete(`/documents/${doc.id}`)).status).toBe(404);
  });

  it('archive hides the document; the download log is audited', async () => {
    const doc = (await A.get(`/documents?entityType=project&entityId=${projectId}`)).body.data[0];
    expect((await A.delete(`/documents/${doc.id}`)).status).toBe(204);
    expect((await A.get(`/documents?entityType=project&entityId=${projectId}`)).body.data).toHaveLength(0);
    const downloads = await db.system((tx) => tx.auditLog.count({ where: { action: 'DOCUMENT_DOWNLOADED', entityId: doc.id } }));
    expect(downloads).toBe(1);
  });
});

describe('Cross-company isolation (Phase 3 entities)', () => {
  it('Company B gets 404 for every Company A record', async () => {
    const prop = (await A.get(`/properties?projectId=${projectId}`)).body.data[0];
    const cust = (await A.get('/customers')).body.data[0];
    const own = (await A.get('/ownership')).body.data[0];
    for (const path of [`/projects/${projectId}`, `/layouts/${layoutId}`, `/properties/${prop.id}`, `/customers/${cust.id}`, `/ownership/${own.id}`, `/properties/${prop.id}/history`]) {
      expect((await B.get(path)).status, path).toBe(404);
    }
    expect((await B.patch(`/properties/${prop.id}`).send({ facing: 'North' })).status).toBe(404);
    expect((await B.patch(`/customers/${cust.id}`).send({ fullName: 'Hacked' })).status).toBe(404);
    expect((await B.post(`/ownership/${own.id}/transfer`).send({ transferDate: '2026-09-01', reason: 'hack', newOwners: [{ customerId: cust.id, percentage: own.percentage }] })).status).toBe(404);
    // Company B lists never contain Company A rows
    expect((await B.get('/properties?pageSize=100')).body.data.some((p: { id: string }) => p.id === prop.id)).toBe(false);
    expect((await B.get('/customers?pageSize=100')).body.data.some((c: { id: string }) => c.id === cust.id)).toBe(false);
  });
});

describe('Company dashboard', () => {
  it('numbers match the database and nothing is invented', async () => {
    const res = await A.get('/reports/dashboard');
    expect(res.status).toBe(200);
    const company = await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }));
    const [props, customers] = await db.system(async (tx) => [
      await tx.property.count({ where: { companyId: company.id, status: { not: 'CANCELLED' } } }),
      await tx.customer.count({ where: { companyId: company.id } }),
    ]);
    expect(res.body.totals.properties).toBe(props);
    expect(res.body.totals.customers).toBe(customers);
    const bookingCount = await db.system((tx) => tx.booking.count({ where: { companyId: company.id } }));
    expect(res.body.finance.bookings.total).toBe(bookingCount);
    expect(res.body.finance.monthly).toHaveLength(12);
    expect(res.body.projects.find((p: { id: string }) => p.id === projectId).total).toBe(11);

    const b = await B.get('/reports/dashboard');
    expect(b.body.projects.some((p: { id: string }) => p.id === projectId)).toBe(false);
  });

  it('inventory report CSV requires reports:read', async () => {
    expect((await (await client('sunrise', 'ASSISTANT')).get('/reports/inventory?format=csv')).status).toBe(403);
    expect((await A.get('/reports/inventory?format=csv')).status).toBe(200);
  });
});
