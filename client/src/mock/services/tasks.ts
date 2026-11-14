import { humanize, taskCompleteSchema, taskRescheduleSchema, taskSchema } from '@estatepro/shared';
import { z } from 'zod';
import { ApiError, audit, logActivity, mutate, notify, now, read, uid } from '../db';
import { userIdForBroker } from '../engine';
import { canSeeCustomer, ctx, requirePerm, type Ctx } from '../session';
import type { Database, Task } from '../types';
import { canSeeLead, moveStageInTx } from './leads';
import { localDay, lookups, matches, notFound, paginate, validate } from './common';

const CONTACT_TYPES = new Set(['CALL', 'WHATSAPP', 'EMAIL', 'MEETING']);

function canSeeTask(c: Ctx, t: Task) {
  return c.isAdmin || t.assignedToUserId === c.user.id || t.createdById === c.user.id;
}

const listQuery = z.object({
  view: z.enum(['overdue', 'today', 'upcoming', 'done', 'all']).default('today'),
  assignee: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

function bucket(t: Task, nowIso: string) {
  if (t.status !== 'OPEN') return 'done';
  if (t.dueAt < nowIso) return 'overdue';
  if (localDay(t.dueAt) === localDay(nowIso)) return 'today';
  return 'upcoming';
}

function decorate(d: Database, t: Task, nowIso: string) {
  const L = lookups(d);
  const lead = t.leadId ? d.leads.find((l) => l.id === t.leadId) : undefined;
  const customer = t.customerId ? L.customer.get(t.customerId) : undefined;
  return {
    ...t,
    bucket: bucket(t, nowIso),
    assigneeName: d.users.find((u) => u.id === t.assignedToUserId)?.name,
    relatedName: lead?.fullName ?? customer?.fullName,
    relatedMobile: lead?.mobile ?? customer?.mobile,
    relatedLink: lead ? `/leads/${lead.id}` : customer ? `/customers/${customer.id}` : undefined,
    relatedKind: lead ? 'Lead' : customer ? 'Customer' : undefined,
  };
}

export function listTasks(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'leads:read');
  const q = validate(listQuery, query);
  const d = read();
  const t = now();
  const mine = d.tasks.filter((x) => canSeeTask(c, x)).filter((x) => !q.assignee || x.assignedToUserId === q.assignee);
  const all = mine.map((x) => decorate(d, x, t)).filter((x) => matches(q.search, x.title, x.relatedName, x.notes));
  const counts = { overdue: 0, today: 0, upcoming: 0, done: 0, all: all.length };
  for (const x of all) counts[x.bucket as keyof typeof counts]++;
  const rows = all
    .filter((x) => q.view === 'all' || x.bucket === q.view)
    .sort((a, b) => (q.view === 'done' ? (b.completedAt ?? b.dueAt).localeCompare(a.completedAt ?? a.dueAt) : a.dueAt.localeCompare(b.dueAt)));
  return { ...paginate(rows, q.page, q.pageSize), counts };
}

/** People a follow-up can be assigned to. Brokers can only assign to themselves. */
export function assigneeOptions() {
  const c = ctx();
  const d = read();
  if (!c.isAdmin) return [{ id: c.user.id, label: `${c.user.name} (me)` }];
  return d.users
    .filter((u) => u.isActive && u.role !== 'CUSTOMER')
    .sort((a, b) => (a.role === 'SUPER_ADMIN' ? -1 : b.role === 'SUPER_ADMIN' ? 1 : a.name.localeCompare(b.name)))
    .map((u) => ({ id: u.id, label: u.id === c.user.id ? `${u.name} (me)` : `${u.name} · ${humanize(u.role)}` }));
}

export function createTask(input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(taskSchema, input);
  return mutate((d) => {
    let assignee = c.isAdmin ? v.assignedToUserId : c.user.id;
    if (v.leadId) {
      const lead = d.leads.find((l) => l.id === v.leadId) ?? notFound('Lead');
      if (!canSeeLead(c, lead)) throw new ApiError(403, 'You cannot add follow-ups to this lead.');
      if (lead.stage === 'WON' || lead.stage === 'LOST') throw new ApiError(409, 'This lead is closed. Reopen it or follow up with the customer instead.');
      if (!assignee && lead.assignedBrokerId) assignee = userIdForBroker(d, lead.assignedBrokerId);
    }
    if (v.customerId) {
      const cu = d.customers.find((x) => x.id === v.customerId) ?? notFound('Customer');
      if (!canSeeCustomer(c, cu)) throw new ApiError(403, 'You cannot add follow-ups for this customer.');
      if (!assignee && cu.assignedBrokerId) assignee = userIdForBroker(d, cu.assignedBrokerId);
    }
    assignee = assignee ?? c.user.id;
    if (!d.users.some((u) => u.id === assignee && u.isActive)) throw new ApiError(422, 'Assignee is not an active user.', { assignedToUserId: 'Select an active user' });
    const task: Task = {
      id: uid(),
      title: v.title,
      type: v.type,
      priority: v.priority,
      status: 'OPEN',
      dueAt: v.dueAt.toISOString(),
      leadId: v.leadId,
      customerId: v.customerId,
      assignedToUserId: assignee,
      notes: v.notes,
      createdById: c.user.id,
      createdAt: now(),
    };
    d.tasks.push(task);
    if (v.leadId) logActivity(d, c.actor, 'LEAD', v.leadId, 'TASK', `Follow-up scheduled: ${task.title} (${humanize(task.type).toLowerCase()}).`);
    if (v.customerId) logActivity(d, c.actor, 'CUSTOMER', v.customerId, 'TASK', `Follow-up scheduled: ${task.title}.`);
    if (assignee !== c.user.id) notify(d, assignee, 'Follow-up assigned to you', task.title, '/follow-ups');
    return task;
  });
}

export function completeTask(id: string, input: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(taskCompleteSchema, input);
  return mutate((d) => {
    const t = d.tasks.find((x) => x.id === id) ?? notFound('Follow-up');
    if (!canSeeTask(c, t)) throw new ApiError(403, 'You cannot update this follow-up.');
    if (t.status !== 'OPEN') throw new ApiError(409, 'This follow-up is already closed.');
    t.status = 'DONE';
    t.completedAt = now();
    t.outcome = v.outcome;
    const summary = `${humanize(t.type)} done: ${t.title}${v.outcome ? ` – ${v.outcome}` : ''}`;
    const type = CONTACT_TYPES.has(t.type) ? (t.type as 'CALL') : 'TASK';
    if (t.leadId) {
      logActivity(d, c.actor, 'LEAD', t.leadId, type, summary);
      const lead = d.leads.find((l) => l.id === t.leadId);
      if (lead && CONTACT_TYPES.has(t.type)) {
        lead.lastContactedAt = now();
        if (lead.stage === 'NEW') moveStageInTx(d, c, lead, 'CONTACTED', 'follow-up completed');
      }
    }
    if (t.customerId) logActivity(d, c.actor, 'CUSTOMER', t.customerId, type, summary);
    return t;
  });
}

export function cancelTask(id: string) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  return mutate((d) => {
    const t = d.tasks.find((x) => x.id === id) ?? notFound('Follow-up');
    if (!canSeeTask(c, t)) throw new ApiError(403, 'You cannot update this follow-up.');
    if (t.status !== 'OPEN') throw new ApiError(409, 'This follow-up is already closed.');
    t.status = 'CANCELLED';
    t.completedAt = now();
    return t;
  });
}

export function rescheduleTask(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(taskRescheduleSchema, input);
  return mutate((d) => {
    const t = d.tasks.find((x) => x.id === id) ?? notFound('Follow-up');
    if (!canSeeTask(c, t)) throw new ApiError(403, 'You cannot update this follow-up.');
    if (t.status !== 'OPEN') throw new ApiError(409, 'Only open follow-ups can be rescheduled.');
    t.dueAt = v.dueAt.toISOString();
    audit(d, c.actor, 'TASK_RESCHEDULED', 'Task', t.id, `Follow-up "${t.title}" moved to ${t.dueAt.slice(0, 16).replace('T', ' ')}.`);
    return t;
  });
}
