/**
 * multipart/form-data for single-file uploads, with per-route size limits and our error envelope.
 * Files stay in memory (limits are small) and are checked by content in buckets.checkUpload().
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import { AppError, badRequest } from './errors.js';
import { BUCKET_RULES, buckets, EXTENSION, verifyBucketToken, type BucketName } from './buckets.js';

export function singleFile(bucket: BucketName, field = 'file'): RequestHandler {
  const max = BUCKET_RULES[bucket].maxBytes;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: max, files: 1, fields: 10, fieldSize: 2000 } });
  return (req: Request, res: Response, next: NextFunction) =>
    upload.single(field)(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        next(
          err.code === 'LIMIT_FILE_SIZE'
            ? new AppError(413, 'FILE_TOO_LARGE', `Files can be at most ${Math.round(max / 1048576)} MB here.`)
            : badRequest(err.message),
        );
      } else if (err) next(err);
      else if (!req.file) next(badRequest(`Attach a file in the "${field}" field.`));
      else next();
    });
}

/**
 * Local driver only (development / tests; Supabase serves these itself):
 *   GET /bucket-files/:token                 private file for a valid, unexpired signed token
 *   GET /public-files/:bucket/<key>          files of PUBLIC buckets only
 */
export const bucketFilesRouter = Router();

bucketFilesRouter.get('/bucket-files/:token', async (req: Request, res: Response) => {
  if (env.STORAGE_DRIVER !== 'local') throw new AppError(404, 'NOT_FOUND', 'Link not found.');
  const t = verifyBucketToken(String(req.params.token));
  const body = await buckets.read(t.b, t.k).catch(() => {
    throw new AppError(404, 'NOT_FOUND', 'File not found.');
  });
  res.setHeader('Content-Type', t.m);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(t.n)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(body);
});

const TYPE_BY_EXT = Object.fromEntries(Object.entries(EXTENSION).map(([t, e]) => [e, t]));

bucketFilesRouter.get(/^\/public-files\/([a-z-]+)\/(.+)$/, async (req: Request, res: Response) => {
  const notFound = new AppError(404, 'NOT_FOUND', 'File not found.');
  if (env.STORAGE_DRIVER !== 'local') throw notFound;
  const bucket = (req.params as unknown as Record<string, string>)[0] as BucketName;
  const key = (req.params as unknown as Record<string, string>)[1]!;
  if (!(bucket in BUCKET_RULES) || !BUCKET_RULES[bucket].public) throw notFound;
  const type = TYPE_BY_EXT[key.slice(key.lastIndexOf('.'))];
  if (!type) throw notFound;
  const body = await buckets.read(bucket, key).catch(() => {
    throw notFound;
  });
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.send(body);
});
