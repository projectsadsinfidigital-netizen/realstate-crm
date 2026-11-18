/**
 * Secure document management.
 *  - allowed types: PDF, JPEG, PNG, WEBP – checked by declared MIME *and* file signature (magic bytes)
 *  - max 10 MB per file; plan storage limit enforced
 *  - stored privately (local disk or private Supabase bucket) under <companyId>/…; never public
 *  - download = short-lived signed link (60 s) issued only after a permission check; every download audited
 *  - KYC documents (CUSTOMER_KYC) additionally need the kyc:read permission
 *  - "delete" archives; files are never destroyed by the application
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import {
  ALLOWED_UPLOAD_MIME,
  MAX_UPLOAD_BYTES,
  type DocumentCategory,
  type DocumentDto,
  type DocumentEntityType,
} from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest, forbidden, notFound } from '../../shared/errors.js';
import { storage } from '../../shared/storage.js';
import type { Actor } from '../../shared/context.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';

const CATEGORIES_BY_ENTITY: Record<DocumentEntityType, DocumentCategory[]> = {
  project: ['PROJECT', 'AGREEMENT', 'OTHER'],
  layout: ['LAYOUT_PLAN', 'OTHER'],
  property: ['PROPERTY', 'AGREEMENT', 'OWNERSHIP', 'OTHER'],
  customer: ['CUSTOMER_KYC', 'CUSTOMER_OTHER', 'AGREEMENT', 'OWNERSHIP', 'OTHER'],
};
const FK: Record<DocumentEntityType, 'projectId' | 'layoutId' | 'propertyId' | 'customerId'> = {
  project: 'projectId',
  layout: 'layoutId',
  property: 'propertyId',
  customer: 'customerId',
};
export const EXT: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/** Detects the real type from the first bytes – a renamed .exe will not pass as a PDF. */
export function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

async function assertEntity(tx: Tx, companyId: string, type: DocumentEntityType, id: string) {
  const where = { id, companyId };
  const count =
    type === 'project'
      ? await tx.project.count({ where })
      : type === 'layout'
        ? await tx.layout.count({ where })
        : type === 'property'
          ? await tx.property.count({ where })
          : await tx.customer.count({ where });
  if (!count) throw notFound(type[0]!.toUpperCase() + type.slice(1));
}

const canSeeKyc = (actor: Actor) => actor.permissions.has('kyc:read');

const include = { file: true } as const;
type Row = Prisma.DocumentGetPayload<{ include: typeof include }>;

function toDto(d: Row, uploaders: Map<string, string>): DocumentDto {
  return {
    id: d.id,
    title: d.title,
    category: d.category,
    originalName: d.file.originalName,
    mimeType: d.file.mimeType,
    sizeBytes: d.file.sizeBytes,
    uploadedByName: d.uploadedById ? (uploaders.get(d.uploadedById) ?? null) : null,
    archivedAt: d.archivedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  };
}

async function uploaderNames(tx: Tx, companyId: string, rows: Row[]) {
  const ids = [...new Set(rows.map((r) => r.uploadedById).filter((x): x is string => !!x))];
  const users = await tx.user.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

export interface UploadInput {
  entityType: DocumentEntityType;
  entityId: string;
  category: DocumentCategory;
  title: string;
  file: { buffer: Buffer; mimetype: string; originalname: string; size: number };
}

export async function uploadDocument(req: Request, companyId: string, actor: Actor, input: UploadInput) {
  if (!CATEGORIES_BY_ENTITY[input.entityType].includes(input.category)) {
    throw badRequest(`Category ${input.category} is not allowed for a ${input.entityType}.`);
  }
  if (input.category === 'CUSTOMER_KYC' && !canSeeKyc(actor)) throw forbidden('You are not allowed to handle KYC documents.');

  const { buffer, mimetype, originalname } = input.file;
  if (buffer.length === 0) throw badRequest('The file is empty.');
  if (buffer.length > MAX_UPLOAD_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', 'Files can be at most 10 MB.');
  if (!(ALLOWED_UPLOAD_MIME as readonly string[]).includes(mimetype)) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, JPEG, PNG and WEBP files are allowed.');
  }
  const actual = sniffMime(buffer);
  if (actual !== mimetype) throw new AppError(415, 'FILE_CONTENT_MISMATCH', 'The file content does not match its type.');

  const safeName = originalname.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || `document${EXT[mimetype]}`;

  // Validate everything before touching storage.
  await db.tenant(companyId, async (tx) => {
    await assertEntity(tx, companyId, input.entityType, input.entityId);
    await assertWithinLimit(tx, companyId, 'storageMb', buffer.length);
  });

  const objectKey = `${companyId}/${input.entityType}/${input.entityId}/${randomUUID()}${EXT[mimetype]}`;
  await storage.put(objectKey, buffer, mimetype);

  const doc = await db.tenant(companyId, async (tx) => {
    const file = await tx.file.create({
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
    const d = await tx.document.create({
      data: {
        companyId,
        fileId: file.id,
        category: input.category,
        title: input.title,
        [FK[input.entityType]]: input.entityId,
        uploadedById: actor.userId,
      },
      include,
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'DOCUMENT_UPLOADED',
      entityType: 'Document',
      entityId: d.id,
      metadata: { entityType: input.entityType, entityId: input.entityId, category: input.category, sizeBytes: buffer.length },
    });
    return toDto(d, new Map([[actor.userId, actor.fullName]]));
  });
  return doc;
}

export async function listDocuments(companyId: string, actor: Actor, entityType: DocumentEntityType, entityId: string) {
  return db.tenant(companyId, async (tx) => {
    await assertEntity(tx, companyId, entityType, entityId);
    const rows = await tx.document.findMany({
      where: {
        companyId,
        [FK[entityType]]: entityId,
        archivedAt: null,
        ...(canSeeKyc(actor) ? {} : { category: { not: 'CUSTOMER_KYC' } }),
      },
      include,
      orderBy: { createdAt: 'desc' },
    });
    const names = await uploaderNames(tx, companyId, rows);
    return rows.map((r) => toDto(r, names));
  });
}

async function loadAccessible(tx: Tx, companyId: string, actor: Actor, id: string) {
  const d = await tx.document.findFirst({ where: { id, companyId }, include });
  // KYC documents are invisible (404, not 403) to users without kyc:read.
  if (!d || (d.category === 'CUSTOMER_KYC' && !canSeeKyc(actor))) throw notFound('Document');
  return d;
}

/** Returns a 60-second download link and audits the access. */
export async function downloadLink(req: Request, companyId: string, actor: Actor, id: string) {
  const d = await db.tenant(companyId, async (tx) => {
    const doc = await loadAccessible(tx, companyId, actor, id);
    if (doc.archivedAt) throw notFound('Document');
    await writeAudit(tx, req, {
      companyId,
      action: 'DOCUMENT_DOWNLOADED',
      entityType: 'Document',
      entityId: id,
      metadata: { category: doc.category },
    });
    return doc;
  });
  const url = await storage.signedUrl(d.file.objectKey, d.file.originalName, 60);
  return { url, expiresInSeconds: 60, fileName: d.file.originalName, mimeType: d.file.mimeType };
}

export async function archiveDocument(req: Request, companyId: string, actor: Actor, id: string) {
  await db.tenant(companyId, async (tx) => {
    const d = await loadAccessible(tx, companyId, actor, id);
    if (d.archivedAt) return;
    await tx.document.update({ where: { id }, data: { archivedAt: new Date() } });
    await writeAudit(tx, req, { companyId, action: 'DOCUMENT_ARCHIVED', entityType: 'Document', entityId: id, metadata: { title: d.title } });
  });
}
