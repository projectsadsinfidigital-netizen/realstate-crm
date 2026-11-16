/** Phase 5: brokers & hierarchy, commission engine, payouts, reversals, promotions, notifications. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, clientFor } from '../../test/helpers.js';
import { db } from '../../shared/db.js';
import { DEFAULT_COMMISSION_SETTINGS } from './engine.js';

type C = Awaited<ReturnType<typeof client>>;
let A: C; // sunrise admin
let ACC: C; // sunrise accountant
let companyId: string;
let projectId: string;
let layoutId: string;
let levels: Record<string, string>; // code -> id
let seq = 0;
const today = new Date().toISOString().slice(0, 10);
const uniq = () => `${Date.now().toString(36)}${++seq}`;

async function newBroker(extra: Record<string, unknown> = {}) {
  const n = uniq();
  const r = await A.post('/brokers').send({ fullName: `Agent ${n}`, email: `agent.${n}@example.com`, password: 'Secret#123', joiningDate: today, ...extra });
  expect(r.status).toBe(201);
  return r.body.broker as { id: string; brokerCode: string; referralCode: string; userId: string; upline: { id: string } | null; level: { code: string } };
}

async function brokerClient(userId: string) {
  const authUserId = (await db.system((tx) => tx.user.findUniqueOrThrow({ where: { id: userId } }))).authUserId;
  return clientFor('sunrise', authUserId);
}

async function newBooking(brokerId: string | null) {
  const n = uniq();
  const p = await A.post('/properties').send({
    projectId,
    layoutId,
    propertyCode: `CM-${n}`,
    propertyType: 'PLOT',
    plotNumber: n,
    area: '1000',
    areaUnit: 'SQFT',
    ratePerUnit: '1000',
  });
  expect(p.status).toBe(201);
  const c = await A.post('/customers').send({ fullName: `Client ${n}`, mobile: `96${String(seq).padStart(8, '0')}` });
  expect(c.status).toBe(201);
  const b = await A.post('/bookings').send({
    propertyId: p.body.id,
    customerId: c.body.id,
    bookingDate: today,
    agreedPrice: '1000000',
    bookingAmount: '100000',
    ...(brokerId ? { brokerId } : {}),
  });
  expect(b.status).toBe(201);
  return b.body.id as string;
}

async function payAndVerify(bookingId: string, amount: string) {
  const r = await ACC.post('/transactions').send({ bookingId, category: 'OTHER', amount, paymentMethod: 'UPI', transactionReference: `CM-UTR-${uniq()}`, paymentDate: today });
  expect(r.status).toBe(201);
  const v = await ACC.post(`/transactions/${r.body.id}/verify`).send({ outcome: 'SUCCESS' });
  expect(v.status).toBe(200);
  return r.body.id as string;
}

/** Booking with a broker, booking amount paid and verified, confirmed. */
async function confirmedSale(brokerId: string) {
  const bookingId = await newBooking(brokerId);
  const txId = await payAndVerify(bookingId, '100000');
  const c = await A.post(`/bookings/${bookingId}/confirm`).send({});
  expect(c.status).toBe(200);
  return { bookingId, txId };
}

async function commissionsOf(bookingId: string) {
  const r = await A.get(`/commissions?bookingId=${bookingId}&pageSize=100`);
  expect(r.status).toBe(200);
  return r.body.data as { id: string; kind: string; status: string; amount: string; rateSnapshot: string; broker: { id: string }; uplineGeneration: number | null }[];
}

const saveSettings = (s: Partial<typeof DEFAULT_COMMISSION_SETTINGS>) => A.put('/commissions/settings').send({ ...DEFAULT_COMMISSION_SETTINGS, ...s });

beforeAll(async () => {
  A = await client('sunrise', 'COMPANY_ADMIN');
  ACC = await client('sunrise', 'ACCOUNTANT');
  companyId = (await db.system((tx) => tx.company.findUniqueOrThrow({ where: { slug: 'sunrise' } }))).id;
  projectId = (await A.post('/projects').send({ projectName: 'Commission Test Estate', projectCode: 'CTE', projectType: 'PLOTTED_DEVELOPMENT' })).body.id;
  layoutId = (await A.post('/layouts').send({ projectId, layoutName: 'Phase C', layoutCode: 'PC' })).body.id;
  const config = (await A.get('/commissions/config')).body;
  levels = Object.fromEntries(config.levels.map((l: { code: string; id: string }) => [l.code, l.id]));
});

afterAll(async () => {
  // Leave the shared demo company as the other test files expect it.
  await saveSettings({});
  await db.system((tx) => tx.promotionRule.updateMany({ where: { companyId }, data: { isActive: false } }));
});

describe('Default commission configuration', () => {
  it('has P1–P3; only P1 has a rate (2 % direct on collected money); upline is off', async () => {
    const r = await A.get('/commissions/config');
    expect(r.status).toBe(200);
    expect(r.body.levels.map((l: { code: string }) => l.code)).toEqual(['P1', 'P2', 'P3']);
    const [p1, p2, p3] = r.body.levels;
    expect(p1.currentRule).toMatchObject({ directRate: '2.000', uplineRate: null, basis: 'COLLECTED_AMOUNT' });
    expect(p2.currentRule).toBeNull();
    expect(p3.currentRule).toBeNull();
    expect(r.body.settings).toMatchObject({ uplineEnabled: false, approvalRequired: true });
  });

  it('only admins configure rules', async () => {
    const r = await ACC.post('/commissions/rules').send({ levelId: levels.P2, directRate: '1', uplineRate: null, basis: 'COLLECTED_AMOUNT', capAmount: null, effectiveFrom: today });
    expect(r.status).toBe(403);
  });
});

describe('Broker registration & hierarchy', () => {
  let U: Awaited<ReturnType<typeof newBroker>>;
  let S: Awaited<ReturnType<typeof newBroker>>;

  beforeAll(async () => {
    U = await newBroker();
  });

  it('creates a broker at P1 with a broker code and referral code', () => {
    expect(U.brokerCode).toMatch(/^BRK-\d+$/);
    expect(U.referralCode).toMatch(/^[A-Z0-9]{4,}$/);
    expect(U.level.code).toBe('P1');
    expect(U.upline).toBeNull();
  });

  it('a referral code links the new broker under the sponsor and notifies the sponsor', async () => {
    S = await newBroker({ referralCode: U.referralCode.toLowerCase() });
    expect(S.upline?.id).toBe(U.id);
    const uClient = await brokerClient(U.userId);
    const notes = (await uClient.get('/notifications')).body.data as { type: string }[];
    expect(notes.some((n) => n.type === 'BROKER_REFERRAL')).toBe(true);
  });

  it('rejects unknown referral codes and duplicate emails', async () => {
    const n = uniq();
    const bad = await A.post('/brokers').send({ fullName: 'Nobody Here', email: `x.${n}@example.com`, password: 'Secret#123', joiningDate: today, referralCode: 'NOPE0000' });
    expect(bad.status).toBe(400);
    const dupEmail = (await db.system((tx) => tx.user.findUniqueOrThrow({ where: { id: U.userId } }))).email;
    const dup = await A.post('/brokers').send({ fullName: 'Dup Agent', email: dupEmail, password: 'Secret#123', joiningDate: today });
    expect(dup.status).toBe(409);
  });

  it('refuses self-upline, cycles and uplines from another company', async () => {
    expect((await A.patch(`/brokers/${U.id}/upline`).send({ uplineBrokerId: U.id, reason: 'test self' })).status).toBe(400);
    const cycle = await A.patch(`/brokers/${U.id}/upline`).send({ uplineBrokerId: S.id, reason: 'test cycle' });
    expect(cycle.status).toBe(422);
    expect(cycle.body.error.code).toBe('HIERARCHY_CYCLE');
    const foreign = await db.system((tx) => tx.brokerProfile.findFirstOrThrow({ where: { company: { slug: 'greenfield' } } }));
    expect((await A.patch(`/brokers/${S.id}/upline`).send({ uplineBrokerId: foreign.id, reason: 'cross tenant' })).status).toBe(404);
  });

  it('the database also refuses a cycle written directly', async () => {
    await expect(db.tenant(companyId, (tx) => tx.brokerProfile.update({ where: { id: U.id }, data: { uplineBrokerId: S.id } }))).rejects.toThrow();
  });

  it('upline changes are recorded in history', async () => {
    const X = await newBroker();
    const r = await A.patch(`/brokers/${S.id}/upline`).send({ uplineBrokerId: X.id, reason: 'Team restructure' });
    expect(r.status).toBe(200);
    expect(r.body.broker.upline.id).toBe(X.id);
    expect(r.body.uplineHistory[0]).toMatchObject({ reason: 'Team restructure' });
    // put it back
    expect((await A.patch(`/brokers/${S.id}/upline`).send({ uplineBrokerId: U.id, reason: 'Back to sponsor' })).status).toBe(200);
  });

  it('a broker sees only their own subtree in the network and cannot open other brokers', async () => {
    const sClient = await brokerClient(S.userId);
    const tree = await sClient.get('/brokers/network');
    expect(tree.status).toBe(200);
    expect(tree.body.roots).toHaveLength(1);
    expect(tree.body.roots[0].id).toBe(S.id);
    expect((await sClient.get(`/brokers/${U.id}`)).status).toBe(404);
    const uClient = await brokerClient(U.userId);
    const uTree = (await uClient.get('/brokers/network')).body;
    expect(uTree.roots[0].children.map((c: { id: string }) => c.id)).toContain(S.id);
  });
});

describe('Commission engine', () => {
  let U: Awaited<ReturnType<typeof newBroker>>;
  let S: Awaited<ReturnType<typeof newBroker>>;

  beforeAll(async () => {
    U = await newBroker();
    S = await newBroker({ uplineBrokerId: U.id });
  });

  it('no commission before the booking is confirmed; P1 earns 2 % of collected money after', async () => {
    const bookingId = await newBooking(S.id);
    await payAndVerify(bookingId, '100000');
    expect(await commissionsOf(bookingId)).toHaveLength(0);
    expect((await A.post(`/bookings/${bookingId}/confirm`).send({})).status).toBe(200);
    const rows = await commissionsOf(bookingId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'DIRECT', status: 'PENDING', amount: '2000.00', rateSnapshot: '2.000', broker: { id: S.id } });

    // Further payment → another 2 %
    await payAndVerify(bookingId, '50000');
    const after = await commissionsOf(bookingId);
    expect(after.map((r) => r.amount).sort()).toEqual(['1000.00', '2000.00']);
  });

  it('pending (unverified) payments never earn commission', async () => {
    const { bookingId } = await confirmedSale(S.id);
    await ACC.post('/transactions').send({ bookingId, category: 'OTHER', amount: '200000', paymentMethod: 'UPI', transactionReference: `CM-P-${uniq()}`, paymentDate: today });
    expect(await commissionsOf(bookingId)).toHaveLength(1);
  });

  it('recalculation is idempotent', async () => {
    const { bookingId } = await confirmedSale(S.id);
    const r1 = await A.post('/commissions/calculate').send({ bookingId });
    const r2 = await A.post('/commissions/calculate').send({ bookingId });
    expect(r1.body.created).toBe(0);
    expect(r2.body.created).toBe(0);
    expect(await commissionsOf(bookingId)).toHaveLength(1);
  });

  it('upline is off by default: the upline earns nothing', async () => {
    const { bookingId } = await confirmedSale(S.id);
    const rows = await commissionsOf(bookingId);
    expect(rows.every((r) => r.broker.id === S.id)).toBe(true);
  });

  it('P2 without a configured rate earns nothing; entering a rate + recalculating generates it', async () => {
    const P2 = await newBroker();
    expect((await A.post(`/brokers/${P2.id}/level`).send({ levelId: levels.P2, effectiveDate: today, reason: 'Test promotion' })).status).toBe(200);
    const { bookingId } = await confirmedSale(P2.id);
    expect(await commissionsOf(bookingId)).toHaveLength(0);

    const rule = await A.post('/commissions/rules').send({ levelId: levels.P2, directRate: '3', uplineRate: null, basis: 'COLLECTED_AMOUNT', capAmount: null, effectiveFrom: today });
    expect(rule.status).toBe(201);
    expect((await A.post('/commissions/calculate').send({ bookingId })).body.created).toBe(1);
    const rows = await commissionsOf(bookingId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: '3000.00', rateSnapshot: '3.000' });
    // A second rule starting on the same day is an overlap.
    const dup = await A.post('/commissions/rules').send({ levelId: levels.P2, directRate: '4', uplineRate: null, basis: 'COLLECTED_AMOUNT', capAmount: null, effectiveFrom: today });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('RULE_OVERLAP');
  });

  describe('upline commission (once configured)', () => {
    beforeAll(async () => {
      // New P1 version from today: 2 % direct, 0.5 % upline.
      const r = await A.post('/commissions/rules').send({ levelId: levels.P1, directRate: '2', uplineRate: '0.5', basis: 'COLLECTED_AMOUNT', capAmount: null, effectiveFrom: today });
      expect(r.status).toBe(201);
      const p1 = r.body.levels.find((l: { code: string }) => l.code === 'P1');
      expect(p1.currentRule).toMatchObject({ directRate: '2.000', uplineRate: '0.500' });
    });

    it('STACKED: the upline earns on top of the seller', async () => {
      expect((await saveSettings({ uplineEnabled: true, uplineDepth: 1, uplineMode: 'STACKED' })).status).toBe(200);
      const { bookingId } = await confirmedSale(S.id);
      const rows = await commissionsOf(bookingId);
      expect(rows.find((r) => r.broker.id === S.id)).toMatchObject({ kind: 'DIRECT', amount: '2000.00' });
      expect(rows.find((r) => r.broker.id === U.id)).toMatchObject({ kind: 'UPLINE', amount: '500.00', uplineGeneration: 1 });
    });

    it('SPLIT: the upline share comes out of the seller commission', async () => {
      expect((await saveSettings({ uplineEnabled: true, uplineDepth: 1, uplineMode: 'SPLIT' })).status).toBe(200);
      const { bookingId } = await confirmedSale(S.id);
      const rows = await commissionsOf(bookingId);
      expect(rows.find((r) => r.broker.id === S.id)?.amount).toBe('1500.00');
      expect(rows.find((r) => r.broker.id === U.id)?.amount).toBe('500.00');
    });

    afterAll(async () => {
      await saveSettings({});
    });
  });

  it('inactive brokers do not earn', async () => {
    const I = await newBroker();
    const bookingId = await newBooking(I.id);
    await payAndVerify(bookingId, '100000');
    expect((await A.patch(`/brokers/${I.id}/status`).send({ status: 'INACTIVE', reason: 'Left the company' })).status).toBe(200);
    await A.post(`/bookings/${bookingId}/confirm`).send({});
    expect(await commissionsOf(bookingId)).toHaveLength(0);
  });
});

describe('Approval, payouts and reversals', () => {
  let S: Awaited<ReturnType<typeof newBroker>>;

  beforeAll(async () => {
    S = await newBroker();
  });

  it('approve → payout → approve payout → mark paid', async () => {
    const { bookingId } = await confirmedSale(S.id);
    const [c] = await commissionsOf(bookingId);
    expect((await ACC.post(`/commissions/${c!.id}/approve`).send({ approve: true })).status).toBe(403);
    const ok = await A.post(`/commissions/${c!.id}/approve`).send({ approve: true, remarks: 'Verified' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('APPROVED');
    expect((await A.post(`/commissions/${c!.id}/approve`).send({ approve: true })).body.error.code).toBe('ALREADY_DECIDED');

    const payout = await A.post('/payouts').send({ brokerId: S.id });
    expect(payout.status).toBe(201);
    expect(payout.body).toMatchObject({ status: 'PENDING_APPROVAL', totalAmount: '2000.00', commissionCount: 1 });
    expect((await A.post(`/payouts/${payout.body.id}/mark-paid`).send({ method: 'BANK_TRANSFER', reference: 'NEFT-1', paidDate: today })).status).toBe(409);
    expect((await A.post(`/payouts/${payout.body.id}/approve`).send({})).body.status).toBe('APPROVED');
    expect((await A.post(`/payouts/${payout.body.id}/mark-paid`).send({ method: 'BANK_TRANSFER', paidDate: today })).status).toBe(400);
    const paid = await A.post(`/payouts/${payout.body.id}/mark-paid`).send({ method: 'BANK_TRANSFER', reference: 'NEFT-1', paidDate: today });
    expect(paid.body.status).toBe('PAID');
    expect((await commissionsOf(bookingId))[0]!.status).toBe('PAID');
    expect((await A.post(`/payouts/${payout.body.id}/cancel`).send({})).status).toBe(409);
    // Nothing left to pay.
    expect((await A.post('/payouts').send({ brokerId: S.id })).status).toBe(400);
  });

  it('a refund on a paid commission creates a proportional clawback', async () => {
    const { bookingId, txId } = await confirmedSale(S.id);
    const [c] = await commissionsOf(bookingId);
    await A.post(`/commissions/${c!.id}/approve`).send({ approve: true });
    const payout = (await A.post('/payouts').send({ brokerId: S.id })).body;
    await A.post(`/payouts/${payout.id}/approve`).send({});
    await A.post(`/payouts/${payout.id}/mark-paid`).send({ method: 'CASH', paidDate: today });

    const refund = await ACC.post(`/transactions/${txId}/refund`).send({ amount: '50000', reason: 'Partial refund agreed' });
    expect(refund.status).toBe(201);
    expect((await ACC.post(`/refunds/${refund.body.id}/pay`).send({ paymentMethod: 'CASH', paymentDate: today })).status).toBe(200);
    const rows = await commissionsOf(bookingId);
    const rev = rows.find((r) => r.kind === 'REVERSAL');
    expect(rev).toMatchObject({ amount: '-1000.00', status: 'APPROVED' });
    expect(rows.find((r) => r.kind === 'DIRECT')?.status).toBe('PAID');
  });

  it('a bounced payment voids its unpaid commission', async () => {
    const { bookingId } = await confirmedSale(S.id);
    const extra = await payAndVerify(bookingId, '10000');
    const before = await commissionsOf(bookingId);
    expect(before).toHaveLength(2);
    expect((await ACC.post(`/transactions/${extra}/reverse`).send({ reason: 'Cheque bounced' })).status).toBe(200);
    const after = await commissionsOf(bookingId);
    expect(after.find((r) => r.amount === '200.00')?.status).toBe('REVERSED');
    expect(after.find((r) => r.amount === '2000.00')?.status).toBe('PENDING');
  });

  it('an approved cancellation voids unpaid commission of the booking', async () => {
    const { bookingId } = await confirmedSale(S.id);
    expect((await commissionsOf(bookingId))[0]!.status).toBe('PENDING');
    expect((await A.post(`/bookings/${bookingId}/cancel`).send({ reason: 'Customer withdrew', refundAmount: '50000' })).status).toBe(200);
    expect((await A.post(`/bookings/${bookingId}/cancellation/decision`).send({ approve: true, remarks: 'As per policy' })).status).toBe(200);
    const rows = await commissionsOf(bookingId);
    expect(rows.every((r) => r.status === 'REVERSED')).toBe(true);
  });

  it('manual adjustments need approval and are listed', async () => {
    const adj = await A.post('/commissions/adjustments').send({ brokerId: S.id, amount: '-250', reason: 'Advance recovered' });
    expect(adj.status).toBe(201);
    expect(adj.body).toMatchObject({ kind: 'ADJUSTMENT', status: 'PENDING', amount: '-250.00' });
  });

  it('the ledger is immutable: amounts cannot be updated, rows cannot be deleted', async () => {
    const row = await db.system((tx) => tx.commission.findFirstOrThrow({ where: { companyId } }));
    await expect(db.tenant(companyId, (tx) => tx.commission.update({ where: { id: row.id }, data: { amount: 999999 } }))).rejects.toThrow();
    await expect(db.tenant(companyId, (tx) => tx.commission.delete({ where: { id: row.id } }))).rejects.toThrow();
    const t = await db.system((tx) => tx.transaction.findFirstOrThrow({ where: { companyId } }));
    await expect(db.tenant(companyId, (tx) => tx.transaction.update({ where: { id: t.id }, data: { amount: 1 } }))).rejects.toThrow();
  });
});

describe('Broker self-service', () => {
  it('a broker sees only their own commissions, payouts and dashboard; cannot approve', async () => {
    const S = await newBroker();
    const other = await newBroker();
    const { bookingId } = await confirmedSale(S.id);
    await confirmedSale(other.id);
    const me = await brokerClient(S.userId);

    const list = await me.get('/commissions?pageSize=100');
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBeGreaterThan(0);
    expect(list.body.data.every((r: { broker: { id: string } }) => r.broker.id === S.id)).toBe(true);
    // A brokerId filter cannot widen the scope.
    const sneaky = await me.get(`/commissions?brokerId=${other.id}`);
    expect(sneaky.body.data.every((r: { broker: { id: string } }) => r.broker.id === S.id)).toBe(true);
    expect((await me.get(`/brokers/${other.id}/commissions`)).status).toBe(404);

    const [c] = await commissionsOf(bookingId);
    expect((await me.post(`/commissions/${c!.id}/approve`).send({ approve: true })).status).toBe(403);
    expect((await me.post('/commissions/rules').send({})).status).toBe(403);

    const dash = await me.get('/brokers/me/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.broker.id).toBe(S.id);
    expect(dash.body.commission.pending).toBe('2000.00');
    expect(dash.body.recentBookings).toHaveLength(1);

    const notes = (await me.get('/notifications')).body.data as { type: string; id: string }[];
    expect(notes.some((n) => n.type === 'COMMISSION_GENERATED')).toBe(true);

    expect((await A.get('/brokers/me/dashboard')).status).toBe(403);
  });
});

describe('Promotions', () => {
  it('evaluate → recommendation → admin approves → level changes, history and notification', async () => {
    const B = await newBroker();
    // Personal collection of this broker: 300,000 on a confirmed booking (unconfirmed bookings do not count).
    const bookingId = await newBooking(B.id);
    await payAndVerify(bookingId, '300000');
    expect((await A.post(`/bookings/${bookingId}/confirm`).send({})).status).toBe(200);

    const rule = await A.post('/promotions/rules').send({
      targetLevelId: levels.P2,
      minPersonalBookingValue: null,
      minPersonalCollected: '300000',
      minTeamBookings: null,
      minTeamCollected: null,
      minActiveTeamMembers: null,
      requiresApproval: true,
      isActive: true,
    });
    expect(rule.status).toBe(201);
    expect((await A.post('/promotions/rules').send({ targetLevelId: levels.P1, minPersonalBookingValue: null, minPersonalCollected: '1', minTeamBookings: null, minTeamCollected: null, minActiveTeamMembers: null, requiresApproval: true, isActive: true })).body.error.code).toBe('INVALID_TARGET');

    const ev = await A.post('/promotions/evaluate').send({});
    expect(ev.status).toBe(200);
    // Evaluating again does not duplicate an open recommendation.
    await A.post('/promotions/evaluate').send({});
    const pending = ((await A.get('/promotions?status=PENDING')).body.data as { id: string; broker: { id: string }; toLevelCode: string }[]).filter((p) => p.broker.id === B.id);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.toLevelCode).toBe('P2');

    // Still P1 until approved.
    expect((await A.get(`/brokers/${B.id}`)).body.broker.level.code).toBe('P1');
    // The level changes at once, so a future effective date is refused.
    expect((await A.post(`/promotions/${pending[0]!.id}/decision`).send({ approve: true, effectiveDate: '2099-01-01' })).status).toBe(400);
    const d = await A.post(`/promotions/${pending[0]!.id}/decision`).send({ approve: true, remarks: 'Well done' });
    expect(d.status).toBe(200);
    const detail = (await A.get(`/brokers/${B.id}`)).body;
    expect(detail.broker.level.code).toBe('P2');
    expect(detail.promotions[0]).toMatchObject({ status: 'APPROVED', toLevelCode: 'P2' });
    expect((await A.post(`/promotions/${pending[0]!.id}/decision`).send({ approve: false })).body.error.code).toBe('ALREADY_DECIDED');

    const me = await brokerClient(B.userId);
    const notes = (await me.get('/notifications')).body.data as { type: string }[];
    expect(notes.some((n) => n.type === 'BROKER_PROMOTION')).toBe(true);
  });
});

describe('Notifications', () => {
  it('can be marked read one by one or all at once, only for yourself', async () => {
    const B = await newBroker();
    await confirmedSale(B.id);
    const me = await brokerClient(B.userId);
    const list = (await me.get('/notifications')).body;
    expect(list.data.length).toBeGreaterThan(0);
    const first = list.data[0];
    expect((await A.patch(`/notifications/${first.id}/read`).send({})).status).toBe(404);
    expect((await me.patch(`/notifications/${first.id}/read`).send({})).status).toBe(200);
    expect((await me.post('/notifications/read-all').send({})).status).toBe(200);
    const after = (await me.get('/notifications')).body;
    expect(after.data.every((n: { readAt: string | null }) => n.readAt !== null)).toBe(true);
  });
});
