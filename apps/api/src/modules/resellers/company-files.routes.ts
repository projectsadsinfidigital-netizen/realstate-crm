/**
 * Company host routes for files added in the reseller module.
 *
 *   /agency-documents         company papers (agreement with the partner, owner ID proofs) – private
 *     GET /                   settings:read
 *     POST /                  settings:manage   multipart: file, docType, title
 *     GET /:id/download       settings:read     60-second signed link
 *
 *   /property-media           public listing photos and brochures
 *     GET /?projectId=        inventory:read    (brokers: assigned projects only – RLS)
 *     POST /                  inventory:manage  multipart: file, projectId, propertyId?, kind, title?
 *     DELETE /:id             inventory:manage  archive (the file stays)
 */
import { Router, type Request, type Response } from 'express';
import { partnerDocumentUploadSchema, propertyMediaQuerySchema, propertyMediaUploadSchema, uuidParamSchema, type PropertyMediaDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { buckets, checkUpload, objectKey } from '../../shared/buckets.js';
import { parse } from '../../shared/validation.js';
import { singleFile } from '../../shared/upload.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { agencyDocDownload, listAgencyDocs, uploadAgencyDoc } from './files.service.js';

const asCompany = (req: Request) => <T>(fn: (tx: Tx) => Promise<T>) => db.tenant(companyOf(req).id, fn);

// ---------------------------------------------------------------- agency documents
export const agencyDocumentsRouter = Router();

agencyDocumentsRouter.get('/', requirePermission('settings:read'), async (req: Request, res: Response) => {
  res.json({ data: await listAgencyDocs(asCompany(req), companyOf(req).id) });
});

agencyDocumentsRouter.post('/', requirePermission('settings:manage'), singleFile('agency-documents'), async (req: Request, res: Response) => {
  const meta = parse(partnerDocumentUploadSchema, req.body);
  const actor = actorOf(req);
  const doc = await uploadAgencyDoc(req, asCompany(req), companyOf(req).id, req.file!, meta, {
    resellerId: null,
    userId: actor.userId,
    resellerUserId: null,
  });
  res.status(201).json(doc);
});

agencyDocumentsRouter.get('/:id/download', requirePermission('settings:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await agencyDocDownload(asCompany(req), companyOf(req).id, id));
});

// ---------------------------------------------------------------- property media
type MediaRow = Prisma.PropertyMediaGetPayload<object>;
const mediaDto = (m: MediaRow): PropertyMediaDto => ({
  id: m.id,
  projectId: m.projectId,
  propertyId: m.propertyId,
  kind: m.kind,
  title: m.title,
  url: buckets.publicUrl('property-media', m.objectKey),
  mimeType: m.mimeType,
  sizeBytes: m.sizeBytes,
  createdAt: m.createdAt.toISOString(),
});

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const BROCHURE_TYPES = ['application/pdf'] as const;
const MAX_MEDIA_PER_PROJECT = 200;

export const propertyMediaRouter = Router();

propertyMediaRouter.get('/', requirePermission('inventory:read'), async (req: Request, res: Response) => {
  const q = parse(propertyMediaQuerySchema, req.query);
  const companyId = companyOf(req).id;
  const rows = await db.tenant(companyId, (tx) =>
    tx.propertyMedia.findMany({
      where: { companyId, projectId: q.projectId, archivedAt: null, ...(q.propertyId ? { propertyId: q.propertyId } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
  );
  res.json({ data: rows.map(mediaDto) });
});

propertyMediaRouter.post('/', requirePermission('inventory:manage'), singleFile('property-media'), async (req: Request, res: Response) => {
  const meta = parse(propertyMediaUploadSchema, req.body);
  const companyId = companyOf(req).id;
  const f = checkUpload('property-media', req.file!, meta.kind === 'PHOTO' ? PHOTO_TYPES : BROCHURE_TYPES);
  if (meta.kind === 'PHOTO' && f.sizeBytes > 5 * 1024 * 1024) throw new AppError(413, 'FILE_TOO_LARGE', 'Photos can be at most 5 MB.');

  const pre = await db.tenant(companyId, async (tx) => ({
    project: await tx.project.count({ where: { id: meta.projectId, companyId } }),
    property: meta.propertyId ? await tx.property.count({ where: { id: meta.propertyId, companyId, projectId: meta.projectId } }) : 1,
    count: await tx.propertyMedia.count({ where: { companyId, projectId: meta.projectId, archivedAt: null } }),
  }));
  if (!pre.project) throw notFound('Project');
  if (!pre.property) throw notFound('Property');
  if (pre.count >= MAX_MEDIA_PER_PROJECT) throw new AppError(409, 'MEDIA_LIMIT', `A project can have at most ${MAX_MEDIA_PER_PROJECT} files.`);

  const key = objectKey(companyId, [meta.projectId], f.ext);
  await buckets.put('property-media', key, f.buffer, f.mimeType);
  try {
    const row = await db.tenant(companyId, async (tx) => {
      const m = await tx.propertyMedia.create({
        data: {
          companyId, projectId: meta.projectId, propertyId: meta.propertyId ?? null, kind: meta.kind, title: meta.title,
          bucket: 'property-media', objectKey: key, originalName: f.originalName, mimeType: f.mimeType, sizeBytes: f.sizeBytes,
          checksumSha256: f.checksum, sortOrder: pre.count, uploadedById: actorOf(req).userId,
        },
      });
      await writeAudit(tx, req, { companyId, action: 'PROPERTY_MEDIA_UPLOADED', entityType: 'PropertyMedia', entityId: m.id, metadata: { kind: meta.kind, projectId: meta.projectId } });
      return m;
    });
    res.status(201).json(mediaDto(row));
  } catch (err) {
    await buckets.remove('property-media', key);
    throw err;
  }
});

propertyMediaRouter.delete('/:id', requirePermission('inventory:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  await db.tenant(companyId, async (tx) => {
    const n = await tx.propertyMedia.updateMany({ where: { id, companyId, archivedAt: null }, data: { archivedAt: new Date() } });
    if (!n.count) throw notFound('File');
    await writeAudit(tx, req, { companyId, action: 'PROPERTY_MEDIA_ARCHIVED', entityType: 'PropertyMedia', entityId: id });
  });
  res.status(204).end();
});
