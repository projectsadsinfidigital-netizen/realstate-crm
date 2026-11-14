import { customerSchema, kycUpdateSchema } from '@estatepro/shared';
import { z } from 'zod';
import { ApiError, audit, isSeeding, mutate, nextCode, notify, now, read, uid } from '../db';
import { assertLoginEmailFree } from './identity';
import { bookingReceipts, reprocessBooking } from '../engine';
import { canSeeCustomer, ctx, requirePerm } from '../session';
import type { Customer, Database } from '../types';
import { lookups, matches, notFound, paginate, validate } from './common';

export function customerFinancials(d: Database, customerId: string) {
  const bookings = d.bookings.filter((b) => b.customerId === customerId);
  let paid = 0;
  let outstanding = 0;
  for (const b of bookings) {
    const r = bookingReceipts(d, b.id);
    paid += r.net;
    outstanding += r.outstanding;
  }
  const plots = d.plots.filter((p) => p.customerId === customerId);
  return { totalPaid: paid, outstanding, plotCount: plots.length, bookingCount: bookings.length };
}

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  search: z.string().optional(),
  kycStatus: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
  brokerId: z.string().optional(),
});

export function listCustomers(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'customers:read');
  const q = validate(listQuery, query);
  const d = read();
  const L = lookups(d);
  const rows = d.customers
    .filter((cu) => canSeeCustomer(c, cu))
    .filter((cu) => (!q.kycStatus || cu.kycStatus === q.kycStatus) && (!q.brokerId || cu.assignedBrokerId === q.brokerId))
    .filter((cu) => matches(q.search, cu.fullName, cu.code, cu.mobile, cu.email))
    .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt))
    .map((cu) => ({
      ...cu,
      brokerName: cu.assignedBrokerId ? L.broker.get(cu.assignedBrokerId)?.fullName : undefined,
      ...customerFinancials(d, cu.id),
    }));
  return paginate(rows, q.page, q.pageSize);
}

/** Small option list for pickers (booking form). */
export function customerOptions() {
  const c = ctx();
  const d = read();
  return d.customers.filter((cu) => canSeeCustomer(c, cu)).map((cu) => ({ id: cu.id, label: `${cu.fullName} · ${cu.code}`, kycStatus: cu.kycStatus }));
}

export function getCustomer(id: string) {
  const c = ctx();
  const d = read();
  const L = lookups(d);
  const customer = d.customers.find((x) => x.id === id) ?? notFound('Customer');
  if (!canSeeCustomer(c, customer)) throw new ApiError(403, 'You are not authorised to view this customer.');
  const bookings = d.bookings
    .filter((b) => b.customerId === id)
    .sort((a, b) => b.bookingDate.localeCompare(a.bookingDate))
    .map((b) => ({
      ...b,
      projectName: L.project.get(b.projectId)?.name,
      plotNumber: L.plot.get(b.plotId)?.plotNumber,
      brokerName: L.broker.get(b.brokerId)?.fullName,
      receipts: bookingReceipts(d, b.id),
    }));
  const transactions = d.transactions
    .filter((t) => t.customerId === id)
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
    .map((t) => ({ ...t, plotNumber: L.plot.get(t.plotId)?.plotNumber, projectName: L.project.get(t.projectId)?.name }));
  const plots = d.plots.filter((p) => p.customerId === id).map((p) => ({ ...p, projectName: L.project.get(p.projectId)?.name }));
  return {
    customer,
    broker: customer.assignedBrokerId ? L.broker.get(customer.assignedBrokerId) : undefined,
    financials: customerFinancials(d, id),
    bookings,
    transactions,
    plots,
    documents: d.documents.filter((x) => x.entityType === 'CUSTOMER' && x.entityId === id),
  };
}

export function createCustomer(input: unknown) {
  const c = ctx();
  requirePerm(c, 'customers:write');
  const v = validate(customerSchema, input);
  return mutate((d) => {
    // Duplicate registration prevention on normalised mobile number.
    const dup = d.customers.find((x) => x.mobile === v.mobile);
    if (dup) throw new ApiError(409, `A customer with this mobile number is already registered (${dup.code}).`, { mobile: 'Mobile number already registered' });
    if (v.email && d.customers.some((x) => x.email === v.email))
      throw new ApiError(409, 'A customer with this email already exists.', { email: 'Email already registered' });
    let assignedBrokerId = v.assignedBrokerId;
    if (c.broker) assignedBrokerId = c.broker.role === 'ASSISTANT' ? (c.broker.sponsorId ?? c.broker.id) : c.broker.id;
    if (assignedBrokerId && !d.brokers.some((b) => b.id === assignedBrokerId && b.isActive))
      throw new ApiError(422, 'Assigned broker is not active.', { assignedBrokerId: 'Select an active broker' });
    const cu: Customer = {
      id: uid(),
      code: nextCode(d, 'CUS'),
      fullName: v.fullName,
      mobile: v.mobile,
      email: v.email,
      address: v.address,
      panNumber: v.panNumber,
      kycStatus: 'PENDING',
      assignedBrokerId,
      registeredById: c.user.id,
      registeredAt: now(),
      hasPortalLogin: false,
    };
    d.customers.push(cu);
    if (v.createPortalLogin) {
      if (!v.email) throw new ApiError(422, 'An email is required to create a portal login.', { email: 'Required for portal login' });
      if (d.users.some((u) => u.email === v.email)) throw new ApiError(409, 'This email is already used by another login.', { email: 'Email already in use' });
      if (!isSeeding()) assertLoginEmailFree(v.email);
      d.users.push({ id: uid(), email: v.email, name: v.fullName, role: 'CUSTOMER', customerId: cu.id, isActive: true });
      cu.hasPortalLogin = true;
    }
    audit(d, c.actor, 'CUSTOMER_REGISTERED', 'Customer', cu.id, `Registered customer ${cu.fullName} (${cu.code}).`);
    if (!c.isAdmin) notify(d, 'ADMINS', 'New customer registered', `${cu.fullName} registered by ${c.user.name}. KYC pending.`, `/customers/${cu.id}`);
    return cu;
  });
}

export function updateCustomer(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'customers:write');
  const v = validate(customerSchema, input);
  return mutate((d) => {
    const cu = d.customers.find((x) => x.id === id) ?? notFound('Customer');
    if (!canSeeCustomer(c, cu)) throw new ApiError(403, 'You are not authorised to edit this customer.');
    const dup = d.customers.find((x) => x.id !== id && x.mobile === v.mobile);
    if (dup) throw new ApiError(409, `Mobile number already registered to ${dup.code}.`, { mobile: 'Mobile number already registered' });
    cu.fullName = v.fullName;
    cu.mobile = v.mobile;
    cu.email = v.email;
    cu.address = v.address;
    cu.panNumber = v.panNumber;
    if (c.isAdmin) cu.assignedBrokerId = v.assignedBrokerId;
    audit(d, c.actor, 'CUSTOMER_UPDATED', 'Customer', cu.id, `Updated customer ${cu.fullName}.`);
    return cu;
  });
}

export function updateKyc(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'customers:write');
  if (!c.isAdmin) throw new ApiError(403, 'Only administrators can verify KYC.');
  const v = validate(kycUpdateSchema, input);
  return mutate((d) => {
    const cu = d.customers.find((x) => x.id === id) ?? notFound('Customer');
    cu.kycStatus = v.kycStatus;
    audit(d, c.actor, 'KYC_UPDATED', 'Customer', cu.id, `KYC for ${cu.fullName} set to ${v.kycStatus}${v.remarks ? ` – ${v.remarks}` : ''}.`);
    let generated = 0;
    if (v.kycStatus === 'VERIFIED')
      for (const b of d.bookings.filter((x) => x.customerId === id)) generated += reprocessBooking(d, b.id, c.actor);
    return { customer: cu, commissionsGenerated: generated };
  });
}
