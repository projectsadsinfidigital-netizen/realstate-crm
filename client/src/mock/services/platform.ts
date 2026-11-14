/**
 * Owner console: the SaaS owner (you) onboards each company that buys a plan.
 * Creating a company makes an isolated CRM with its own admin login.
 */
import {
  BILLING_CYCLES,
  GST_PCT,
  indianMobileSchema,
  passwordSchema,
  PLAN_IDS,
  planById,
  planPrice,
  TRIAL_DAYS,
  type BillingCycle,
  type PlanId,
} from '@estatepro/shared';
import { z } from 'zod';
import { applyPct, toPctUnits } from '@/lib/money';
import { ApiError, createTenantDatabase, deleteTenantDatabase, DEMO_TENANT, mutate, nextCode, read, uid, withTenant } from '../db';
import { platformSession, registry, setPlatformSession, updateRegistry, type Enquiry, type Tenant } from '../platform-store';
import { runAs } from '../session';
import type { Database, Subscription } from '../types';
import { usage } from './billing';
import { publishCommissionConfig } from './commissions';
import { savePromotionRule } from './promotions';
import { validate } from './common';

// ---------------------------------------------------------------- owner auth
export function platformLogin(input: unknown) {
  const v = validate(z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email'), password: z.string().min(1, 'Password is required') }), input);
  const a = registry().admins.find((x) => x.email === v.email && x.password === v.password);
  if (!a) throw new ApiError(401, 'Invalid email or password.');
  setPlatformSession(a.email);
  return { email: a.email, name: a.name };
}

export function platformLogout() {
  setPlatformSession(null);
}

export function platformMe() {
  const email = platformSession();
  const a = email ? registry().admins.find((x) => x.email === email) : undefined;
  if (!a) throw new ApiError(401, 'Please sign in to the owner console.');
  return { email: a.email, name: a.name };
}

const requireOwner = () => platformMe();

// ---------------------------------------------------------------- public website enquiry ("Buy this plan")
const enquirySchema = z.object({
  name: z.string().trim().min(2, 'Your name is required').max(120),
  companyName: z.string().trim().min(2, 'Company name is required').max(160),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  mobile: indianMobileSchema,
  city: z.string().trim().max(80).optional(),
  plan: z.enum(PLAN_IDS),
  cycle: z.enum(BILLING_CYCLES),
  message: z.string().trim().max(1000).optional(),
});

export function submitEnquiry(input: unknown) {
  const v = validate(enquirySchema, input);
  return updateRegistry((r) => {
    const e: Enquiry = { id: uid(), ...v, city: v.city || undefined, message: v.message || undefined, status: 'NEW', createdAt: new Date().toISOString() };
    r.enquiries.unshift(e);
    return { id: e.id };
  });
}

export function listEnquiries() {
  requireOwner();
  return registry().enquiries;
}

export function setEnquiryStatus(id: string, status: Enquiry['status']) {
  requireOwner();
  return updateRegistry((r) => {
    const e = r.enquiries.find((x) => x.id === id);
    if (!e) throw new ApiError(404, 'Enquiry not found.');
    e.status = status;
    return e;
  });
}

// ---------------------------------------------------------------- companies
function summary(t: Tenant) {
  try {
    return withTenant(t.id, () => {
      const d = read();
      const admin = d.users.find((u) => u.role === 'SUPER_ADMIN');
      const lastLogin = d.users.map((u) => u.lastLoginAt ?? '').sort().pop() || undefined;
      const plan = planById(d.subscription.plan);
      const mrr = d.subscription.status === 'ACTIVE' && !d.subscription.cancelAtPeriodEnd ? Math.round(planPrice(plan.id, d.subscription.cycle) / (d.subscription.cycle === 'YEARLY' ? 12 : 1)) : 0;
      return { ...t, subscription: d.subscription, planName: plan.name, usage: usage(d), limits: plan.limits, adminEmail: admin?.email, lastLoginAt: lastLogin, mrrPaise: mrr, isDemo: t.id === DEMO_TENANT, missing: false };
    });
  } catch {
    return { ...t, subscription: undefined, planName: '—', usage: undefined, limits: undefined, adminEmail: undefined, lastLoginAt: undefined, mrrPaise: 0, isDemo: false, missing: true };
  }
}

export function listTenants() {
  requireOwner();
  const rows = registry().tenants.map(summary);
  const enquiries = registry().enquiries;
  return {
    tenants: rows,
    stats: {
      companies: rows.filter((r) => !r.isDemo).length,
      active: rows.filter((r) => !r.isDemo && r.status === 'ACTIVE' && r.subscription?.status !== 'CANCELLED').length,
      trials: rows.filter((r) => !r.isDemo && r.subscription?.status === 'TRIAL').length,
      mrrPaise: rows.filter((r) => !r.isDemo && r.status === 'ACTIVE').reduce((s, r) => s + r.mrrPaise, 0),
      newEnquiries: enquiries.filter((e) => e.status === 'NEW').length,
    },
  };
}

const addPeriod = (from: Date, cycle: BillingCycle) => {
  const d = new Date(from);
  if (cycle === 'YEARLY') d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d;
};

function addInvoice(d: Database, sub: Subscription, description: string, paymentReference: string) {
  const amount = planPrice(sub.plan, sub.cycle);
  const gst = applyPct(amount, toPctUnits(String(GST_PCT)));
  d.invoices.unshift({
    id: uid(),
    number: nextCode(d, 'INV', 5),
    plan: sub.plan,
    cycle: sub.cycle,
    description,
    periodStart: sub.currentPeriodStart,
    periodEnd: sub.currentPeriodEnd,
    amountPaise: amount,
    gstPaise: gst,
    totalPaise: amount + gst,
    issuedAt: new Date().toISOString(),
    status: 'PAID',
    paidAt: new Date().toISOString(),
    paymentReference,
  });
}

const tenantSchema = z.object({
  companyName: z.string().trim().min(2, 'Company name is required').max(160),
  ownerName: z.string().trim().min(2, 'Owner name is required').max(120),
  ownerEmail: z.string().trim().toLowerCase().email('Enter a valid email'),
  ownerMobile: indianMobileSchema,
  city: z.string().trim().max(80).optional(),
  plan: z.enum(PLAN_IDS),
  cycle: z.enum(BILLING_CYCLES),
  startAs: z.enum(['PAID', 'TRIAL']),
  paymentReference: z.string().trim().max(100).optional(),
  password: passwordSchema,
  withDefaults: z.boolean().default(true),
  notes: z.string().trim().max(1000).optional(),
  enquiryId: z.string().optional(),
});

function emailTaken(email: string) {
  return registry().tenants.some((t) => {
    try {
      return withTenant(t.id, () => read().users.some((u) => u.email === email));
    } catch {
      return false;
    }
  });
}

/**
 * Onboards a company: creates its own empty CRM, the owner's admin login, the subscription
 * (paid offline or as a free trial) and – optionally – default commission & promotion rules.
 */
export function createTenant(input: unknown) {
  requireOwner();
  const v = validate(tenantSchema, input);
  if (v.startAs === 'PAID' && !v.paymentReference) throw new ApiError(422, 'Enter the payment reference (UTR / cheque / gateway id).', { paymentReference: 'Required for a paid plan' });
  if (emailTaken(v.ownerEmail)) throw new ApiError(409, 'This email already has an EstatePro login.', { ownerEmail: 'Email already in use' });
  if (registry().tenants.some((t) => t.companyName.toLowerCase() === v.companyName.toLowerCase()))
    throw new ApiError(409, 'A company with this name already exists.', { companyName: 'Company already exists' });

  const id = uid();
  const adminId = uid();
  const start = new Date();
  const end = v.startAs === 'TRIAL' ? new Date(start.getTime() + TRIAL_DAYS * 86_400_000) : addPeriod(start, v.cycle);
  createTenantDatabase(id, (d) => {
    d.users.push({ id: adminId, email: v.ownerEmail, name: v.ownerName, role: 'SUPER_ADMIN', isActive: true, password: v.password });
    d.settings = { ...d.settings, companyName: v.companyName, companyPhone: v.ownerMobile, companyEmail: v.ownerEmail, companyAddress: v.city };
    d.subscription = {
      plan: v.plan,
      cycle: v.cycle,
      status: v.startAs === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
      startedAt: start.toISOString(),
      currentPeriodStart: start.toISOString(),
      currentPeriodEnd: end.toISOString(),
      trialEndsAt: v.startAs === 'TRIAL' ? end.toISOString() : undefined,
      cancelAtPeriodEnd: false,
    };
    if (v.startAs === 'PAID') addInvoice(d, d.subscription, `${planById(v.plan).name} plan · ${v.cycle.toLowerCase()} (first period)`, v.paymentReference!);
  });
  updateRegistry((r) => {
    r.tenants.push({ id, companyName: v.companyName, ownerName: v.ownerName, ownerEmail: v.ownerEmail, ownerMobile: v.ownerMobile, city: v.city || undefined, status: 'ACTIVE', createdAt: start.toISOString(), notes: v.notes || undefined, enquiryId: v.enquiryId });
    const e = v.enquiryId ? r.enquiries.find((x) => x.id === v.enquiryId) : undefined;
    if (e) ((e.status = 'CONVERTED'), (e.tenantId = id));
  });
  if (v.withDefaults)
    withTenant(id, () =>
      runAs(adminId, () => {
        publishCommissionConfig({
          name: 'Standard policy',
          base: 'VERIFIED_RECEIVED_AMOUNT',
          approvalRequired: true,
          uplineEnabled: true,
          uplineDepth: 2,
          requireApprovedBooking: true,
          requireKycVerified: true,
          requireActiveBroker: true,
          notes: 'Default policy created at onboarding – edit it under Commission Rules.',
          rates: [
            { level: 'P1', directPercent: '2', uplinePercent: '0' },
            { level: 'P2', directPercent: '2.5', uplinePercent: '0.5' },
            { level: 'P3', directPercent: '3', uplinePercent: '0.75' },
          ],
        });
        savePromotionRule({ targetLevel: 'P2', personalSalesTarget: '4000000', teamSalesTarget: '1500000', minTeamMembers: 2, minQualifyingTransactions: 5, requiresApproval: true, isActive: true });
        savePromotionRule({ targetLevel: 'P3', personalSalesTarget: '15000000', teamSalesTarget: '25000000', minTeamMembers: 3, minQualifyingTransactions: 14, requiresApproval: true, isActive: true });
      }),
    );
  return { id, loginEmail: v.ownerEmail, companyName: v.companyName };
}

export function setTenantStatus(id: string, status: Tenant['status']) {
  requireOwner();
  if (id === DEMO_TENANT && status === 'SUSPENDED') throw new ApiError(409, 'The demo company cannot be suspended.');
  return updateRegistry((r) => {
    const t = r.tenants.find((x) => x.id === id);
    if (!t) throw new ApiError(404, 'Company not found.');
    t.status = status;
    return t;
  });
}

/** Owner changes a company's plan, e.g. after receiving payment offline. */
export function setTenantPlan(id: string, input: unknown) {
  requireOwner();
  const v = validate(z.object({ plan: z.enum(PLAN_IDS), cycle: z.enum(BILLING_CYCLES), paymentReference: z.string().trim().max(100).optional() }), input);
  const sub = withTenant(id, () =>
    mutate((d) => {
      const start = new Date();
      d.subscription = {
        ...d.subscription,
        plan: v.plan as PlanId,
        cycle: v.cycle,
        status: 'ACTIVE',
        currentPeriodStart: start.toISOString(),
        currentPeriodEnd: addPeriod(start, v.cycle).toISOString(),
        trialEndsAt: undefined,
        cancelAtPeriodEnd: false,
      };
      addInvoice(d, d.subscription, `${planById(v.plan).name} plan · ${v.cycle.toLowerCase()} (set by EstatePro)`, v.paymentReference || 'Recorded by EstatePro');
      return d.subscription;
    }),
  );
  // The company's own "change my plan" request is now handled.
  updateRegistry((r) => r.enquiries.filter((e) => e.tenantId === id && e.status === 'NEW').forEach((e) => (e.status = 'CONVERTED')));
  return sub;
}

export function resetOwnerPassword(id: string, input: unknown) {
  requireOwner();
  const v = validate(z.object({ password: passwordSchema }), input);
  return withTenant(id, () =>
    mutate((d) => {
      const admin = d.users.find((u) => u.role === 'SUPER_ADMIN');
      if (!admin) throw new ApiError(404, 'Company admin not found.');
      admin.password = v.password;
      admin.isActive = true;
      return { email: admin.email };
    }),
  );
}

export function deleteTenant(id: string) {
  requireOwner();
  if (id === DEMO_TENANT) throw new ApiError(409, 'The demo company cannot be deleted.');
  deleteTenantDatabase(id);
  updateRegistry((r) => {
    r.tenants = r.tenants.filter((t) => t.id !== id);
  });
}
