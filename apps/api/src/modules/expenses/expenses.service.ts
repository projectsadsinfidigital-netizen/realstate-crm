/**
 * Expenses – money the company spends, optionally against a project.
 *  - numbered per company (EXP-0001 …), race-safe
 *  - editable while RECORDED (every change audited); never deleted – a wrong entry is voided with a reason
 *  - optional receipt (PDF / image), stored privately like documents, downloaded through a 60 s link
 *  - brokers never see expenses (no permission); project scope still applies through RLS on projects
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { z } from 'zod';
import {
  ALLOWED_UPLOAD_MIME,
  MAX_UPLOAD_BYTES,
  type ExpenseDto,
  type ExpenseInput,
  type expenseListQuerySchema,
  type updateExpenseSchema,
} from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { day, dec, nextCounter, pad, toDate } from '../../shared/counters.js';
import { diff } from '../../shared/history.js';
import { storage } from '../../shared/storage.js';
import type { Actor } from '../../shared/context.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';
import { EXT, sniffMime } from '../documents/documents.service.js';

const include = {
  project: { select: { projectName: true } },
  receiptFile: { select: { id: true, originalName: true } },
  createdBy: { select: { fullName: true } },
} as const;
type Row = Prisma.ExpenseGetPayload<{ include: typeof include }>;

const toDto = (e: Row): ExpenseDto => ({
  id: e.id,
  expenseNumber: e.expenseNumber,
  projectId: e.projectId,
  projectName: e.project?.projectName ?? null,
  category: e.category as ExpenseDto['category'],
  expenseDate: day(e.expenseDate)!,
  amount: dec(e.amount)!,
  paymentMethod: e.paymentMethod,
  paidTo: e.paidTo,
  referenceNumber: e.referenceNumber,
  description: e.description,
  status: e.status as ExpenseDto['status'],
  voidReason: e.voidReason,
  voidedAt: e.voidedAt?.toISOString() ?? null,
  receipt: e.receiptFile ? { fileId: e.receiptFile.id, name: e.receiptFile.originalName } : null,
  createdBy: e.createdBy?.fullName ?? null,
  createdAt: e.createdAt.toISOString(),
});

function buildWhere(companyId: string, q: z.infer<typeof expenseListQuerySchema>): Prisma.ExpenseWhereInput {
  return {
    companyId,
    ...(q.projectId === 'none' ? { projectId: null } : q.projectId ? { projectId: q.projectId } : {}),
    ...(q.category ? { category: q.category } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.from || q.to ? { expenseDate: { ...(q.from ? { gte: toDate(q.from)! } : {}), ...(q.to ? { lte: toDate(q.to)! } : {}) } } : {}),
    ...(q.search
      ? {
          OR: [
            { expenseNumber: { contains: q.search, mode: 'insensitive' } },
            { paidTo: { contains: q.search, mode: 'insensitive' } },
            { referenceNumber: { contains: q.search, mode: 'insensitive' } },
            { description: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

export async function listExpenses(companyId: string, q: z.infer<typeof expenseListQuerySchema>) {
  const where = buildWhere(companyId, q);
  return db.tenant(companyId, async (tx) => {
    const [rows, total, sum] = await Promise.all([
      tx.expense.findMany({ where, include, orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.expense.count({ where }),
      // Totals never include voided entries.
      tx.expense.aggregate({ where: { ...where, status: 'RECORDED' }, _sum: { amount: true } }),
    ]);
    return { data: rows.map(toDto), page: q.page, pageSize: q.pageSize, total, totalAmount: (sum._sum.amount ?? new Prisma.Decimal(0)).toFixed(2) };
  });
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export async function expensesCsv(companyId: string, q: z.infer<typeof expenseListQuerySchema>) {
  const rows = await db.tenant(companyId, (tx) =>
    tx.expense.findMany({ where: buildWhere(companyId, q), include, orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }], take: 20_000 }),
  );
  const header = ['Expense no.', 'Date', 'Project', 'Category', 'Paid to', 'Amount', 'Payment method', 'Reference', 'Description', 'Status', 'Void reason'];
  const lines = rows.map((e) =>
    [e.expenseNumber, day(e.expenseDate), e.project?.projectName ?? 'Company', e.category, e.paidTo, dec(e.amount), e.paymentMethod, e.referenceNumber, e.description, e.status, e.voidReason]
      .map(csvCell)
      .join(','),
  );
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

async function checkProject(tx: Tx, companyId: string, projectId: string | null | undefined) {
  if (!projectId) return;
  const p = await tx.project.findFirst({ where: { id: projectId, companyId } });
  if (!p) throw notFound('Project');
}

async function findExpense(tx: Tx, companyId: string, id: string) {
  const e = await tx.expense.findFirst({ where: { id, companyId }, include });
  if (!e) throw notFound('Expense');
  return e;
}

export async function getExpense(companyId: string, id: string) {
  return db.tenant(companyId, async (tx) => toDto(await findExpense(tx, companyId, id)));
}

export async function createExpense(req: Request, companyId: string, actor: Actor, input: ExpenseInput) {
  return db.tenant(companyId, async (tx) => {
    await checkProject(tx, companyId, input.projectId);
    const expenseNumber = `EXP-${pad(await nextCounter(tx, companyId, 'expense'))}`;
    const e = await tx.expense.create({
      data: {
        companyId,
        expenseNumber,
        projectId: input.projectId ?? null,
        category: input.category,
        expenseDate: toDate(input.expenseDate)!,
        amount: new Prisma.Decimal(input.amount),
        paymentMethod: input.paymentMethod,
        paidTo: input.paidTo,
        referenceNumber: input.referenceNumber,
        description: input.description,
        createdById: actor.userId,
      },
      include,
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'EXPENSE_RECORDED',
      entityType: 'Expense',
      entityId: e.id,
      metadata: { expenseNumber, amount: input.amount, category: input.category, projectId: input.projectId ?? null },
    });
    return toDto(e);
  });
}

export async function updateExpense(req: Request, companyId: string, id: string, input: z.infer<typeof updateExpenseSchema>) {
  return db.tenant(companyId, async (tx) => {
    const before = await findExpense(tx, companyId, id);
    if (before.status === 'VOID') throw new AppError(409, 'EXPENSE_VOID', 'A voided expense cannot be changed.');
    if (input.projectId !== undefined) await checkProject(tx, companyId, input.projectId);
    const data: Prisma.ExpenseUncheckedUpdateInput = {
      ...(input.projectId !== undefined ? { projectId: input.projectId ?? null } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.expenseDate ? { expenseDate: toDate(input.expenseDate)! } : {}),
      ...(input.amount ? { amount: new Prisma.Decimal(input.amount) } : {}),
      ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
      ...(input.paidTo ? { paidTo: input.paidTo } : {}),
      ...(input.referenceNumber !== undefined ? { referenceNumber: input.referenceNumber } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    };
    const e = await tx.expense.update({ where: { id }, data, include });
    await writeAudit(tx, req, {
      companyId,
      action: 'EXPENSE_UPDATED',
      entityType: 'Expense',
      entityId: id,
      metadata: JSON.parse(JSON.stringify(diff({ ...before, amount: before.amount.toFixed(2), expenseDate: day(before.expenseDate) }, input))),
    });
    return toDto(e);
  });
}

export async function voidExpense(req: Request, companyId: string, actor: Actor, id: string, reason: string) {
  return db.tenant(companyId, async (tx) => {
    const res = await tx.expense.updateMany({
      where: { id, companyId, status: 'RECORDED' },
      data: { status: 'VOID', voidReason: reason, voidedAt: new Date(), voidedById: actor.userId },
    });
    if (res.count === 0) {
      await findExpense(tx, companyId, id);
      throw new AppError(409, 'EXPENSE_VOID', 'This expense is already void.');
    }
    const e = await findExpense(tx, companyId, id);
    await writeAudit(tx, req, { companyId, action: 'EXPENSE_VOIDED', entityType: 'Expense', entityId: id, metadata: { reason, amount: e.amount.toFixed(2) } });
    return toDto(e);
  });
}

/** Attaches (or replaces) the receipt file. Same checks as documents: type by signature, 10 MB, storage limit. */
export async function attachReceipt(
  req: Request,
  companyId: string,
  actor: Actor,
  id: string,
  file: { buffer: Buffer; mimetype: string; originalname: string },
) {
  const { buffer, mimetype, originalname } = file;
  if (buffer.length === 0) throw badRequest('The file is empty.');
  if (buffer.length > MAX_UPLOAD_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', 'Files can be at most 10 MB.');
  if (!(ALLOWED_UPLOAD_MIME as readonly string[]).includes(mimetype)) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, JPEG, PNG and WEBP files are allowed.');
  }
  if (sniffMime(buffer) !== mimetype) throw new AppError(415, 'FILE_CONTENT_MISMATCH', 'The file content does not match its type.');

  await db.tenant(companyId, async (tx) => {
    const e = await findExpense(tx, companyId, id);
    if (e.status === 'VOID') throw new AppError(409, 'EXPENSE_VOID', 'A voided expense cannot be changed.');
    await assertWithinLimit(tx, companyId, 'storageMb', buffer.length);
  });

  const objectKey = `${companyId}/expense/${id}/${randomUUID()}${EXT[mimetype]}`;
  await storage.put(objectKey, buffer, mimetype);
  const safeName = originalname.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || `receipt${EXT[mimetype]}`;

  return db.tenant(companyId, async (tx) => {
    const f = await tx.file.create({
      data: {
        companyId,
        bucket: storage.bucket,
        objectKey,
        originalName: safeName,
        mimeType: mimetype,
        sizeBytes: buffer.length,
        checksumSha256: createHash('sha256').update(buffer).digest('hex'),
        uploadedById: actor.userId,
      },
    });
    const e = await tx.expense.update({ where: { id }, data: { receiptFileId: f.id }, include });
    await writeAudit(tx, req, { companyId, action: 'EXPENSE_RECEIPT_ATTACHED', entityType: 'Expense', entityId: id, metadata: { fileId: f.id, sizeBytes: buffer.length } });
    return toDto(e);
  });
}

export async function receiptLink(req: Request, companyId: string, id: string) {
  const file = await db.tenant(companyId, async (tx) => {
    const e = await tx.expense.findFirst({ where: { id, companyId }, include: { receiptFile: true } });
    if (!e?.receiptFile) throw notFound('Receipt');
    await writeAudit(tx, req, { companyId, action: 'EXPENSE_RECEIPT_DOWNLOADED', entityType: 'Expense', entityId: id });
    return e.receiptFile;
  });
  const url = await storage.signedUrl(file.objectKey, file.originalName, 60);
  return { url, expiresInSeconds: 60, fileName: file.originalName, mimeType: file.mimeType };
}
