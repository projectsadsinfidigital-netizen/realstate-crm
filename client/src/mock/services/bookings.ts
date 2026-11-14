import { bookingCancelSchema, bookingDecisionSchema, bookingListQuerySchema, bookingSchema } from '@estatepro/shared';
import { formatINR, toPaise } from '@/lib/money';
import { ApiError, audit, mutate, nextCode, notify, now, read, uid } from '../db';
import { bookingReceipts, reprocessBooking, reverseForCancellation, syncPlotStatus, userIdForBroker } from '../engine';
import { canSeeCustomer, ctx, requirePerm } from '../session';
import type { Booking } from '../types';
import { lookups, matches, notFound, paginate, validate } from './common';
import { onBookingApproved, onBookingCancelled } from './referrals';

export function listBookings(query: unknown = {}) {
  const c = ctx();
  if (!c.customer) requirePerm(c, 'bookings:read');
  const q = validate(bookingListQuerySchema, query);
  const d = read();
  const L = lookups(d);
  const rows = d.bookings
    .filter((b) => {
      if (c.isAdmin) return true;
      if (c.customer) return b.customerId === c.customer.id;
      if (c.broker) return b.brokerId === c.broker.id || b.createdById === c.user.id;
      return false;
    })
    .filter((b) => (!q.status || b.status === q.status) && (!q.projectId || b.projectId === q.projectId))
    .map((b) => ({
      ...b,
      customerName: L.customer.get(b.customerId)?.fullName ?? '—',
      projectName: L.project.get(b.projectId)?.name ?? '—',
      plotNumber: L.plot.get(b.plotId)?.plotNumber ?? '—',
      brokerName: L.broker.get(b.brokerId)?.fullName ?? '—',
      receipts: bookingReceipts(d, b.id),
    }))
    .filter((b) => matches(q.search, b.code, b.customerName, b.projectName, b.plotNumber, b.brokerName))
    .sort((a, b) => b.bookingDate.localeCompare(a.bookingDate));
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0 } as Record<string, number>;
  rows.forEach((r) => (counts[r.status] += 1));
  return { ...paginate(rows, q.page, q.pageSize), counts };
}

export function getBooking(id: string) {
  const c = ctx();
  const d = read();
  const L = lookups(d);
  const b = d.bookings.find((x) => x.id === id) ?? notFound('Booking');
  const customer = L.customer.get(b.customerId)!;
  const allowed = c.isAdmin || (c.customer && c.customer.id === b.customerId) || (c.broker && (b.brokerId === c.broker.id || b.createdById === c.user.id));
  if (!allowed) throw new ApiError(403, 'You are not authorised to view this booking.');
  return {
    booking: b,
    customer,
    plot: L.plot.get(b.plotId)!,
    project: L.project.get(b.projectId)!,
    broker: L.broker.get(b.brokerId)!,
    receipts: bookingReceipts(d, b.id),
    transactions: d.transactions.filter((t) => t.bookingId === id).sort((a, x) => a.transactionDate.localeCompare(x.transactionDate)),
    commissions: c.isAdmin || c.broker
      ? d.commissions
          .filter((x) => x.bookingId === id && (c.isAdmin || x.beneficiaryBrokerId === c.broker?.id))
          .map((x) => ({ ...x, beneficiaryName: L.broker.get(x.beneficiaryBrokerId)?.fullName }))
      : [],
    activity: c.isAdmin ? d.auditLogs.filter((a) => a.entityId === id) : [],
  };
}

/**
 * Creates a booking and atomically places the plot on hold.
 * The plot must be AVAILABLE at commit time – this is what prevents double booking.
 */
export function createBooking(input: unknown) {
  const c = ctx();
  requirePerm(c, 'bookings:create');
  const v = validate(bookingSchema, input);
  return mutate((d) => {
    const plot = d.plots.find((p) => p.id === v.plotId) ?? notFound('Plot');
    const customer = d.customers.find((x) => x.id === v.customerId) ?? notFound('Customer');
    if (!canSeeCustomer(c, customer)) throw new ApiError(403, 'You can only book plots for your own customers.');
    const project = d.projects.find((p) => p.id === plot.projectId)!;
    if (project.status === 'ARCHIVED' || project.status === 'ON_HOLD')
      throw new ApiError(409, `Bookings are closed for ${project.name} (${project.status.toLowerCase().replace('_', ' ')}).`);
    if (plot.status !== 'AVAILABLE')
      throw new ApiError(409, `Plot ${plot.plotNumber} is ${plot.status.toLowerCase()} and cannot be booked.`, { plotId: 'Plot is no longer available' });
    if (d.bookings.some((b) => b.plotId === plot.id && (b.status === 'PENDING' || b.status === 'APPROVED')))
      throw new ApiError(409, 'This plot already has an active booking.');
    let brokerId = v.brokerId;
    if (c.broker) brokerId = c.broker.role === 'ASSISTANT' ? (c.broker.sponsorId ?? c.broker.id) : c.broker.id;
    brokerId = brokerId ?? customer.assignedBrokerId;
    if (!brokerId) throw new ApiError(422, 'Select the selling broker.', { brokerId: 'Selling broker is required' });
    const broker = d.brokers.find((b) => b.id === brokerId);
    if (!broker?.isActive) throw new ApiError(422, 'The selling broker is not active.', { brokerId: 'Select an active broker' });
    const amount = toPaise(v.bookingAmount);
    if (amount > plot.totalPricePaise)
      throw new ApiError(422, 'Booking amount cannot exceed the plot price.', { bookingAmount: `Max ${formatINR(plot.totalPricePaise)}` });

    const booking: Booking = {
      id: uid(),
      code: nextCode(d, 'BKG'),
      customerId: customer.id,
      projectId: plot.projectId,
      plotId: plot.id,
      brokerId,
      plotPricePaise: plot.totalPricePaise,
      bookingAmountPaise: amount,
      bookingDate: (v.bookingDate ?? new Date(now())).toISOString(),
      status: 'PENDING',
      remarks: v.remarks,
      createdById: c.user.id,
    };
    d.bookings.push(booking);
    Object.assign(plot, { status: 'BOOKED', customerId: customer.id, brokerId, bookingId: booking.id, bookingDate: booking.bookingDate, updatedAt: now() });
    if (!customer.assignedBrokerId) customer.assignedBrokerId = brokerId;
    audit(d, c.actor, 'BOOKING_CREATED', 'Booking', booking.id, `Booking ${booking.code}: plot ${plot.plotNumber} (${project.name}) for ${customer.fullName}.`);
    notify(d, 'ADMINS', 'Booking awaiting approval', `${booking.code} – plot ${plot.plotNumber}, ${project.name} for ${customer.fullName}.`, `/bookings/${booking.id}`);
    return booking;
  });
}

export function decideBooking(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'bookings:approve');
  const v = validate(bookingDecisionSchema, input);
  return mutate((d) => {
    const b = d.bookings.find((x) => x.id === id) ?? notFound('Booking');
    if (b.status !== 'PENDING') throw new ApiError(409, `Booking is already ${b.status.toLowerCase()}.`);
    if (v.decision === 'APPROVED' && d.bookings.some((x) => x.id !== id && x.plotId === b.plotId && x.status === 'APPROVED'))
      throw new ApiError(409, 'Another booking for this plot is already approved.');
    b.status = v.decision;
    b.decidedAt = now();
    b.decidedBy = c.actor.name;
    b.decisionRemarks = v.remarks;
    const plot = d.plots.find((p) => p.id === b.plotId)!;
    let generated = 0;
    if (v.decision === 'REJECTED') {
      Object.assign(plot, { status: 'AVAILABLE', customerId: undefined, brokerId: undefined, bookingId: undefined, bookingDate: undefined, updatedAt: now() });
    } else {
      generated = reprocessBooking(d, b.id, c.actor);
      syncPlotStatus(d, b);
      onBookingApproved(d, b, c.actor);
    }
    audit(d, c.actor, v.decision === 'APPROVED' ? 'BOOKING_APPROVED' : 'BOOKING_REJECTED', 'Booking', b.id, `${b.code} ${v.decision.toLowerCase()}${v.remarks ? ` – ${v.remarks}` : ''}.`, true);
    notify(d, userIdForBroker(d, b.brokerId), `Booking ${v.decision.toLowerCase()}`, `${b.code} for plot ${plot.plotNumber} was ${v.decision.toLowerCase()}.`, `/bookings/${b.id}`);
    return { booking: b, commissionsGenerated: generated };
  });
}

export function cancelBooking(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'bookings:approve');
  const v = validate(bookingCancelSchema, input);
  return mutate((d) => {
    const b = d.bookings.find((x) => x.id === id) ?? notFound('Booking');
    if (b.status === 'CANCELLED' || b.status === 'REJECTED') throw new ApiError(409, `Booking is already ${b.status.toLowerCase()}.`);
    b.status = 'CANCELLED';
    b.cancelledAt = now();
    b.cancelReason = v.reason;
    const plot = d.plots.find((p) => p.id === b.plotId)!;
    if (plot.bookingId === b.id)
      Object.assign(plot, { status: 'AVAILABLE', customerId: undefined, brokerId: undefined, bookingId: undefined, bookingDate: undefined, updatedAt: now() });
    reverseForCancellation(d, b, c.actor);
    onBookingCancelled(d, b, c.actor);
    const { net } = bookingReceipts(d, b.id);
    audit(d, c.actor, 'BOOKING_CANCELLED', 'Booking', b.id, `${b.code} cancelled – ${v.reason}. ${net > 0 ? `${formatINR(net)} received; record a refund entry.` : ''}`, true);
    return { booking: b, refundableAmountPaise: net };
  });
}
