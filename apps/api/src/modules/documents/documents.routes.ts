import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES, documentListQuerySchema, uploadDocumentSchema, uuidParamSchema } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { AppError, badRequest } from '../../shared/errors.js';
import { localStorageAdapter, verifyFileToken } from '../../shared/storage.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './documents.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 },
});

/** multer errors → our error envelope. */
function single(field: string) {
  return (req: Request, res: Response, next: NextFunction) =>
    upload.single(field)(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        next(err.code === 'LIMIT_FILE_SIZE' ? new AppError(413, 'FILE_TOO_LARGE', 'Files can be at most 10 MB.') : badRequest(err.message));
      } else next(err);
    });
}

export const documentsRouter = Router();
documentsRouter.use(requireModule('documents'));

documentsRouter.get('/', requirePermission('documents:read'), async (req: Request, res: Response) => {
  const q = parse(documentListQuerySchema, req.query);
  res.json({ data: await service.listDocuments(companyOf(req).id, actorOf(req), q.entityType, q.entityId) });
});

/** multipart/form-data: file, entityType, entityId, category, title */
documentsRouter.post('/', requirePermission('documents:manage'), single('file'), async (req: Request, res: Response) => {
  if (!req.file) throw badRequest('Attach a file in the "file" field.');
  const meta = parse(uploadDocumentSchema, req.body);
  const doc = await service.uploadDocument(req, companyOf(req).id, actorOf(req), { ...meta, file: req.file });
  res.status(201).json(doc);
});

/** Returns a short-lived download link (the file itself is never public). */
documentsRouter.get('/:id', requirePermission('documents:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.downloadLink(req, companyOf(req).id, actorOf(req), id));
});

/** Archives the document (files are never destroyed). */
documentsRouter.delete('/:id', requirePermission('documents:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  await service.archiveDocument(req, companyOf(req).id, actorOf(req), id);
  res.status(204).end();
});

/**
 * GET /files/:token – serves a local-storage file for a valid, unexpired signed token.
 * No login needed (the token IS the permission, valid for 60 s); used only by the local driver.
 */
export const fileDownloadRouter = Router();

fileDownloadRouter.get('/:token', async (req: Request, res: Response) => {
  const { key, fileName } = verifyFileToken(String(req.params.token));
  const file = await db.system((tx) => tx.file.findFirst({ where: { objectKey: key } }));
  if (!file) throw new AppError(404, 'NOT_FOUND', 'File not found.');
  const body = await localStorageAdapter.read(key);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(body);
});
