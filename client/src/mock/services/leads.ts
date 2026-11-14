import {
  activitySchema,
  humanize,
  leadAssignSchema,
  leadConvertSchema,
  leadListQuerySchema,
  leadLostSchema,
  leadSchema,
  leadStageSchema,
  LEAD_SOURCES,
  LEAD_STAGES,
  type LeadInput,
  type LeadStage,
} from '@estatepro/shared';
import { toPaise } from '@/lib/money';
import { ApiError, audit, logActivity, mutate, nextCode, notify, now, read, uid } from '../db';
import { userIdForBroker } from '../engine';
import { canSeeCustomer, ctx, requirePerm, type Ctx } from '../session';
import type { Database, Lead } from '../types';
import { enforceLimit } from './billing';
import { createCustomer } from './customers';
import { localDay, lookups, matches, notFound, paginate, validate } from './common';

const CONTACT_TYPES = new Set(['CALL', 'WHATSAPP', 'EMAIL', 'MEETING']);

export function canSeeLead(c: Ctx, lead: Lead) {
  if (c.isAdmin) return true;
  if (c.broker) return lead.assignedBrokerId === c.broker.id || lead.createdById === c.user.id;
  return false;
}

/** The broker a broker/assistant's own records are credited to (assistants work for their sponsor). */
export function ownBrokerId(c: Ctx) {
  if (!c.broker) return undefined;
  return c.broker.role === 'ASSISTANT' ? (c.broker.sponsorId ?? c.broker.id) : c.broker.id;
}

/** Earliest open follow-up for a lead. */
function nextFollowUp(d: Database, leadId: string) {
  return d.tasks
    .filter((t) => t.leadId === leadId && t.status === 'OPEN')
    .map((t) => t.dueAt)
    .sort()[0];
}

function decorate(d: Database, lead: Lead) {
  const L = lookups(d);
  const next = nextFollowUp(d, lead.id);
  return {
    ...lead,
    brokerName: lead.assignedBrokerId ? L.broker.get(lead.assignedBrokerId)?.fullName : undefined,
    projectName: lead.interestedProjectId ? L.project.get(lead.interestedProjectId)?.name : undefined,
    nextFollowUpAt: next,
    followUpOverdue: !!next && next < now(),
    visitCount: d.siteVisits.filter((v) => v.leadId === lead.id && v.status === 'COMPLETED').length,
  };
}
export type LeadView = ReturnType<typeof decorate>;

/**
 * Inserts a lead inside an existing transaction. Shared by lead capture and referrals.
 * Duplicate prevention: one open lead per mobile number; existing customers are pointed out.
 */
export function insertLead(d: Database, c: Ctx, v: LeadInput, extra: Partial<Lead> = {}): Lead {
  enforceLimit(d, 'leads');
  const dup = d.leads.find((l) => l.mobile === v.mobile && l.stage !== 'LOST' && l.stage !== 'WON');
  if (dup) throw new ApiError(409, `An open lead with this mobile number already exists (${dup.code} · ${dup.fullName}).`, { mobile: `Already an open lead: ${dup.code}` });
  const existing = d.customers.find((cu) => cu.mobile === v.mobile);
  if (existing) throw new ApiError(409, `${existing.fullName} is already a registered customer (${existing.code}). Create a booking or follow-up for them instead.`, { mobile: `Existing customer ${existing.code}` });
  let assignedBrokerId = c.isAdmin ? v.assignedBrokerId : ownBrokerId(c);
  if (assignedBrokerId && !d.brokers.some((b) => b.id === assignedBrokerId && b.isActive))
    throw new ApiError(422, 'Assigned broker is not active.', { assignedBrokerId: 'Select an active broker' });
  if (v.interestedProjectId && !d.projects.some((p) => p.id === v.interestedProjectId)) throw new ApiError(422, 'Project not found.', { interestedProjectId: 'Unknown project' });
  const t = now();
  const lead: Lead = {
    id: uid(),
    code: nextCode(d, 'LEAD'),
    fullName: v.fullName,
    mobile: v.mobile,
    email: v.email,
    source: v.source,
    stage: 'NEW',
    temperature: v.temperature,
    budgetMinPaise: v.budgetMin ? toPaise(v.budgetMin) : undefined,
    budgetMaxPaise: v.budgetMax ? toPaise(v.budgetMax) : undefined,
    interestedProjectId: v.interestedProjectId,
    preferredLocation: v.preferredLocation,
    requirement: v.requirement,
    assignedBrokerId,
    createdById: c.user.id,
    createdAt: t,
    updatedAt: t,
    stageChangedAt: t,
    ...extra,
  };
  d.leads.push(lead);
  logActivity(d, c.actor, 'LEAD', lead.id, 'SYSTEM', `Lead captured from ${humanize(lead.source).toLowerCase()} by ${c.actor.name}.`);
  audit(d, c.actor, 'LEAD_CREATED', 'Lead', lead.id, `Lead ${lead.code} ${lead.fullName} (${humanize(lead.source)}).`);
  if (assignedBrokerId && c.isAdmin) {
    const uidB = userIdForBroker(d, assignedBrokerId);
    if (uidB) notify(d, uidB, 'New lead assigned', `${lead.fullName} (${humanize(lead.source)}) was assigned to you.`, `/leads/${lead.id}`);
  }
  if (!c.isAdmin) notify(d, 'ADMINS', 'New lead captured', `${lead.fullName} added by ${c.actor.name}.`, `/leads/${lead.id}`);
  return lead;
}

// ---------------------------------------------------------------- queries
export function listLeads(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'leads:read');
  const q = validate(leadListQuerySchema, query);
  const d = read();
  const rows = d.leads
    .filter((l) => canSeeLead(c, l))
    .filter((l) => (!q.stage || l.stage === q.stage) && (!q.source || l.source === q.source) && (!q.temperature || l.temperature === q.temperature))
    .filter((l) => !q.brokerId || (q.brokerId === 'none' ? !l.assignedBrokerId : l.assignedBrokerId === q.brokerId))
    .filter((l) => !q.openOnly || (l.stage !== 'WON' && l.stage !== 'LOST'))
    .filter((l) => matches(q.search, l.fullName, l.code, l.mobile, l.email, l.preferredLocation))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((l) => decorate(d, l));
  return paginate(rows, q.page, q.pageSize);
}

/** Kanban board: open stages in full, WON / LOST limited to the latest 15 each. */
export function leadPipeline(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'leads:read');
  const q = validate(leadListQuerySchema, query);
  const d = read();
  const visible = d.leads
    .filter((l) => canSeeLead(c, l))
    .filter((l) => (!q.source || l.source === q.source) && (!q.temperature || l.temperature === q.temperature))
    .filter((l) => !q.brokerId || (q.brokerId === 'none' ? !l.assignedBrokerId : l.assignedBrokerId === q.brokerId))
    .filter((l) => matches(q.search, l.fullName, l.code, l.mobile, l.email, l.preferredLocation));
  return LEAD_STAGES.map((stage) => {
    const all = visible.filter((l) => l.stage === stage).sort((a, b) => b.stageChangedAt.localeCompare(a.stageChangedAt));
    const shown = stage === 'WON' || stage === 'LOST' ? all.slice(0, 15) : all;
    return {
      stage,
      total: all.length,
      valuePaise: all.reduce((s, l) => s + (l.budgetMaxPaise ?? l.budgetMinPaise ?? 0), 0),
      leads: shown.map((l) => decorate(d, l)),
    };
  });
}

export function getLead(id: string) {
  const c = ctx();
  requirePerm(c, 'leads:read');
  const d = read();
  const L = lookups(d);
  const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
  if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to view this lead.');
  const userName = new Map(d.users.map((u) => [u.id, u.name]));
  const referral = lead.referralId ? d.referrals.find((r) => r.id === lead.referralId) : undefined;
  return {
    lead: decorate(d, lead),
    broker: lead.assignedBrokerId ? L.broker.get(lead.assignedBrokerId) : undefined,
    createdBy: userName.get(lead.createdById),
    customer: lead.convertedCustomerId ? L.customer.get(lead.convertedCustomerId) : undefined,
    activities: d.activities.filter((a) => a.entityType === 'LEAD' && a.entityId === id),
    tasks: d.tasks
      .filter((t) => t.leadId === id)
      .sort((a, b) => (a.status === b.status ? a.dueAt.localeCompare(b.dueAt) : a.status === 'OPEN' ? -1 : 1))
      .map((t) => ({ ...t, assigneeName: userName.get(t.assignedToUserId) })),
    visits: d.siteVisits
      .filter((v) => v.leadId === id)
      .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt))
      .map((v) => ({ ...v, projectName: L.project.get(v.projectId)?.name, brokerName: v.assignedBrokerId ? L.broker.get(v.assignedBrokerId)?.fullName : undefined })),
    referral,
  };
}

/** Option list for task / site-visit pickers. */
export function leadOptions() {
  const c = ctx();
  requirePerm(c, 'leads:read');
  return read()
    .leads.filter((l) => canSeeLead(c, l) && l.stage !== 'WON' && l.stage !== 'LOST')
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((l) => ({ id: l.id, label: `${l.fullName} · ${l.code}`, assignedBrokerId: l.assignedBrokerId, interestedProjectId: l.interestedProjectId }));
}

/** Activity timeline for a customer, including what happened while they were still a lead. */
export function customerTimeline(customerId: string) {
  const c = ctx();
  const d = read();
  const cu = d.customers.find((x) => x.id === customerId) ?? notFound('Customer');
  if (!canSeeCustomer(c, cu)) throw new ApiError(403, 'You are not authorised to view this customer.');
  const leadIds = new Set(d.leads.filter((l) => l.convertedCustomerId === customerId).map((l) => l.id));
  const userName = new Map(d.users.map((u) => [u.id, u.name]));
  return {
    activities: d.activities.filter((a) => (a.entityType === 'CUSTOMER' && a.entityId === customerId) || (a.entityType === 'LEAD' && leadIds.has(a.entityId))),
    tasks: d.tasks.filter((t) => t.customerId === customerId).map((t) => ({ ...t, assigneeName: userName.get(t.assignedToUserId) })),
    fromLead: d.leads.find((l) => l.convertedCustomerId === customerId),
  };
}

// ---------------------------------------------------------------- commands
export function createLead(input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(leadSchema, input);
  return mutate((d) => insertLead(d, c, v));
}

export function updateLead(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(leadSchema, input);
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
    if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to edit this lead.');
    const dup = d.leads.find((l) => l.id !== id && l.mobile === v.mobile && l.stage !== 'LOST' && l.stage !== 'WON');
    if (dup) throw new ApiError(409, `Mobile number belongs to open lead ${dup.code}.`, { mobile: 'Already an open lead' });
    Object.assign(lead, {
      fullName: v.fullName,
      mobile: v.mobile,
      email: v.email,
      source: v.source,
      temperature: v.temperature,
      budgetMinPaise: v.budgetMin ? toPaise(v.budgetMin) : undefined,
      budgetMaxPaise: v.budgetMax ? toPaise(v.budgetMax) : undefined,
      interestedProjectId: v.interestedProjectId,
      preferredLocation: v.preferredLocation,
      requirement: v.requirement,
      updatedAt: now(),
    });
    if (c.isAdmin && v.assignedBrokerId !== lead.assignedBrokerId) assign(d, c, lead, v.assignedBrokerId ?? null);
    audit(d, c.actor, 'LEAD_UPDATED', 'Lead', lead.id, `Updated lead ${lead.code}.`);
    return lead;
  });
}

function assign(d: Database, c: Ctx, lead: Lead, brokerId: string | null) {
  if (brokerId && !d.brokers.some((b) => b.id === brokerId && b.isActive)) throw new ApiError(422, 'Select an active broker.', { brokerId: 'Broker is not active' });
  const broker = brokerId ? d.brokers.find((b) => b.id === brokerId) : undefined;
  lead.assignedBrokerId = brokerId ?? undefined;
  lead.updatedAt = now();
  logActivity(d, c.actor, 'LEAD', lead.id, 'SYSTEM', broker ? `Assigned to ${broker.fullName}.` : 'Unassigned.');
  if (broker) {
    const u = userIdForBroker(d, broker.id);
    if (u) notify(d, u, 'Lead assigned to you', `${lead.fullName} (${lead.code}) – ${humanize(lead.stage).toLowerCase()} stage.`, `/leads/${lead.id}`);
    // Open follow-ups move with the lead.
    if (u) d.tasks.filter((t) => t.leadId === lead.id && t.status === 'OPEN').forEach((t) => (t.assignedToUserId = u));
  }
}

export function assignLead(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:assign');
  const v = validate(leadAssignSchema, input);
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
    assign(d, c, lead, v.brokerId);
    audit(d, c.actor, 'LEAD_ASSIGNED', 'Lead', lead.id, `Lead ${lead.code} assigned.`);
    return lead;
  });
}

export function bulkAssignLeads(ids: string[], brokerId: string | null) {
  const c = ctx();
  requirePerm(c, 'leads:assign');
  return mutate((d) => {
    let n = 0;
    for (const id of ids) {
      const lead = d.leads.find((l) => l.id === id);
      if (!lead || lead.stage === 'WON' || lead.stage === 'LOST') continue;
      assign(d, c, lead, brokerId);
      n++;
    }
    audit(d, c.actor, 'LEAD_ASSIGNED', 'Lead', undefined, `${n} lead(s) assigned in bulk.`);
    return { assigned: n };
  });
}

function setStage(d: Database, c: Ctx, lead: Lead, stage: LeadStage, note?: string) {
  if (lead.stage === stage) return;
  const from = lead.stage;
  lead.stage = stage;
  lead.stageChangedAt = now();
  lead.updatedAt = now();
  logActivity(d, c.actor, 'LEAD', lead.id, 'STAGE_CHANGE', `Stage moved from ${humanize(from)} to ${humanize(stage)}${note ? ` – ${note}` : ''}.`);
}

/** Exported for the site-visit service, which moves leads to SITE_VISIT. */
export const moveStageInTx = setStage;

export function moveLeadStage(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(leadStageSchema, input);
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
    if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to update this lead.');
    if (lead.stage === 'WON') throw new ApiError(409, 'This lead is already converted to a customer.');
    if (lead.stage === 'LOST') throw new ApiError(409, 'Reopen the lead before moving it.');
    setStage(d, c, lead, v.stage, v.note);
    return lead;
  });
}

export function markLeadLost(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(leadLostSchema, input);
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
    if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to update this lead.');
    if (lead.stage === 'WON') throw new ApiError(409, 'A converted lead cannot be marked lost.');
    setStage(d, c, lead, 'LOST', `${humanize(v.reason)}${v.remarks ? `: ${v.remarks}` : ''}`);
    lead.lostReason = v.reason;
    lead.lostRemarks = v.remarks;
    let cancelled = 0;
    for (const t of d.tasks) if (t.leadId === id && t.status === 'OPEN') ((t.status = 'CANCELLED'), cancelled++);
    for (const sv of d.siteVisits) if (sv.leadId === id && sv.status === 'SCHEDULED') ((sv.status = 'CANCELLED'), (sv.closedAt = now()), cancelled++);
    const ref = lead.referralId ? d.referrals.find((r) => r.id === lead.referralId) : undefined;
    if (ref && ref.status === 'PENDING') ((ref.status = 'LOST'), (ref.remarks = `Lead lost – ${humanize(v.reason).toLowerCase()}`));
    audit(d, c.actor, 'LEAD_LOST', 'Lead', lead.id, `Lead ${lead.code} lost: ${humanize(v.reason)}.`);
    return { lead, cancelled };
  });
}

export function reopenLead(id: string) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
    if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to update this lead.');
    if (lead.stage !== 'LOST') throw new ApiError(409, 'Only lost leads can be reopened.');
    const dup = d.leads.find((l) => l.id !== id && l.mobile === lead.mobile && l.stage !== 'LOST' && l.stage !== 'WON');
    if (dup) throw new ApiError(409, `Another open lead (${dup.code}) already has this mobile number.`);
    setStage(d, c, lead, 'CONTACTED', 'Reopened');
    lead.lostReason = undefined;
    lead.lostRemarks = undefined;
    const ref = lead.referralId ? d.referrals.find((r) => r.id === lead.referralId) : undefined;
    if (ref && ref.status === 'LOST' && !ref.bookingId) ((ref.status = 'PENDING'), (ref.remarks = undefined));
    return lead;
  });
}

/**
 * Converts a lead into a customer (or links it to an existing customer with the same mobile)
 * and closes it as WON. Bookings are then created from the customer as usual.
 */
export function convertLead(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  requirePerm(c, 'customers:write');
  const v = validate(leadConvertSchema, input);
  const d0 = read();
  const lead = d0.leads.find((l) => l.id === id) ?? notFound('Lead');
  if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to convert this lead.');
  if (lead.stage === 'WON') throw new ApiError(409, 'This lead is already converted.');
  if (lead.stage === 'LOST') throw new ApiError(409, 'Reopen the lead before converting it.');
  let customer = d0.customers.find((cu) => cu.mobile === lead.mobile);
  const linked = !!customer;
  if (!customer)
    customer = createCustomer({
      fullName: lead.fullName,
      mobile: lead.mobile,
      email: lead.email ?? '',
      address: v.address ?? '',
      panNumber: v.panNumber ?? '',
      assignedBrokerId: lead.assignedBrokerId ?? '',
      createPortalLogin: v.createPortalLogin ?? false,
    });
  const customerId = customer.id;
  return mutate((d) => {
    const l = d.leads.find((x) => x.id === id)!;
    setStage(d, c, l, 'WON', linked ? 'linked to existing customer' : 'converted to customer');
    l.convertedCustomerId = customerId;
    l.convertedAt = now();
    for (const t of d.tasks) if (t.leadId === id && t.status === 'OPEN') ((t.leadId = undefined), (t.customerId = customerId));
    const cu = d.customers.find((x) => x.id === customerId)!;
    logActivity(d, c.actor, 'CUSTOMER', customerId, 'SYSTEM', `Converted from lead ${l.code} (${humanize(l.source).toLowerCase()}).`);
    audit(d, c.actor, 'LEAD_CONVERTED', 'Lead', l.id, `Lead ${l.code} converted to customer ${cu.code}.`);
    return { lead: l, customer: cu, linked };
  });
}

export function logLeadActivity(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(activitySchema, input);
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === id) ?? notFound('Lead');
    if (!canSeeLead(c, lead)) throw new ApiError(403, 'You are not authorised to update this lead.');
    logActivity(d, c.actor, 'LEAD', id, v.type, v.summary);
    if (CONTACT_TYPES.has(v.type)) {
      lead.lastContactedAt = now();
      if (lead.stage === 'NEW') setStage(d, c, lead, 'CONTACTED', `first ${humanize(v.type).toLowerCase()}`);
    }
    lead.updatedAt = now();
    return lead;
  });
}

export function logCustomerActivity(customerId: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'customers:write');
  const v = validate(activitySchema, input);
  return mutate((d) => {
    const cu = d.customers.find((x) => x.id === customerId) ?? notFound('Customer');
    if (!canSeeCustomer(c, cu)) throw new ApiError(403, 'You are not authorised to update this customer.');
    logActivity(d, c.actor, 'CUSTOMER', customerId, v.type, v.summary);
  });
}

// ---------------------------------------------------------------- dashboard
export function crmSummary() {
  const c = ctx();
  requirePerm(c, 'leads:read');
  const d = read();
  const leads = d.leads.filter((l) => canSeeLead(c, l));
  const t = now();
  const today = localDay(t);
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const myTasks = d.tasks.filter((x) => x.status === 'OPEN' && (c.isAdmin || x.assignedToUserId === c.user.id));
  const visibleLeadIds = new Set(leads.map((l) => l.id));
  const visits = d.siteVisits.filter((v) => v.status === 'SCHEDULED' && (c.isAdmin || visibleLeadIds.has(v.leadId) || v.assignedBrokerId === c.broker?.id));
  const won30 = leads.filter((l) => l.stage === 'WON' && (l.convertedAt ?? '') >= monthAgo).length;
  const lost30 = leads.filter((l) => l.stage === 'LOST' && l.stageChangedAt >= monthAgo).length;
  const closed = leads.filter((l) => l.stage === 'WON' || l.stage === 'LOST');
  const L = lookups(d);
  return {
    byStage: LEAD_STAGES.map((s) => ({ stage: s, count: leads.filter((l) => l.stage === s).length })),
    bySource: LEAD_SOURCES.map((s) => ({ source: s, count: leads.filter((l) => l.source === s).length, won: leads.filter((l) => l.source === s && l.stage === 'WON').length })).filter((x) => x.count > 0),
    openLeads: leads.filter((l) => l.stage !== 'WON' && l.stage !== 'LOST').length,
    hotLeads: leads.filter((l) => l.temperature === 'HOT' && l.stage !== 'WON' && l.stage !== 'LOST').length,
    newThisWeek: leads.filter((l) => l.createdAt >= weekAgo).length,
    won30,
    lost30,
    conversionPct: closed.length ? Math.round((closed.filter((l) => l.stage === 'WON').length / closed.length) * 100) : 0,
    tasksOverdue: myTasks.filter((x) => x.dueAt < t).length,
    tasksToday: myTasks.filter((x) => localDay(x.dueAt) === today && x.dueAt >= t).length,
    visitsUpcoming: visits.filter((v) => v.scheduledAt >= t).length,
    nextVisits: visits
      .filter((v) => v.scheduledAt >= t)
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .slice(0, 4)
      .map((v) => ({ id: v.id, leadId: v.leadId, leadName: d.leads.find((l) => l.id === v.leadId)?.fullName ?? '', projectName: L.project.get(v.projectId)?.name ?? '', scheduledAt: v.scheduledAt })),
    dueTasks: myTasks
      .filter((x) => localDay(x.dueAt) <= today)
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
      .slice(0, 6)
      .map((x) => ({ ...x, leadName: x.leadId ? d.leads.find((l) => l.id === x.leadId)?.fullName : undefined, customerName: x.customerId ? L.customer.get(x.customerId)?.fullName : undefined })),
  };
}
