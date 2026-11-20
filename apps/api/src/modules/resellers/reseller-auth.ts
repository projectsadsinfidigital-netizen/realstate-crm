/**
 * Sign-in for the reseller portal (partners.<root>).
 *
 *   1. verify the Supabase access token
 *   2. find the reseller user by the token's auth user id (database only – never the body)
 *   3. require an active account and a reseller that is not rejected / cancelled
 *   4. run the rest of the request with app.reseller_user_id = this user (RLS scope)
 *
 * PENDING resellers can sign in to follow their application (and upload KYC later);
 * SUSPENDED resellers keep read access to their licence and invoices. Routes that need more
 * use requireActiveReseller / requireResellerAdmin.
 */
import type { RequestHandler } from 'express';
import { db } from '../../shared/db.js';
import { AppError, forbidden, unauthorized } from '../../shared/errors.js';
import { runWithScope } from '../../shared/request-scope.js';
import type { ResellerActor } from '../../shared/context.js';
import { verifyAccessToken } from '../auth/token-verifier.js';

function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token.trim() : null;
}

export const authenticateReseller: RequestHandler = async (req, _res, next) => {
  if (req.tenant?.kind !== 'RESELLER') throw new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`);
  const token = bearer(req.get('authorization'));
  if (!token) throw unauthorized();
  const claims = await verifyAccessToken(token);
  req.auth = claims;

  const ru = await db.system((tx) =>
    tx.resellerUser.findUnique({
      where: { authUserId: claims.authUserId },
      include: { reseller: { select: { id: true, name: true, slug: true, status: true, ownerResellerUserId: true } } },
    }),
  );
  if (!ru) throw forbidden('Your account is not a partner account.', 'NOT_A_PARTNER');
  // A verified reseller domain only serves its own reseller (Phase 4 sets resellerId).
  if (req.tenant.resellerId && req.tenant.resellerId !== ru.resellerId) {
    throw forbidden('Your account does not belong to this partner.', 'NOT_A_PARTNER');
  }
  if (ru.status !== 'ACTIVE') throw forbidden('Your account is not active.', 'ACCOUNT_INACTIVE');
  if (ru.reseller.status === 'REJECTED' || ru.reseller.status === 'CANCELLED') {
    throw forbidden(
      ru.reseller.status === 'REJECTED' ? 'This partner application was not approved.' : 'This partner account is closed.',
      'RESELLER_CLOSED',
    );
  }

  const actor: ResellerActor = {
    resellerUserId: ru.id,
    resellerId: ru.resellerId,
    resellerName: ru.reseller.name,
    resellerSlug: ru.reseller.slug,
    resellerStatus: ru.reseller.status,
    role: ru.role,
    isOwner: ru.reseller.ownerResellerUserId === ru.id,
    email: ru.email,
    fullName: ru.fullName,
  };
  req.reseller = actor;
  runWithScope({ brokerId: null, resellerUserId: ru.id }, () => next());
};

export function resellerOf(req: Express.Request): ResellerActor {
  if (!req.reseller) throw new Error('authenticateReseller must run first');
  return req.reseller;
}

/** Only an ACTIVE reseller (not pending approval, not suspended). */
export const requireActiveReseller: RequestHandler = (req, _res, next) => {
  const r = resellerOf(req);
  if (r.resellerStatus !== 'ACTIVE') {
    throw new AppError(
      403,
      'RESELLER_NOT_ACTIVE',
      r.resellerStatus === 'PENDING'
        ? 'Your partner application is still being reviewed.'
        : 'Your partner account is suspended. Clear the pending invoice to continue.',
    );
  }
  next();
};

export const requireResellerAdmin: RequestHandler = (req, _res, next) => {
  if (resellerOf(req).role !== 'RESELLER_ADMIN') throw forbidden('Only a partner admin can do this.', 'RESELLER_ADMIN_ONLY');
  next();
};
