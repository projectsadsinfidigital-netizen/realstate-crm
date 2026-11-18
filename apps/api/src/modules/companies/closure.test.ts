/**
 * Company "delete" (archive + restore) by the Super Admin, and owner closure requests.
 * Nothing is ever removed: archived companies keep every record and can be restored.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, seeded, superAdminToken } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

type C = Awaited<ReturnType<typeof client>>;
let sa: C;
let owner: C;
let admin: C;
let companyId: string;

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
  owner = await client('greenfield', 'OWNER');
  admin = await client('greenfield', 'COMPANY_ADMIN');
  companyId = (await seeded()).greenfield.id;
});

afterAll(async () => {
  await db.system(async (tx) => {
    // Requests are history and cannot be deleted (no DELETE grant); just close any open one.
    await tx.companyClosureRequest.updateMany({ where: { companyId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    await tx.company.update({ where: { id: companyId }, data: { status: 'ACTIVE', archivedAt: null, archiveReason: null } });
  });
});

describe('Closure requests', () => {
  it('only the owner can ask to close the company', async () => {
    const res = await admin.post('/company/closure-request').send({ reason: 'Shutting down' });
    expect(res.status).toBe(403);
  });

  it('owner requests, sees it, cannot open a second one, and can cancel', async () => {
    const res = await owner.post('/company/closure-request').send({ reason: 'We are winding up the business' });
    expect(res.status).toBe(201);
    expect(res.body.closureRequest).toMatchObject({ status: 'PENDING', reason: 'We are winding up the business' });

    const again = await owner.post('/company/closure-request').send({ reason: 'Again please' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('CLOSURE_ALREADY_REQUESTED');

    const cancelled = await owner.post('/company/closure-request/cancel');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.closureRequest.status).toBe('CANCELLED');
    expect((await owner.post('/company/closure-request/cancel')).status).toBe(409);
  });

  it('Super Admin rejects with a note (required); the company stays active', async () => {
    await owner.post('/company/closure-request').send({ reason: 'Please close' });
    const list = await sa.get('/companies/closure-requests?status=PENDING');
    expect(list.status).toBe(200);
    const req = list.body.data.find((r: { companyId: string }) => r.companyId === companyId);
    expect(req).toMatchObject({ status: 'PENDING', companySlug: 'greenfield' });

    expect((await sa.post(`/companies/closure-requests/${req.id}/decision`).send({ decision: 'REJECT' })).status).toBe(400);
    expect((await sa.post(`/companies/closure-requests/${req.id}/decision`).send({ decision: 'REJECT', note: 'Dues pending' })).status).toBe(200);
    expect((await sa.post(`/companies/closure-requests/${req.id}/decision`).send({ decision: 'APPROVE' })).status).toBe(409);

    const detail = await sa.get(`/companies/${companyId}`);
    expect(detail.body.status).toBe('ACTIVE');
    expect(detail.body.closureRequest).toMatchObject({ status: 'REJECTED', decisionNote: 'Dues pending' });
  });

  it('a company cannot decide its own request', async () => {
    expect((await owner.get('/companies/closure-requests')).status).toBeGreaterThanOrEqual(403);
  });

  it('approval deactivates the company – it can no longer be used', async () => {
    await owner.post('/company/closure-request').send({ reason: 'Final close' });
    const req = (await sa.get('/companies/closure-requests?status=PENDING')).body.data.find((r: { companyId: string }) => r.companyId === companyId);
    expect((await sa.post(`/companies/closure-requests/${req.id}/decision`).send({ decision: 'APPROVE' })).status).toBe(200);
    expect((await sa.get(`/companies/${companyId}`)).body.status).toBe('DEACTIVATED');
    const blocked = await owner.get('/company');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TENANT_INACTIVE');
  });
});

describe('Delete (archive) and restore', () => {
  it('only the Super Admin can delete; a reason is required', async () => {
    expect((await owner.post(`/companies/${companyId}/archive`).send({ reason: 'x' })).status).toBeGreaterThanOrEqual(403);
    expect((await sa.post(`/companies/${companyId}/archive`).send({})).status).toBe(400);
  });

  it('archives: hidden from the normal list, shown under archived, status changes blocked, data kept', async () => {
    const before = await db.system((tx) => tx.customer.count({ where: { companyId } }));
    const res = await sa.post(`/companies/${companyId}/archive`).send({ reason: 'Closed on request' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ARCHIVED', archiveReason: 'Closed on request' });
    expect(res.body.archivedAt).toBeTruthy();

    const normal = await sa.get('/companies?pageSize=100');
    expect(normal.body.data.some((c: { id: string }) => c.id === companyId)).toBe(false);
    const archived = await sa.get('/companies?archived=true&pageSize=100');
    expect(archived.body.data.some((c: { id: string }) => c.id === companyId)).toBe(true);

    const status = await sa.patch(`/companies/${companyId}/status`).send({ status: 'ACTIVE', reason: 'try' });
    expect(status.status).toBe(409);
    expect(status.body.error.code).toBe('COMPANY_ARCHIVED');
    expect((await sa.post(`/companies/${companyId}/archive`).send({ reason: 'again' })).status).toBe(409);

    expect(await db.system((tx) => tx.customer.count({ where: { companyId } }))).toBe(before);
    expect((await owner.get('/company')).status).toBe(403);
  });

  it('restores to active with everything intact; both actions are audited', async () => {
    const res = await sa.post(`/companies/${companyId}/restore`).send({ reason: 'Customer came back' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ACTIVE', archivedAt: null, archiveReason: null });
    expect((await sa.post(`/companies/${companyId}/restore`).send({ reason: 'again' })).status).toBe(409);
    expect((await owner.get('/company')).status).toBe(200);

    const actions = await db.system((tx) =>
      tx.auditLog.findMany({ where: { companyId, action: { in: ['COMPANY_ARCHIVED', 'COMPANY_RESTORED'] } }, select: { action: true } }),
    );
    expect(actions.map((a) => a.action).sort()).toEqual(['COMPANY_ARCHIVED', 'COMPANY_RESTORED']);
  });
});
