/**
 * Reseller module – Phase 3: licence billing. The SQL billing run is called with explicit
 * "now" values to walk through time (issue → reminders → overdue → suspension → payment).
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { authAdmin } from '../../shared/auth-admin.js';
import { db } from '../../shared/db.js';
import { runWithScope } from '../../shared/request-scope.js';
import { api, client, clientFor, ROOT, superAdminToken, tokenFor } from '../../test/helpers.js';
import { recordMessageUsage, runResellerBilling } from './billing.service.js';

const DAY = 86_400_000;
const T0 = new Date();
const at = (ms: number) => new Date(T0.getTime() + ms);
const addMonths = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
};

type C = Awaited<ReturnType<typeof client>>;
let sa: C;
let finance: C;
let support: C;

async function partner(authUserId: string) {
  const t = await tokenFor(authUserId);
  const host = `partners.${ROOT}`;
  return {
    get: (p: string) => api().get(`/api/v1${p}`).set('Host', host).set('Authorization', `Bearer ${t}`),
    post: (p: string) => api().post(`/api/v1${p}`).set('Host', host).set('Authorization', `Bearer ${t}`),
  };
}

let seq = 0;
/** Reseller with an ACTIVE (or TRIAL) licence whose period starts at `start`, plus n bare companies. */
async function fixture(opts: { plan: string; cycle?: 'MONTHLY' | 'ANNUAL'; companies: number; start?: Date; trialEndsAt?: Date }) {
  const n = ++seq;
  const authUserId: string = randomUUID();
  return db.system(async (tx) => {
    const plan = await tx.resellerPlan.findUniqueOrThrow({ where: { code: opts.plan } });
    const r = await tx.reseller.create({ data: { slug: `bill-${n}-${T0.getTime()}`, name: `Billing Partner ${n}`, email: `bill${n}@example.com`, gstin: '27AAAAA0000A1Z5', status: 'ACTIVE' } });
    const u = await tx.resellerUser.create({ data: { resellerId: r.id, authUserId, email: `bill${n}.admin.${T0.getTime()}@example.com`, fullName: 'Billing Admin', role: 'RESELLER_ADMIN' } });
    await tx.reseller.update({ where: { id: r.id }, data: { ownerResellerUserId: u.id } });
    const start = opts.start ?? at(-3_600_000);
    const cycle = opts.cycle ?? 'MONTHLY';
    await tx.resellerSubscription.create({
      data: {
        resellerId: r.id,
        planId: plan.id,
        status: opts.trialEndsAt ? 'TRIAL' : 'ACTIVE',
        billingCycle: cycle,
        currentPeriodStart: start,
        currentPeriodEnd: opts.trialEndsAt ?? addMonths(start, cycle === 'ANNUAL' ? 12 : 1),
        trialEndsAt: opts.trialEndsAt ?? null,
      },
    });
    const companyIds: string[] = [];
    for (let i = 0; i < opts.companies; i++) {
      const c = await tx.company.create({ data: { name: `Bill Co ${n}-${i}`, slug: `bco-${n}-${i}-${(T0.getTime() % 100000).toString(36)}`, status: 'ACTIVE' } });
      await tx.resellerAgency.create({ data: { resellerId: r.id, companyId: c.id } });
      companyIds.push(c.id);
    }
    return { resellerId: r.id, resellerUserId: u.id, authUserId, companyIds };
  });
}

const invoicesOf = (resellerId: string) =>
  db.system((tx) => tx.resellerInvoice.findMany({ where: { resellerId }, orderBy: { periodStart: 'asc' }, include: { items: { orderBy: { sortOrder: 'asc' } } } }));
const money = (d: { toFixed(n: number): string }) => d.toFixed(2);
const pay = (c: C, invoiceId: string, body: Record<string, unknown>, key: string | null = randomUUID()) => {
  const req = c.post(`/platform/reseller-billing/invoices/${invoiceId}/payments`);
  return (key ? req.set('Idempotency-Key', key) : req).send(body);
};
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
  const mk = async (key: 'FINANCE' | 'SUPPORT', email: string) => {
    const authUserId = randomUUID();
    await db.system(async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { companyId: null, key } });
      const u = await tx.user.create({ data: { email, fullName: key, authUserId } });
      await tx.userRole.create({ data: { userId: u.id, roleId: role.id } });
    });
    return client(null, 'X', await tokenFor(authUserId));
  };
  finance = await mk('FINANCE', 'finance.billing@example.com');
  support = await mk('SUPPORT', 'support.billing@example.com');
});

// ------------------------------------------------------------------------------------------------
describe('Billing maths', () => {
  it('monthly: package + extra companies (archived excluded) + 18 % GST', async () => {
    const f = await fixture({ plan: 'STARTER_PARTNER', companies: 7 });
    await db.system((tx) => tx.company.update({ where: { id: f.companyIds[6]! }, data: { status: 'ARCHIVED' } }));
    expect(await runResellerBilling(T0, f.resellerId)).toMatchObject({ invoicesIssued: 1 });
    const [inv] = await invoicesOf(f.resellerId);
    expect({
      included: inv!.includedCompanies, billable: inv!.billableCompanies, extra: inv!.extraCompanies,
      base: money(inv!.baseAmount), extraAmt: money(inv!.extraAmount), subtotal: money(inv!.subtotal),
      rate: money(inv!.gstRate), tax: money(inv!.taxAmount), total: money(inv!.totalAmount), status: inv!.status,
    }).toEqual({ included: 5, billable: 6, extra: 1, base: '1999.00', extraAmt: '399.00', subtotal: '2398.00', rate: '18.00', tax: '431.64', total: '2829.64', status: 'ISSUED' });
    expect(inv!.items.map((i) => [i.kind, money(i.quantity), money(i.amount)])).toEqual([
      ['BASE', '1.00', '1999.00'],
      ['EXTRA_COMPANIES', '1.00', '399.00'],
    ]);
    expect(inv!.invoiceNumber).toMatch(/^RL\/\d{4}-\d{2}\/\d{5}$/);
    expect(Math.round((inv!.dueDate.getTime() - T0.getTime()) / DAY)).toBe(7);
    expect(inv!.buyerSnapshot).toMatchObject({ name: expect.stringContaining('Billing Partner'), gstin: '27AAAAA0000A1Z5' });
  });

  it('annual: 10 × monthly (2 months free), extras the same way', async () => {
    const f = await fixture({ plan: 'PARTNER_20', cycle: 'ANNUAL', companies: 22 });
    await runResellerBilling(T0, f.resellerId);
    const [inv] = await invoicesOf(f.resellerId);
    expect([money(inv!.baseAmount), money(inv!.extraAmount), money(inv!.subtotal), money(inv!.taxAmount), money(inv!.totalAmount)]).toEqual([
      '49990.00', '5980.00', '55970.00', '10074.60', '66044.60',
    ]);
    expect(inv!.extraCompanies).toBe(2);
    expect(inv!.periodEnd.getTime()).toBe(addMonths(inv!.periodStart, 12).getTime());
  });

  it('custom Enterprise pricing must respect the floor and applies to the next invoice', async () => {
    const f = await fixture({ plan: 'PARTNER_20', companies: 3 });
    await runResellerBilling(T0, f.resellerId);
    const low = await sa.patch(`/platform/reseller-billing/resellers/${f.resellerId}/licence`).send({ planCode: 'ENTERPRISE_PARTNER', customMonthlyPrice: '15000', customIncludedCompanies: 100 });
    expect(low.status).toBe(400);
    const ok = await sa.patch(`/platform/reseller-billing/resellers/${f.resellerId}/licence`).send({ planCode: 'ENTERPRISE_PARTNER', customMonthlyPrice: '25000', customIncludedCompanies: 100, reason: 'Signed 2-year deal' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ planCode: 'ENTERPRISE_PARTNER', includedCompanies: 100 });

    const [first] = await invoicesOf(f.resellerId);
    expect(money(first!.baseAmount)).toBe('4999.00'); // issued invoices never change
    const periodEnd = (await db.system((tx) => tx.resellerSubscription.findUniqueOrThrow({ where: { resellerId: f.resellerId } }))).currentPeriodEnd;
    await runResellerBilling(new Date(periodEnd.getTime() + 60_000), f.resellerId);
    const [, second] = await invoicesOf(f.resellerId);
    expect([second!.planName, money(second!.baseAmount), money(second!.taxAmount), money(second!.totalAmount), second!.includedCompanies]).toEqual([
      'Enterprise', '25000.00', '4500.00', '29500.00', 100,
    ]);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Billing run', () => {
  it('catches up missed periods and is safe to repeat', async () => {
    const start = addMonths(at(-3_600_000), -3);
    const f = await fixture({ plan: 'STARTER_PARTNER', companies: 1, start });
    expect(await runResellerBilling(T0, f.resellerId)).toMatchObject({ invoicesIssued: 4 });
    expect(await runResellerBilling(T0, f.resellerId)).toMatchObject({ invoicesIssued: 0 });
    expect(await runResellerBilling(T0)).not.toMatchObject({ skipped: true }); // the global run as well
    const invs = await invoicesOf(f.resellerId);
    expect(invs).toHaveLength(4);
    expect(new Set(invs.map((i) => i.invoiceNumber)).size).toBe(4);
    for (let i = 1; i < invs.length; i++) expect(invs[i]!.periodStart.getTime()).toBe(invs[i - 1]!.periodEnd.getTime());
    // Late invoices are never due in the past.
    expect(invs.every((i) => i.dueDate.getTime() >= T0.getTime() + 6 * DAY)).toBe(true);
  });

  it('a finished trial becomes a paid period and is invoiced', async () => {
    const f = await fixture({ plan: 'PARTNER_20', companies: 2, start: at(-14 * DAY), trialEndsAt: at(-3_600_000) });
    expect(await runResellerBilling(T0, f.resellerId)).toMatchObject({ trialsConverted: 1, invoicesIssued: 1 });
    const sub = await db.system((tx) => tx.resellerSubscription.findUniqueOrThrow({ where: { resellerId: f.resellerId } }));
    expect(sub.status).toBe('ACTIVE');
    expect(sub.currentPeriodStart.getTime()).toBe(at(-3_600_000).getTime());
    expect((await invoicesOf(f.resellerId))[0]!.periodStart.getTime()).toBe(at(-3_600_000).getTime());
  });

  it('cannot be started outside the server (tenant, reseller or platform mode)', async () => {
    const f = await fixture({ plan: 'STARTER_PARTNER', companies: 1 });
    const call = `SELECT app_private.reseller_billing_run()`;
    await expect(db.reseller(f.resellerUserId, (tx) => tx.$queryRawUnsafe(call))).rejects.toThrow(/BILLING_NOT_ALLOWED/);
    await expect(db.tenant(f.companyIds[0]!, (tx) => tx.$queryRawUnsafe(call))).rejects.toThrow(/BILLING_NOT_ALLOWED/);
    await expect(db.platform((tx) => tx.$queryRawUnsafe(call))).rejects.toThrow(/BILLING_NOT_ALLOWED/);
    expect((await support.post('/platform/reseller-billing/run').send({})).status).toBe(403);
    expect((await finance.post('/platform/reseller-billing/run').send({})).status).toBe(200);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Reminders → overdue → suspension → payment → reactivation', () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  let invoiceId: string;
  let due: Date;
  let ownerAuth: string;

  const notifications = (type: string) =>
    db.system((tx) => tx.resellerNotification.count({ where: { resellerId: f.resellerId, type } }));

  beforeAll(async () => {
    // A real partner company with an owner login, to check access through the API.
    const res = await sa.post('/platform/resellers').send({
      businessName: `Overdue Partners ${T0.getTime()}`, contactName: 'Ovi Due', email: `overdue.${T0.getTime()}@example.com`,
      password: 'Password#123', planCode: 'STARTER_PARTNER', startWithTrial: false,
    });
    expect(res.status).toBe(201);
    const authUserId = (await authAdmin().findUserIdByEmail(`overdue.${T0.getTime()}@example.com`))!;
    const p = await partner(authUserId);
    const c = await p.post('/companies').send({
      companyName: 'Overdue Builder', slug: `od-${(T0.getTime() % 1e6).toString(36)}`, ownerName: 'Od Owner',
      ownerEmail: `od.owner.${T0.getTime()}@example.com`, ownerPassword: 'Password#123',
    });
    expect(c.status).toBe(201);
    ownerAuth = (await authAdmin().findUserIdByEmail(`od.owner.${T0.getTime()}@example.com`))!;
    f = {
      resellerId: res.body.id,
      resellerUserId: (await db.system((tx) => tx.resellerUser.findUniqueOrThrow({ where: { authUserId } }))).id,
      authUserId,
      companyIds: [c.body.id],
    };
    // Licence started a moment ago.
    await db.system((tx) => tx.resellerSubscription.update({ where: { resellerId: f.resellerId }, data: { currentPeriodStart: at(-3_600_000), currentPeriodEnd: addMonths(at(-3_600_000), 1) } }));
    await runResellerBilling(T0, f.resellerId);
    const [inv] = await invoicesOf(f.resellerId);
    invoiceId = inv!.id;
    due = inv!.dueDate;
  });

  it('due-soon reminders on the configured days, never twice', async () => {
    expect(await notifications('INVOICE_ISSUED')).toBe(1);
    expect(await notifications('INVOICE_DUE_SOON')).toBe(1); // 7 days before (issue day)
    await runResellerBilling(T0, f.resellerId);
    expect(await notifications('INVOICE_DUE_SOON')).toBe(1);
    await runResellerBilling(new Date(due.getTime() - DAY), f.resellerId);
    await runResellerBilling(new Date(due.getTime() - DAY + 60_000), f.resellerId);
    expect(await notifications('INVOICE_DUE_SOON')).toBe(2);
  });

  it('after the due date: overdue, but the partner keeps working during the grace period', async () => {
    expect(await runResellerBilling(new Date(due.getTime() + 3_600_000), f.resellerId)).toMatchObject({ markedOverdue: 1, suspended: 0 });
    const [inv] = await invoicesOf(f.resellerId);
    expect(inv!.status).toBe('OVERDUE');
    expect((await db.system((tx) => tx.resellerSubscription.findUniqueOrThrow({ where: { resellerId: f.resellerId } }))).status).toBe('PAST_DUE');
    expect((await (await partner(f.authUserId)).get('/companies')).status).toBe(200);
    expect(await notifications('INVOICE_OVERDUE')).toBe(1);
  });

  it('after the grace period: automatic suspension; invoices stay readable', async () => {
    expect(await runResellerBilling(new Date(due.getTime() + 7 * DAY + 3_600_000), f.resellerId)).toMatchObject({ suspended: 1 });
    const r = await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: f.resellerId } }));
    expect([r.status, r.suspensionKind]).toEqual(['SUSPENDED', 'BILLING']);
    const p = await partner(f.authUserId);
    expect((await p.get('/companies')).status).toBe(403);
    const list = await p.get('/invoices');
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({ id: invoiceId, status: 'OVERDUE', amountDue: '2358.82' });
    expect((await p.get('/notifications')).body.data.some((n: { type: string }) => n.type === 'RESELLER_SUSPENDED')).toBe(true);
    // The builder is read-only.
    const owner = await clientFor((await db.system((tx) => tx.company.findUniqueOrThrow({ where: { id: f.companyIds[0]! } }))).slug, ownerAuth);
    expect((await owner.post('/projects').send({ projectName: 'X', projectCode: 'OD-1', projectType: 'OTHER' })).status).toBe(402);
    // Running again changes nothing.
    expect(await runResellerBilling(new Date(due.getTime() + 7 * DAY + 7_200_000), f.resellerId)).toMatchObject({ suspended: 0, invoicesIssued: 0 });
  });

  it('payments: validation, idempotency, no reused UTR, no overpayment', async () => {
    expect((await pay(sa, invoiceId, { amount: '1000', method: 'UPI', reference: 'UPI1111111', paidOn: today() }, null)).status).toBe(400);
    expect((await pay(sa, invoiceId, { amount: '10', method: 'CASH', reference: 'CASH000001', paidOn: today() })).status).toBe(400);
    const future = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
    const fut = await pay(sa, invoiceId, { amount: '10', method: 'UPI', reference: 'UPIFUTURE1', paidOn: future });
    expect(fut.body.error.code).toBe('PAYMENT_INVALID');

    const key = randomUUID();
    const first = await pay(finance, invoiceId, { amount: '1000.00', method: 'UPI', reference: 'UPI-2026-0001', paidOn: today(), notes: 'Part 1' }, key);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body).toMatchObject({ invoiceStatus: 'OVERDUE', amountPaid: 1000, reactivated: false, replay: false });
    const replay = await pay(finance, invoiceId, { amount: '1000.00', method: 'UPI', reference: 'UPI-2026-0001', paidOn: today() }, key);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ paymentId: first.body.paymentId, replay: true });
    expect((await pay(finance, invoiceId, { amount: '999.00', method: 'UPI', reference: 'UPI-2026-0001', paidOn: today() }, key)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await pay(finance, invoiceId, { amount: '5', method: 'BANK_TRANSFER', reference: 'upi-2026-0001', paidOn: today() })).body.error.code).toBe('PAYMENT_REFERENCE_USED');
    const over = await pay(finance, invoiceId, { amount: '1358.83', method: 'BANK_TRANSFER', reference: 'HDFCN52026000001', paidOn: today() });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OVERPAYMENT');
    expect(await db.system((tx) => tx.resellerPayment.count({ where: { invoiceId } }))).toBe(1);
  });

  it('nobody but platform finance can record a payment', async () => {
    expect((await pay(support, invoiceId, { amount: '1', method: 'UPI', reference: 'SUPPORT0001', paidOn: today() })).status).toBe(403);
    await expect(
      db.reseller(f.resellerUserId, (tx) =>
        tx.$queryRaw`SELECT app_private.reseller_record_payment(${invoiceId}::uuid, 1358.82, 'UPI'::"PaymentMethod", 'SELFPAY0001', current_date, ${randomUUID()}, null)`,
      ),
    ).rejects.toThrow(/BILLING_NOT_ALLOWED/);
    // Platform mode without a finance actor (e.g. a forged context) is refused as well.
    await expect(
      runWithScope({ brokerId: null, actorUserId: randomUUID() }, () =>
        db.platform((tx) => tx.$queryRaw`SELECT app_private.reseller_record_payment(${invoiceId}::uuid, 1358.82, 'UPI'::"PaymentMethod", 'FORGED00001', current_date, ${randomUUID()}, null)`),
      ),
    ).rejects.toThrow(/BILLING_NOT_ALLOWED/);
    expect((await (await partner(f.authUserId)).post(`/invoices/${invoiceId}/payments`).send({})).status).toBe(404);
  });

  it('paying the balance marks the invoice paid and reactivates the partner automatically', async () => {
    const res = await pay(finance, invoiceId, { amount: '1358.82', method: 'BANK_TRANSFER', reference: 'HDFCN52026000002', paidOn: today() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ invoiceStatus: 'PAID', reactivated: true });
    const r = await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: f.resellerId }, include: { subscription: true } }));
    expect([r.status, r.suspensionKind, r.subscription!.status]).toEqual(['ACTIVE', null, 'ACTIVE']);
    expect((await (await partner(f.authUserId)).get('/companies')).status).toBe(200);
    const detail = await sa.get(`/platform/reseller-billing/invoices/${invoiceId}`);
    expect(detail.body).toMatchObject({ status: 'PAID', amountDue: '0.00' });
    expect(detail.body.payments.map((p: { amount: string }) => p.amount)).toEqual(['1000.00', '1358.82']);
    expect((await pay(finance, invoiceId, { amount: '1', method: 'UPI', reference: 'AFTERPAID01', paidOn: today() })).body.error.code).toBe('PAYMENT_INVALID');
    expect((await sa.post(`/platform/reseller-billing/invoices/${invoiceId}/void`).send({ reason: 'Try to void a paid invoice' })).body.error.code).toBe('INVOICE_LOCKED');
  });
});

// ------------------------------------------------------------------------------------------------
describe('Void and manual suspension', () => {
  it('voids unpaid invoices only, and a void lifts a billing suspension', async () => {
    const f = await fixture({ plan: 'STARTER_PARTNER', companies: 1 });
    await runResellerBilling(T0, f.resellerId);
    const [inv] = await invoicesOf(f.resellerId);
    await runResellerBilling(new Date(inv!.dueDate.getTime() + 8 * DAY), f.resellerId);
    expect((await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: f.resellerId } }))).status).toBe('SUSPENDED');

    expect((await support.post(`/platform/reseller-billing/invoices/${inv!.id}/void`).send({ reason: 'Goodwill waiver' })).status).toBe(403);
    expect((await sa.post(`/platform/reseller-billing/invoices/${inv!.id}/void`).send({})).status).toBe(400);
    const v = await sa.post(`/platform/reseller-billing/invoices/${inv!.id}/void`).send({ reason: 'Goodwill waiver' });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body).toMatchObject({ invoiceStatus: 'VOID', reactivated: true });
    expect((await sa.post(`/platform/reseller-billing/invoices/${inv!.id}/void`).send({ reason: 'Again please' })).body.error.code).toBe('INVOICE_LOCKED');
    // The voided period stays used: no new invoice for it.
    expect(await runResellerBilling(new Date(), f.resellerId)).toMatchObject({ invoicesIssued: 0 });
  });

  it('a manual suspension is not lifted by paying; only "reactivate" lifts it', async () => {
    const f = await fixture({ plan: 'STARTER_PARTNER', companies: 1 });
    await runResellerBilling(T0, f.resellerId);
    const [inv] = await invoicesOf(f.resellerId);
    expect((await sa.post(`/platform/resellers/${f.resellerId}/suspend`).send({ reason: 'Misuse reported' })).status).toBe(200);
    const res = await pay(sa, inv!.id, { amount: money(inv!.totalAmount), method: 'UPI', reference: `MANUAL${seq}${Date.now()}`, paidOn: today() });
    expect(res.body).toMatchObject({ invoiceStatus: 'PAID', reactivated: false });
    expect((await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: f.resellerId } }))).status).toBe('SUSPENDED');
    expect((await sa.post(`/platform/resellers/${f.resellerId}/reactivate`).send({})).status).toBe(200);
    expect((await db.system((tx) => tx.reseller.findUniqueOrThrow({ where: { id: f.resellerId } }))).status).toBe('ACTIVE');
  });
});

// ------------------------------------------------------------------------------------------------
describe('Partner packages', () => {
  it('Super Admin creates and edits packages; the public page follows', async () => {
    const code = `PARTNER_10_${(T0.getTime() % 1e5).toString(36).toUpperCase()}`;
    const created = await sa.post('/platform/reseller-billing/plans').send({ code, name: 'Partner 10', includedCompanies: 10, monthlyPrice: '2999', extraCompanyPrice: '349', features: ['Own branding'] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ code, annualPrice: '29990.00', features: ['Own branding'] });
    expect((await sa.post('/platform/reseller-billing/plans').send({ code, name: 'Dup', includedCompanies: 1, monthlyPrice: '1', extraCompanyPrice: '0' })).status).toBe(409);
    expect((await sa.post('/platform/reseller-billing/plans').send({ code: 'bad code', name: 'x', includedCompanies: 1, monthlyPrice: '-1', extraCompanyPrice: '0' })).status).toBe(400);
    expect((await support.post('/platform/reseller-billing/plans').send({ code: 'SUPPORT_PLAN', name: 'x', includedCompanies: 1, monthlyPrice: '1', extraCompanyPrice: '0' })).status).toBe(403);

    const upd = await sa.patch(`/platform/reseller-billing/plans/${created.body.id}`).send({ monthlyPrice: '3199' });
    expect(upd.body).toMatchObject({ monthlyPrice: '3199.00', annualPrice: '31990.00' });
    const pub = await api().get('/api/v1/partners/plans').set('Host', ROOT);
    expect(pub.body.data.find((p: { code: string }) => p.code === code)).toMatchObject({ monthlyPrice: '3199.00' });
    await sa.patch(`/platform/reseller-billing/plans/${created.body.id}`).send({ status: 'INACTIVE' });
    expect((await api().get('/api/v1/partners/plans').set('Host', ROOT)).body.data.some((p: { code: string }) => p.code === code)).toBe(false);
  });

  it('billing settings are editable by finance and validated', async () => {
    expect((await finance.patch('/platform/reseller-billing/settings').send({ resellerGraceDays: -1 })).status).toBe(400);
    expect((await support.patch('/platform/reseller-billing/settings').send({ resellerGraceDays: 7 })).status).toBe(403);
    const ok = await finance.patch('/platform/reseller-billing/settings').send({ resellerWhatsappRate: '0.25', resellerSmsRate: '0.1500' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ resellerWhatsappRate: '0.25', resellerSmsRate: '0.1500', resellerGraceDays: 7, resellerPaymentTermsDays: 7 });
  });
});

// ------------------------------------------------------------------------------------------------
describe('WhatsApp / SMS usage', () => {
  it('is billed per message on the next invoice, once', async () => {
    await finance.patch('/platform/reseller-billing/settings').send({ resellerWhatsappRate: '0.25', resellerSmsRate: '0.1500' });
    const f = await fixture({ plan: 'STARTER_PARTNER', companies: 1 });
    await runResellerBilling(T0, f.resellerId);
    await recordMessageUsage(f.companyIds[0]!, 'WHATSAPP', 100, 'reminder batch');
    await recordMessageUsage(f.companyIds[0]!, 'SMS', 10);
    const sub = await db.system((tx) => tx.resellerSubscription.findUniqueOrThrow({ where: { resellerId: f.resellerId } }));
    await runResellerBilling(new Date(sub.currentPeriodEnd.getTime() + 60_000), f.resellerId);
    const [, second] = await invoicesOf(f.resellerId);
    expect(money(second!.usageAmount)).toBe('26.50');
    expect(second!.items.find((i) => i.kind === 'MESSAGE_USAGE')).toBeTruthy();
    expect(money(second!.subtotal)).toBe('2025.50');
    expect(await db.system((tx) => tx.messageUsage.count({ where: { resellerId: f.resellerId, invoiceId: second!.id } }))).toBe(2);
    // Billed usage is locked.
    await expect(db.system((tx) => tx.messageUsage.updateMany({ where: { resellerId: f.resellerId }, data: { quantity: 1 } }))).rejects.toThrow(/APPEND_ONLY/);
    // Only the server records usage.
    await expect(
      db.tenant(f.companyIds[0]!, (tx) => tx.$queryRaw`SELECT app_private.record_message_usage(${f.companyIds[0]!}::uuid, 'SMS'::"MessageChannel", 1)`),
    ).rejects.toThrow(/BILLING_NOT_ALLOWED/);
    await finance.patch('/platform/reseller-billing/settings').send({ resellerWhatsappRate: '0', resellerSmsRate: '0' });
  });
});

// ------------------------------------------------------------------------------------------------
describe('Builders provided by a reseller', () => {
  it('see "provided by" instead of the platform checkout', async () => {
    const res = await sa.post('/platform/resellers').send({
      businessName: `Provider ${T0.getTime()}`, contactName: 'Pro Vider', email: `provider.${T0.getTime()}@example.com`,
      password: 'Password#123', planCode: 'STARTER_PARTNER', startWithTrial: false,
    });
    const p = await partner((await authAdmin().findUserIdByEmail(`provider.${T0.getTime()}@example.com`))!);
    const slug = `pv-${(T0.getTime() % 1e6).toString(36)}`;
    expect((await p.post('/companies').send({ companyName: 'Provided Builder', slug, ownerName: 'Pv Owner', ownerEmail: `pv.owner.${T0.getTime()}@example.com`, ownerPassword: 'Password#123' })).status).toBe(201);
    const owner = await clientFor(slug, (await authAdmin().findUserIdByEmail(`pv.owner.${T0.getTime()}@example.com`))!);
    const me = await owner.get('/auth/me');
    expect(me.body.subscription).toMatchObject({ access: 'FULL', managedBy: { resellerName: `Provider ${T0.getTime()}` } });
    const checkout = await owner.post('/subscriptions/checkout').send({ planCode: 'BASIC', billingCycle: 'MONTHLY' });
    expect(checkout.status).toBe(409);
    expect(checkout.body.error.code).toBe('MANAGED_BY_RESELLER');
    expect(res.status).toBe(201);
  });
});
