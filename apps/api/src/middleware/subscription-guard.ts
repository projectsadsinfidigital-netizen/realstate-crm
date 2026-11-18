import type { RequestHandler } from 'express';
import { AppError } from '../shared/errors.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** A lapsed company must still be able to pay / renew – or ask to close the company. */
const ALWAYS_ALLOWED = [/^\/subscriptions(\/|$)/, /^\/payments(\/|$)/, /^\/company\/closure-request(\/|$)/];

/**
 * Blocks writes for companies whose subscription is lapsed (READ_ONLY). Reads keep working
 * so a company never loses sight of its data. Runs after `authenticate`.
 */
export const subscriptionGuard: RequestHandler = (req, _res, next) => {
  if (req.tenant?.kind !== 'COMPANY') return next();
  if (READ_METHODS.has(req.method)) return next();
  if (req.subscription?.access === 'FULL') return next();
  if (ALWAYS_ALLOWED.some((re) => re.test(req.path))) return next();
  throw new AppError(
    402,
    'SUBSCRIPTION_INACTIVE',
    'Your subscription is not active. Records are read-only until it is renewed.',
  );
};
