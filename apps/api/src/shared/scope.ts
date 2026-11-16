import type { Request } from 'express';
import type { Prisma } from '../generated/prisma/client.js';
import type { Tx } from './db.js';
import { forbidden } from './errors.js';
import { currentBrokerId } from './request-scope.js';

/**
 * Data scope for "self" roles. Returns the broker profile id when the user is a broker
 * (self:broker) – their queries must be limited to their own records. null = no restriction.
 */
export async function brokerScope(tx: Tx, req: Request): Promise<string | null> {
  const actor = req.actor!;
  if (!actor.permissions.has('self:broker')) return null;
  const profile = await tx.brokerProfile.findFirst({ where: { userId: actor.userId, companyId: actor.companyId! }, select: { id: true } });
  if (!profile) throw forbidden('Your broker profile has not been set up yet.', 'NO_BROKER_PROFILE');
  return profile.id;
}

/*
 * Broker project assignments in list queries. RLS already hides unassigned projects, but it
 * still shows projects where the broker has an old booking (so history keeps working). Lists
 * a broker browses to sell from show assigned projects only.
 */
export function assignedProjectsWhere(): Prisma.ProjectWhereInput {
  const brokerId = currentBrokerId();
  return brokerId ? { brokers: { some: { brokerId } } } : {};
}

export function inAssignedProjects(): { project?: Prisma.ProjectWhereInput } {
  const brokerId = currentBrokerId();
  return brokerId ? { project: { brokers: { some: { brokerId } } } } : {};
}
