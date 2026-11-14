import { projectSchema } from '@estatepro/shared';
import { ApiError, audit, mutate, nextCode, now, read, uid } from '../db';
import { ctx, requirePerm } from '../session';
import { bookingReceipts } from '../engine';
import type { Database, Project } from '../types';
import { notFound, validate } from './common';
import { enforceLimit } from './billing';

export function projectSummary(d: Database, projectId: string) {
  const plots = d.plots.filter((p) => p.projectId === projectId);
  const count = (s: string) => plots.filter((p) => p.status === s).length;
  const bookings = d.bookings.filter((b) => b.projectId === projectId && (b.status === 'APPROVED' || b.status === 'PENDING'));
  const salesValue = bookings.reduce((s, b) => s + b.plotPricePaise, 0);
  const received = bookings.reduce((s, b) => s + bookingReceipts(d, b.id).net, 0);
  return {
    totalPlots: plots.length,
    available: count('AVAILABLE'),
    booked: count('BOOKED'),
    sold: count('SOLD'),
    blocked: count('BLOCKED'),
    inventoryValue: plots.reduce((s, p) => s + p.totalPricePaise, 0),
    salesValue,
    received,
    outstanding: salesValue - received,
  };
}

export function listProjects(opts: { includeArchived?: boolean } = {}) {
  const c = ctx();
  requirePerm(c, 'projects:read');
  const d = read();
  return d.projects
    .filter((p) => opts.includeArchived || p.status !== 'ARCHIVED')
    .map((p) => ({ ...p, summary: projectSummary(d, p.id) }));
}

export function getProject(id: string) {
  const c = ctx();
  requirePerm(c, 'projects:read');
  const d = read();
  const project = d.projects.find((p) => p.id === id) ?? notFound('Project');
  return {
    project,
    summary: projectSummary(d, id),
    documents: d.documents.filter((x) => x.entityType === 'PROJECT' && x.entityId === id),
  };
}

export function createProject(input: unknown) {
  const c = ctx();
  requirePerm(c, 'projects:write');
  const v = validate(projectSchema, input);
  return mutate((d) => {
    enforceLimit(d, 'projects');
    if (d.projects.some((p) => p.name.toLowerCase() === v.name.toLowerCase()))
      throw new ApiError(409, 'A project with this name already exists.', { name: 'Project name must be unique' });
    const p: Project = {
      id: uid(),
      code: nextCode(d, 'PRJ', 3),
      name: v.name,
      location: v.location,
      description: v.description,
      totalLandAreaSqFt: Number(v.totalLandArea),
      status: v.status,
      layoutCols: 8,
      createdAt: now(),
    };
    d.projects.push(p);
    audit(d, c.actor, 'PROJECT_CREATED', 'Project', p.id, `Created project ${p.name} (${p.code}).`);
    return p;
  });
}

export function updateProject(id: string, input: unknown) {
  const c = ctx();
  requirePerm(c, 'projects:write');
  const v = validate(projectSchema, input);
  return mutate((d) => {
    const p = d.projects.find((x) => x.id === id) ?? notFound('Project');
    if (d.projects.some((x) => x.id !== id && x.name.toLowerCase() === v.name.toLowerCase()))
      throw new ApiError(409, 'A project with this name already exists.', { name: 'Project name must be unique' });
    Object.assign(p, {
      name: v.name,
      location: v.location,
      description: v.description,
      totalLandAreaSqFt: Number(v.totalLandArea),
      status: v.status,
      archivedAt: v.status === 'ARCHIVED' ? (p.archivedAt ?? now()) : undefined,
    });
    audit(d, c.actor, 'PROJECT_UPDATED', 'Project', p.id, `Updated project ${p.name}.`);
    return p;
  });
}

/** Soft delete. Blocked while the project has live bookings. */
export function archiveProject(id: string) {
  const c = ctx();
  requirePerm(c, 'projects:write');
  return mutate((d) => {
    const p = d.projects.find((x) => x.id === id) ?? notFound('Project');
    const live = d.bookings.some((b) => b.projectId === id && (b.status === 'PENDING' || b.status === 'APPROVED'));
    if (live) throw new ApiError(409, 'This project has active bookings and cannot be archived.');
    p.status = 'ARCHIVED';
    p.archivedAt = now();
    audit(d, c.actor, 'PROJECT_ARCHIVED', 'Project', p.id, `Archived project ${p.name}.`);
    return p;
  });
}
