/**
 * Company lifecycle beyond activate/suspend/deactivate:
 *  - archive ("delete") / restore by the Super Admin – nothing is removed, ever
 *  - closure requests: the owner asks, the Super Admin approves (→ DEACTIVATED) or rejects
 */
import type { Request } from 'express';
import type { ClosureDecisionInput, ClosureRequestDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { notifyUsers } from '../../shared/notify.js';
import { writeAudit } from '../audit-logs/audit.service.js';

const requestInclude = {
  company: { select: { name: true, slug: true } },
  requestedBy: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.CompanyClosureRequestInclude;

type RequestRow = Prisma.CompanyClosureRequestGetPayload<{ include: typeof requestInclude }>;

export const toClosureDto = (r: RequestRow): ClosureRequestDto => ({
  id: r.id,
  companyId: r.companyId,
  companyName: r.company.name,
  companySlug: r.company.slug,
  status: r.status as ClosureRequestDto['status'],
  reason: r.reason,
  requestedBy: r.requestedBy,
  decidedByEmail: r.decidedByEmail,
  decisionNote: r.decisionNote,
  decidedAt: r.decidedAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

export async function latestClosureRequest(tx: Tx, companyId: string) {
  const r = await tx.companyClosureRequest.findFirst({ where: { companyId }, orderBy: { createdAt: 'desc' }, include: requestInclude });
  return r ? toClosureDto(r) : null;
}

// ------------------------------------------------------------------ archive / restore (Super Admin)

export async function archiveCompany(req: Request, tx: Tx, id: string, reason: string) {
  const company = await tx.company.findUnique({ where: { id } });
  if (!company) throw notFound('Company');
  if (company.status === 'ARCHIVED') throw new AppError(409, 'NO_CHANGE', 'The company is already deleted.');
  await tx.company.update({ where: { id }, data: { status: 'ARCHIVED', archivedAt: new Date(), archiveReason: reason } });
  // An open closure request is settled by the archive.
  await tx.companyClosureRequest.updateMany({
    where: { companyId: id, status: 'PENDING' },
    data: { status: 'APPROVED', decidedAt: new Date(), decidedByEmail: req.actor?.email ?? null, decisionNote: 'Company deleted by the platform.' },
  });
  await writeAudit(tx, req, {
    companyId: id,
    action: 'COMPANY_ARCHIVED',
    entityType: 'Company',
    entityId: id,
    isCrossTenant: true,
    metadata: { from: company.status, reason },
  });
}

/** Restores an archived company to ACTIVE. All its data is exactly as it was. */
export async function restoreCompany(req: Request, tx: Tx, id: string, reason: string) {
  const company = await tx.company.findUnique({ where: { id } });
  if (!company) throw notFound('Company');
  if (company.status !== 'ARCHIVED') throw new AppError(409, 'NOT_ARCHIVED', 'Only a deleted company can be restored.');
  await tx.company.update({ where: { id }, data: { status: 'ACTIVE', archivedAt: null, archiveReason: null } });
  await writeAudit(tx, req, {
    companyId: id,
    action: 'COMPANY_RESTORED',
    entityType: 'Company',
    entityId: id,
    isCrossTenant: true,
    metadata: { reason, archivedAt: company.archivedAt?.toISOString() ?? null, archiveReason: company.archiveReason },
  });
}

// ------------------------------------------------------------------ closure requests

/** Owner asks to close the company. One open request at a time. */
export async function requestClosure(req: Request, tx: Tx, companyId: string, userId: string, reason: string) {
  const open = await tx.companyClosureRequest.count({ where: { companyId, status: 'PENDING' } });
  if (open) throw new AppError(409, 'CLOSURE_ALREADY_REQUESTED', 'A request to close this company is already waiting for review.');
  const r = await tx.companyClosureRequest.create({ data: { companyId, requestedById: userId, reason } });
  await writeAudit(tx, req, { companyId, action: 'COMPANY_CLOSURE_REQUESTED', entityType: 'CompanyClosureRequest', entityId: r.id, metadata: { reason } });
}

/** Owner withdraws their open request. */
export async function cancelClosure(req: Request, tx: Tx, companyId: string) {
  const open = await tx.companyClosureRequest.findFirst({ where: { companyId, status: 'PENDING' } });
  if (!open) throw new AppError(409, 'NO_OPEN_REQUEST', 'There is no open request to cancel.');
  await tx.companyClosureRequest.update({ where: { id: open.id }, data: { status: 'CANCELLED', decidedAt: new Date(), decidedByEmail: req.actor?.email ?? null } });
  await writeAudit(tx, req, { companyId, action: 'COMPANY_CLOSURE_CANCELLED', entityType: 'CompanyClosureRequest', entityId: open.id });
}

export async function listClosureRequests(tx: Tx, status: string | undefined) {
  const rows = await tx.companyClosureRequest.findMany({
    where: status ? { status } : {},
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: requestInclude,
  });
  return rows.map(toClosureDto);
}

/** Super Admin decides. Approving deactivates the company (data kept; it can be deleted/archived later). */
export async function decideClosure(req: Request, tx: Tx, requestId: string, input: ClosureDecisionInput) {
  const r = await tx.companyClosureRequest.findUnique({ where: { id: requestId }, include: { company: true } });
  if (!r) throw notFound('Closure request');
  if (r.status !== 'PENDING') throw new AppError(409, 'ALREADY_DECIDED', 'This request has already been handled.');
  const approve = input.decision === 'APPROVE';
  await tx.companyClosureRequest.update({
    where: { id: r.id },
    data: { status: approve ? 'APPROVED' : 'REJECTED', decidedAt: new Date(), decidedByEmail: req.actor?.email ?? null, decisionNote: input.note || null },
  });
  if (approve && r.company.status !== 'DEACTIVATED' && r.company.status !== 'ARCHIVED') {
    await tx.company.update({ where: { id: r.companyId }, data: { status: 'DEACTIVATED' } });
  }
  if (!approve) {
    await notifyUsers(tx, r.companyId, [r.requestedById], {
      title: 'Closure request declined',
      message: input.note ?? 'Your request to close the company was declined.',
      type: 'COMPANY_CLOSURE',
      link: '/company',
    });
  }
  await writeAudit(tx, req, {
    companyId: r.companyId,
    action: approve ? 'COMPANY_CLOSURE_APPROVED' : 'COMPANY_CLOSURE_REJECTED',
    entityType: 'CompanyClosureRequest',
    entityId: r.id,
    isCrossTenant: true,
    metadata: { note: input.note ?? null, companyStatusBefore: r.company.status },
  });
}
