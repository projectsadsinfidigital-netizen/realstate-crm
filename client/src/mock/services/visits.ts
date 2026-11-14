import { humanize, SITE_VISIT_STATUSES, siteVisitOutcomeSchema, siteVisitSchema, taskRescheduleSchema, type LeadTemperature, type VisitInterest } from '@estatepro/shared';
import { z } from 'zod';
import { ApiError, audit, logActivity, mutate, nextCode, notify, now, read, uid } from '../db';
import { userIdForBroker } from '../engine';
import { ctx, requirePerm, type Ctx } from '../session';
import type { Database, SiteVisit } from '../types';
import { canSeeLead, moveStageInTx } from './leads';
import { localDay, lookups, matches, notFound, paginate, validate } from './common';

const TEMPERATURE_FOR: Record<VisitInterest, LeadTemperature> = {
  VERY_INTERESTED: 'HOT',
  INTERESTED: 'WARM',
  THINKING: 'WARM',
  NOT_INTERESTED: 'COLD',
};

function canSeeVisit(c: Ctx, d: Database, v: SiteVisit) {
  if (c.isAdmin) return true;
  if (c.broker && v.assignedBrokerId === c.broker.id) return true;
  const lead = d.leads.find((l) => l.id === v.leadId);
  return !!lead && canSeeLead(c, lead);
}

const listQuery = z.object({
  range: z.enum(['upcoming', 'today', 'past', 'all']).default('upcoming'),
  status: z.enum(SITE_VISIT_STATUSES).optional(),
  projectId: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export function listVisits(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'leads:read');
  const q = validate(listQuery, query);
  const d = read();
  const L = lookups(d);
  const t = now();
  const today = localDay(t);
  const visible = d.siteVisits.filter((v) => canSeeVisit(c, d, v));
  const rows = visible
    .filter((v) => {
      if (q.range === 'today') return localDay(v.scheduledAt) === today;
      if (q.range === 'upcoming') return v.status === 'SCHEDULED' && (v.scheduledAt >= t || localDay(v.scheduledAt) === today);
      if (q.range === 'past') return v.status !== 'SCHEDULED' || (v.scheduledAt < t && localDay(v.scheduledAt) !== today);
      return true;
    })
    .filter((v) => (!q.status || v.status === q.status) && (!q.projectId || v.projectId === q.projectId))
    .map((v) => {
      const lead = d.leads.find((l) => l.id === v.leadId);
      return {
        ...v,
        leadName: lead?.fullName ?? '—',
        leadMobile: lead?.mobile,
        leadCode: lead?.code,
        projectName: L.project.get(v.projectId)?.name ?? '—',
        projectLocation: L.project.get(v.projectId)?.location,
        brokerName: v.assignedBrokerId ? L.broker.get(v.assignedBrokerId)?.fullName : undefined,
        overdue: v.status === 'SCHEDULED' && v.scheduledAt < t && localDay(v.scheduledAt) !== today,
      };
    })
    .filter((v) => matches(q.search, v.leadName, v.code, v.projectName, v.leadMobile))
    .sort((a, b) => (q.range === 'past' ? b.scheduledAt.localeCompare(a.scheduledAt) : a.scheduledAt.localeCompare(b.scheduledAt)));
  const counts = {
    today: visible.filter((v) => localDay(v.scheduledAt) === today).length,
    upcoming: visible.filter((v) => v.status === 'SCHEDULED' && (v.scheduledAt >= t || localDay(v.scheduledAt) === today)).length,
    pendingOutcome: visible.filter((v) => v.status === 'SCHEDULED' && v.scheduledAt < t && localDay(v.scheduledAt) !== today).length,
    completed30: visible.filter((v) => v.status === 'COMPLETED' && (v.closedAt ?? '') >= new Date(Date.now() - 30 * 86_400_000).toISOString()).length,
  };
  return { ...paginate(rows, q.page, q.pageSize), counts };
}

export function scheduleVisit(input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(siteVisitSchema, input);
  return mutate((d) => {
    const lead = d.leads.find((l) => l.id === v.leadId) ?? notFound('Lead');
    if (!canSeeLead(c, lead)) throw new ApiError(403, 'You cannot schedule visits for this lead.');
    if (lead.stage === 'WON' || lead.stage === 'LOST') throw new ApiError(409, 'This lead is closed.');
    const project = d.projects.find((p) => p.id === v.projectId) ?? notFound('Project');
    if (project.status === 'ARCHIVED') throw new ApiError(409, `${project.name} is archived.`);
    if (v.pickupRequired && !v.pickupAddress) throw new ApiError(422, 'Enter the pickup address.', { pickupAddress: 'Pickup address is required' });
    const brokerId = c.isAdmin ? (v.assignedBrokerId ?? lead.assignedBrokerId) : (c.broker?.id ?? lead.assignedBrokerId);
    const clash = d.siteVisits.find((x) => x.leadId === lead.id && x.status === 'SCHEDULED');
    if (clash) throw new ApiError(409, `${lead.fullName} already has a visit scheduled (${clash.code}). Reschedule that one instead.`);
    const visit: SiteVisit = {
      id: uid(),
      code: nextCode(d, 'SV', 4),
      leadId: lead.id,
      projectId: project.id,
      scheduledAt: v.scheduledAt.toISOString(),
      status: 'SCHEDULED',
      assignedBrokerId: brokerId,
      pickupRequired: v.pickupRequired,
      pickupAddress: v.pickupRequired ? v.pickupAddress : undefined,
      notes: v.notes,
      createdById: c.user.id,
      createdAt: now(),
    };
    d.siteVisits.push(visit);
    if (lead.stage === 'NEW' || lead.stage === 'CONTACTED') moveStageInTx(d, c, lead, 'SITE_VISIT', `visit ${visit.code} scheduled`);
    if (!lead.interestedProjectId) lead.interestedProjectId = project.id;
    logActivity(d, c.actor, 'LEAD', lead.id, 'SITE_VISIT', `Site visit ${visit.code} scheduled at ${project.name}${v.pickupRequired ? ' (pickup arranged)' : ''}.`);
    if (brokerId) {
      const u = userIdForBroker(d, brokerId);
      if (u && u !== c.user.id) notify(d, u, 'Site visit scheduled', `${lead.fullName} – ${project.name}.`, '/site-visits');
    }
    audit(d, c.actor, 'SITE_VISIT_SCHEDULED', 'SiteVisit', visit.id, `${visit.code}: ${lead.fullName} at ${project.name}.`);
    return visit;
  });
}

export function rescheduleVisit(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(taskRescheduleSchema, input);
  return mutate((d) => {
    const visit = d.siteVisits.find((x) => x.id === id) ?? notFound('Site visit');
    if (!canSeeVisit(c, d, visit)) throw new ApiError(403, 'You cannot update this visit.');
    if (visit.status !== 'SCHEDULED') throw new ApiError(409, 'Only scheduled visits can be moved.');
    visit.scheduledAt = v.dueAt.toISOString();
    logActivity(d, c.actor, 'LEAD', visit.leadId, 'SITE_VISIT', `Site visit ${visit.code} rescheduled.`);
    return visit;
  });
}

export function recordVisitOutcome(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'leads:write');
  const v = validate(siteVisitOutcomeSchema, input);
  return mutate((d) => {
    const visit = d.siteVisits.find((x) => x.id === id) ?? notFound('Site visit');
    if (!canSeeVisit(c, d, visit)) throw new ApiError(403, 'You cannot update this visit.');
    if (visit.status !== 'SCHEDULED') throw new ApiError(409, `This visit is already ${humanize(visit.status).toLowerCase()}.`);
    if (v.status === 'COMPLETED' && visit.scheduledAt > now() && localDay(visit.scheduledAt) !== localDay(now()))
      throw new ApiError(409, 'A visit cannot be completed before its scheduled day.');
    Object.assign(visit, { status: v.status, interest: v.interest, feedback: v.feedback, plotsShown: v.plotsShown, closedAt: now() });
    const lead = d.leads.find((l) => l.id === visit.leadId);
    const project = d.projects.find((p) => p.id === visit.projectId);
    if (lead) {
      if (v.status === 'COMPLETED') {
        lead.lastContactedAt = now();
        if (v.interest) lead.temperature = TEMPERATURE_FOR[v.interest];
        if (lead.stage === 'NEW' || lead.stage === 'CONTACTED') moveStageInTx(d, c, lead, 'SITE_VISIT', 'visit completed');
        if (v.interest === 'VERY_INTERESTED' && lead.stage === 'SITE_VISIT') moveStageInTx(d, c, lead, 'NEGOTIATION', 'very interested after visit');
      }
      const detail =
        v.status === 'COMPLETED'
          ? `Visited ${project?.name}: ${humanize(v.interest!).toLowerCase()}${v.plotsShown ? `. Plots shown: ${v.plotsShown}` : ''}${v.feedback ? `. ${v.feedback}` : ''}`
          : `Site visit ${visit.code} ${v.status === 'NO_SHOW' ? 'missed (no show)' : 'cancelled'}${v.feedback ? ` – ${v.feedback}` : ''}`;
      logActivity(d, c.actor, 'LEAD', lead.id, 'SITE_VISIT', detail);
      lead.updatedAt = now();
    }
    return visit;
  });
}
