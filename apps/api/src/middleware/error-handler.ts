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

/**
 * Business rules enforced by database triggers raise "CODE: message". These are expected
 * outcomes (409 / 403), not server errors – pass the code and message through.
 */
const DB_GUARD_CODES: Record<string, number> = {
  SELF_ROLE_CHANGE: 403,
  RESELLER_LOCKED: 403,
  RESELLER_ASSIGNMENT_LOCKED: 403,
  PARTNER_USER_LOCKED: 403,
  DOCUMENT_REVIEW_LOCKED: 403,
  DOMAIN_VERIFICATION_SERVER_ONLY: 403,
  APPEND_ONLY: 403,
  RESELLER_COMPANY_STATUS: 409,
  RESELLER_OWNER_PROTECTED: 409,
  RESELLER_NOT_ACTIVE: 409,
  RESELLER_LINK_LOCKED: 409,
  COMPANY_NOT_IN_RESELLER: 409,
  COMPANY_ARCHIVED: 409,
  TRIAL_COMPANY_LIMIT: 409,
  HOSTNAME_TAKEN: 409,
  DOMAIN_LOCKED: 409,
  INVOICE_LOCKED: 409,
  BILLING_NOT_ALLOWED: 403,
  PAYMENT_INVALID: 400,
  OVERPAYMENT: 409,
  PAYMENT_REFERENCE_USED: 409,
  IDEMPOTENCY_CONFLICT: 409,
};
const DB_GUARD_PATTERN = new RegExp(`\\b(${Object.keys(DB_GUARD_CODES).join('|')}): ([^\\n"]+)`);

function mapDbGuardError(err: unknown): AppError | null {
  const message = err instanceof Error ? err.message : '';
  const m = DB_GUARD_PATTERN.exec(message);
  if (!m) return null;
  return new AppError(DB_GUARD_CODES[m[1]!]!, m[1]!, m[2]!.trim().replace(/\.?$/, '.'));
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let appErr: AppError | null = null;

  if (err instanceof AppError) appErr = err;
  else if (err instanceof Error && /violates row-level security policy/.test(err.message)) {
    // The database refused the write for this tenant / role – never a server error.
    appErr = new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.');
  } else if ((appErr = mapDbGuardError(err))) {
    // mapped
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) appErr = mapPrismaError(err);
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
