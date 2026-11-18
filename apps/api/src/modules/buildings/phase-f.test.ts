/**
 * Phase F: buildings / floors / units, expenses and the reports page.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, seeded } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

type C = Awaited<ReturnType<typeof client>>;
let owner: C;
let accountant: C;
let manager: C;
let broker: C;
let assistant: C;
let other: C;
let projectId: string;
let companyId: string;

beforeAll(async () => {
  owner = await client('sunrise', 'OWNER');
  accountant = await client('sunrise', 'ACCOUNTANT');
  manager = await client('sunrise', 'MANAGER');
  broker = await client('sunrise', 'BROKER');
  assistant = await client('sunrise', 'ASSISTANT');
  other = await client('greenfield', 'OWNER');
  companyId = (await seeded()).sunrise.id;
  const res = await owner.post('/projects').send({ projectName: 'Skyline Towers', projectCode: 'SUN-TW', projectType: 'RESIDENTIAL' });
  expect(res.status).toBe(201);
  projectId = res.body.id;
});

afterAll(async () => {
  await db.system((tx) => tx.tenantLimitOverride.deleteMany({ where: { companyId } }));
  await owner.delete(`/projects/${projectId}`);
});

describe('Buildings, floors and units', () => {
  let buildingId: string;

  it('creates a tower; duplicate code in the project is refused', async () => {
    const res = await owner.post('/buildings').send({ projectId, name: 'Tower A', code: 'ta', floorsAboveGround: 3, basements: 1 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ code: 'TA', floorsAboveGround: 3, basements: 1, units: { total: 0 } });
    buildingId = res.body.id;
    expect((await owner.post('/buildings').send({ projectId, name: 'Tower A2', code: 'TA', floorsAboveGround: 1 })).status).toBe(409);
  });

  it('bulk-creates units floor by floor with readable numbers', async () => {
    const res = await owner.post(`/buildings/${buildingId}/units`).send({
      floorFrom: 0,
      floorTo: 3,
      unitsPerFloor: 4,
      propertyType: 'FLAT',
      area: '1200',
      areaUnit: 'SQFT',
      ratePerUnit: '5000',
    });
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(16);

    const grid = await owner.get(`/buildings/${buildingId}/grid`);
    expect(grid.status).toBe(200);
    expect(grid.body.floors.map((f: { floor: number }) => f.floor)).toEqual([3, 2, 1, 0, -1]);
    expect(grid.body.floors[0].units.map((u: { unitNumber: string }) => u.unitNumber)).toEqual(['301', '302', '303', '304']);
    expect(grid.body.floors[3].units[0]).toMatchObject({ unitNumber: 'G01', propertyCode: 'TA-G01', status: 'AVAILABLE', totalPrice: '6000000.00' });
    expect(grid.body.floors[4].units).toEqual([]);
    expect(grid.body.building.units).toMatchObject({ total: 16, available: 16 });

    const list = await owner.get(`/properties?buildingId=${buildingId}&pageSize=100`);
    expect(list.body.total).toBe(16);
    expect(list.body.data[0]).toMatchObject({ buildingId, block: 'Tower A' });
  });

  it('refuses repeated unit numbers and floors outside the building', async () => {
    const again = await owner.post(`/buildings/${buildingId}/units`).send({ floorFrom: 1, floorTo: 1, unitsPerFloor: 1, propertyType: 'FLAT', area: '1000', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(again.status).toBe(409);
    const high = await owner.post(`/buildings/${buildingId}/units`).send({ floorFrom: 4, floorTo: 4, unitsPerFloor: 1, propertyType: 'FLAT', area: '1000', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(high.status).toBe(400);
    // Basement units work (B1-01).
    const base = await owner.post(`/buildings/${buildingId}/units`).send({ floorFrom: -1, floorTo: -1, unitsPerFloor: 1, propertyType: 'COMMERCIAL_SHOP', area: '300', areaUnit: 'SQFT', ratePerUnit: '9000' });
    expect(base.status).toBe(201);
    const grid = await owner.get(`/buildings/${buildingId}/grid`);
    expect(grid.body.floors.at(-1).units[0].unitNumber).toBe('B1-01');
  });

  it('cannot shrink floors below existing units', async () => {
    const res = await owner.patch(`/buildings/${buildingId}`).send({ floorsAboveGround: 2 });
    expect(res.status).toBe(400);
    const ok = await owner.patch(`/buildings/${buildingId}`).send({ floorsAboveGround: 10, name: 'Tower Alpha' });
    expect(ok.status).toBe(200);
    const list = await owner.get(`/properties?buildingId=${buildingId}&pageSize=1`);
    expect(list.body.data[0].block).toBe('Tower Alpha');
  });

  it('single properties can join a building; wrong project or floor is refused', async () => {
    const ok = await owner.post('/properties').send({
      projectId, buildingId, propertyCode: 'TA-1001', propertyType: 'FLAT', unitNumber: '1001', floorNumber: 10, area: '1500', areaUnit: 'SQFT', ratePerUnit: '5000',
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ buildingId, block: 'Tower Alpha' });
    const sunP1 = (await seeded()).projects.find((p) => p.projectCode === 'SUN-P1')!;
    const wrong = await owner.post('/properties').send({
      projectId: sunP1.id, buildingId, propertyCode: 'X-1', propertyType: 'FLAT', unitNumber: '1', floorNumber: 1, area: '1', areaUnit: 'SQFT', ratePerUnit: '1',
    });
    expect(wrong.status).toBe(400);
    const floor = await owner.post('/properties').send({
      projectId, buildingId, propertyCode: 'TA-9901', propertyType: 'FLAT', unitNumber: '9901', floorNumber: 99, area: '1', areaUnit: 'SQFT', ratePerUnit: '1',
    });
    expect(floor.status).toBe(400);
  });

  it('bulk creation respects the properties limit (all or nothing)', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const used = (await owner.get('/subscriptions')).body.usage.used.properties as number;
    expect((await sa.patch(`/companies/${companyId}/limits`).send({ action: 'SET', key: 'properties', max: used + 3, reason: 'Test' })).status).toBe(200);
    const res = await owner.post(`/buildings/${buildingId}/units`).send({ floorFrom: 5, floorTo: 5, unitsPerFloor: 4, propertyType: 'FLAT', area: '1000', areaUnit: 'SQFT', ratePerUnit: '1' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PROPERTY_LIMIT_REACHED');
    expect((await owner.get('/subscriptions')).body.usage.used.properties).toBe(used);
    await sa.patch(`/companies/${companyId}/limits`).send({ action: 'CLEAR', key: 'properties', reason: 'Test done' });
  });

  it('a broker cannot see a building in a project not assigned to them', async () => {
    expect((await broker.get(`/buildings/${buildingId}`)).status).toBe(404);
    expect((await broker.get('/buildings?pageSize=100')).body.data.some((b: { id: string }) => b.id === buildingId)).toBe(false);
    expect((await other.get(`/buildings/${buildingId}`)).status).toBe(404);
  });

  it('archive ("delete") needs a reason, hides it, and restore brings it back', async () => {
    expect((await owner.post(`/buildings/${buildingId}/archive`).send({})).status).toBe(400);
    expect((await owner.post(`/buildings/${buildingId}/archive`).send({ reason: 'Plan changed' })).status).toBe(200);
    expect((await owner.get('/buildings?pageSize=100')).body.data.some((b: { id: string }) => b.id === buildingId)).toBe(false);
    expect((await owner.get('/buildings?archived=true&pageSize=100')).body.data.some((b: { id: string }) => b.id === buildingId)).toBe(true);
    expect((await owner.post(`/buildings/${buildingId}/units`).send({ floorFrom: 6, floorTo: 6, unitsPerFloor: 1, propertyType: 'FLAT', area: '1', areaUnit: 'SQFT', ratePerUnit: '1' })).status).toBe(409);
    expect((await owner.post(`/buildings/${buildingId}/restore`).send({ reason: 'Back on' })).status).toBe(200);
    await expect(db.tenant(companyId, (tx) => tx.building.deleteMany({ where: { id: buildingId } }))).rejects.toThrow(/permission denied/i);
  });
});

describe('Plot grid order', () => {
  it('plots run in plot-number order; hand-moved plots can be reset in one step', async () => {
    const layout = await owner.post('/layouts').send({ projectId, layoutName: 'Phase Z', layoutCode: 'Z', gridColumns: 3 });
    expect(layout.status).toBe(201);
    const lid = layout.body.id;
    expect((await owner.post('/properties/bulk').send({ projectId, layoutId: lid, codePrefix: 'Z', from: 1, to: 5, area: '1000', areaUnit: 'SQFT', ratePerUnit: '100' })).status).toBe(201);
    const order = async () =>
      (await owner.get(`/layouts/${lid}/grid`)).body.plots
        .map((p: { plotNumber: string; row: number; col: number; placed: boolean }) => p)
        .sort((a: { row: number; col: number }, b: { row: number; col: number }) => a.row - b.row || a.col - b.col);
    expect((await order()).map((p: { plotNumber: string }) => p.plotNumber)).toEqual(['1', '2', '3', '4', '5']);

    const two = (await order()).find((p: { plotNumber: string }) => p.plotNumber === '2');
    expect((await owner.patch(`/properties/${two.id}/position`).send({ layoutRow: 3, layoutCol: 2 })).status).toBe(200);
    expect((await order()).map((p: { plotNumber: string }) => p.plotNumber)).toEqual(['1', '3', '4', '5', '2']);

    expect((await broker.post(`/layouts/${lid}/grid/reset`).send({})).status).toBe(403);
    const res = await owner.post(`/layouts/${lid}/grid/reset`).send({});
    expect(res.body).toEqual({ reset: 1 });
    const after = await order();
    expect(after.map((p: { plotNumber: string }) => p.plotNumber)).toEqual(['1', '2', '3', '4', '5']);
    expect(after.every((p: { placed: boolean }) => !p.placed)).toBe(true);
    expect((await other.post(`/layouts/${lid}/grid/reset`).send({})).status).toBe(404);
  });
});

describe('Expenses', () => {
  let expenseId: string;
  const base = { category: 'CONSTRUCTION', expenseDate: '2026-11-10', amount: '250000', paymentMethod: 'BANK_TRANSFER', paidTo: 'ABC Builders' };

  it('who may see and record expenses', async () => {
    expect((await broker.get('/expenses')).status).toBe(403);
    expect((await assistant.get('/expenses')).status).toBe(403);
    expect((await manager.get('/expenses')).status).toBe(200);
    expect((await manager.post('/expenses').send({ ...base, projectId })).status).toBe(403);
  });

  it('records numbered expenses for a project and for the company', async () => {
    const a = await accountant.post('/expenses').send({ ...base, projectId, referenceNumber: 'INV-77' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ projectId, projectName: 'Skyline Towers', amount: '250000.00', status: 'RECORDED' });
    expect(a.body.expenseNumber).toMatch(/^EXP-\d{4,}$/);
    expenseId = a.body.id;
    const b = await owner.post('/expenses').send({ ...base, category: 'SALARIES', amount: '40000.50', paidTo: 'Staff payroll' });
    expect(b.status).toBe(201);
    expect(b.body.projectId).toBeNull();
    expect(Number(b.body.expenseNumber.slice(4))).toBe(Number(a.body.expenseNumber.slice(4)) + 1);
  });

  it('validates input', async () => {
    expect((await owner.post('/expenses').send({ ...base, amount: '0' })).status).toBe(400);
    expect((await owner.post('/expenses').send({ ...base, category: 'PARTY' })).status).toBe(400);
    const gProject = (await seeded()).projects.find((p) => p.companyId !== companyId)!;
    expect((await owner.post('/expenses').send({ ...base, projectId: gProject.id })).status).toBe(404);
  });

  it('edits are audited; void needs a reason, removes it from totals and locks it', async () => {
    const before = (await owner.get(`/expenses?projectId=${projectId}`)).body;
    expect(before.totalAmount).toBe('250000.00');
    expect((await owner.patch(`/expenses/${expenseId}`).send({ amount: '260000' })).body.amount).toBe('260000.00');
    expect((await owner.post(`/expenses/${expenseId}/void`).send({})).status).toBe(400);
    const v = await owner.post(`/expenses/${expenseId}/void`).send({ reason: 'Entered twice' });
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ status: 'VOID', voidReason: 'Entered twice' });
    expect((await owner.get(`/expenses?projectId=${projectId}`)).body.totalAmount).toBe('0.00');
    expect((await owner.patch(`/expenses/${expenseId}`).send({ amount: '1' })).status).toBe(409);
    expect((await owner.post(`/expenses/${expenseId}/void`).send({ reason: 'again' })).status).toBe(409);
    const audit = await db.system((tx) => tx.auditLog.findMany({ where: { entityId: expenseId }, select: { action: true } }));
    expect(audit.map((a) => a.action).sort()).toEqual(['EXPENSE_RECORDED', 'EXPENSE_UPDATED', 'EXPENSE_VOIDED']);
    await expect(db.tenant(companyId, (tx) => tx.expense.deleteMany({ where: { id: expenseId } }))).rejects.toThrow(/permission denied/i);
  });

  it('another company cannot see or touch the expense', async () => {
    expect((await other.get(`/expenses/${expenseId}`)).status).toBe(404);
    expect((await other.post(`/expenses/${expenseId}/void`).send({ reason: 'hack' })).status).toBe(404);
  });

  it('receipt upload: real PDFs only, then a short-lived link', async () => {
    const e = await owner.post('/expenses').send({ ...base, projectId, amount: '1000' });
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const fake = await owner.post(`/expenses/${e.body.id}/receipt`).attach('file', Buffer.from('MZ not a pdf'), { filename: 'r.pdf', contentType: 'application/pdf' });
    expect(fake.status).toBe(415);
    const ok = await owner.post(`/expenses/${e.body.id}/receipt`).attach('file', PDF, { filename: 'bill.pdf', contentType: 'application/pdf' });
    expect(ok.status).toBe(200);
    expect(ok.body.receipt.name).toBe('bill.pdf');
    const link = await owner.get(`/expenses/${e.body.id}/receipt`);
    expect(link.status).toBe(200);
    expect(link.body.expiresInSeconds).toBe(60);
  });

  it('exports CSV for Excel', async () => {
    const res = await owner.get('/expenses?format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('Expense no.');
    expect(res.text).toContain('Staff payroll');
  });
});

describe('Reports', () => {
  const q = '?from=2026-01-01&to=2026-12-31';

  it('only roles with report permissions can open it; money sections need reports:financial', async () => {
    expect((await broker.get(`/reports/summary${q}`)).status).toBe(403);
    expect((await assistant.get(`/reports/summary${q}`)).status).toBe(403);
    const m = await manager.get(`/reports/summary${q}`);
    expect(m.status).toBe(200);
    expect(m.body.sales).not.toBeNull();
    expect(m.body.collections).not.toBeNull();
  });

  it('expenses and project cash match the recorded (non-void) expenses', async () => {
    const r = await owner.get(`/reports/summary${q}`);
    expect(r.status).toBe(200);
    const recorded = await db.system((tx) =>
      tx.expense.aggregate({ where: { companyId, status: 'RECORDED', expenseDate: { gte: new Date('2026-01-01'), lte: new Date('2026-12-31') } }, _sum: { amount: true } }),
    );
    expect(r.body.expenses.total).toBe(recorded._sum.amount!.toFixed(2));
    expect(r.body.expenses.byCategory.map((c: { category: string }) => c.category)).toContain('SALARIES');
    const company = r.body.projectCash.find((p: { projectId: string | null }) => p.projectId === null);
    expect(company).toMatchObject({ projectName: 'Company (no project)', collected: '0.00' });
    expect(r.body.expenses.byMonth).toHaveLength(12);
  });

  it('collections equal the successful payments minus refunds in the range', async () => {
    const r = await owner.get(`/reports/summary${q}`);
    const [pay, ref] = await db.system((tx) =>
      Promise.all([
        tx.transaction.aggregate({ where: { companyId, type: 'PAYMENT', status: { in: ['SUCCESS', 'REFUNDED'] }, paymentDate: { gte: new Date('2026-01-01'), lte: new Date('2026-12-31') } }, _sum: { amount: true } }),
        tx.transaction.aggregate({ where: { companyId, type: 'REFUND', status: 'SUCCESS', paymentDate: { gte: new Date('2026-01-01'), lte: new Date('2026-12-31') } }, _sum: { amount: true } }),
      ]),
    );
    const p = Number(pay._sum.amount ?? 0);
    const f = Number(ref._sum.amount ?? 0);
    expect(Number(r.body.collections.collected)).toBeCloseTo(p, 2);
    expect(Number(r.body.collections.net)).toBeCloseTo(p - f, 2);
    expect(r.body.dues.aging).toHaveLength(5);
  });

  it('project filter limits every section to that project', async () => {
    const r = await owner.get(`/reports/summary${q}&projectId=${projectId}`);
    expect(r.status).toBe(200);
    expect(r.body.inventory.map((i: { projectId: string }) => i.projectId)).toEqual([projectId]);
    expect(r.body.projectCash.every((p: { projectId: string | null }) => p.projectId === projectId)).toBe(true);
    expect(r.body.inventory[0].total).toBeGreaterThanOrEqual(18);
  });

  it('rejects a backwards date range', async () => {
    expect((await owner.get('/reports/summary?from=2026-12-01&to=2026-01-01')).status).toBe(400);
  });
});
