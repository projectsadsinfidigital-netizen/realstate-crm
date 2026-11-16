import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { ApiErrorBody } from '@rems/shared-types';
import { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../shared/errors.js';
import { env } from '../config/env.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  const body: ApiErrorBody = {
    error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${req.path}`, requestId: req.requestId },
  };
  res.status(404).json(body);
};

function mapPrismaError(err: Prisma.PrismaClientKnownRequestError): AppError | null {
  switch (err.code) {
    case 'P2002':
      return new AppError(409, 'DUPLICATE', 'A record with the same unique value already exists.');
    case 'P2003':
      return new AppError(409, 'INVALID_REFERENCE', 'A referenced record does not exist or belongs to another company.');
    case 'P2025':
      return new AppError(404, 'NOT_FOUND', 'Record not found.');
    default:
      return null;
  }
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let appErr: AppError | null = null;

  if (err instanceof AppError) appErr = err;
  else if (err instanceof Prisma.PrismaClientKnownRequestError) appErr = mapPrismaError(err);
  else if (err?.type === 'entity.parse.failed') appErr = new AppError(400, 'INVALID_JSON', 'Malformed JSON body.');
  else if (err?.type === 'entity.too.large') appErr = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large.');

  if (!appErr) {
    // Unknown error: log it, never leak internals to the client.
    console.error(`[${req.requestId}] Unhandled error on ${req.method} ${req.originalUrl}`, err);
    appErr = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
  } else if (appErr.status >= 500) {
    console.error(`[${req.requestId}]`, err);
  }

  const body: ApiErrorBody = {
    error: {
      code: appErr.code,
      message: appErr.message,
      ...(appErr.details !== undefined ? { details: appErr.details } : {}),
      requestId: req.requestId,
    },
  };
  if (env.NODE_ENV === 'development' && appErr.status >= 500 && err instanceof Error) {
    (body.error as Record<string, unknown>).debug = err.message;
  }
  res.status(appErr.status).json(body);
};
