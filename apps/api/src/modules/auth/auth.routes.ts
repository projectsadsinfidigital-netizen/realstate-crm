/**
 * Authentication endpoints.
 *
 * Sign-up / sign-in / token refresh (with refresh-token rotation and reuse detection) and
 * sign-out are handled by Supabase Auth directly from the web app (supabase-js). This API
 * never sees passwords. It only verifies the access token on each request and answers
 * "who am I in this company?".
 *
 * Company self-registration (POST /auth/register) is part of Phase 2.
 */
import { Router } from 'express';
import type { MeResponse } from '@rems/shared-types';
import { authenticate } from '../../middleware/authenticate.js';
import { actorOf } from '../../shared/context.js';

export const authRouter = Router();

authRouter.get('/me', authenticate, (req, res) => {
  const actor = actorOf(req);
  const tenant = req.tenant!;
  const body: MeResponse = {
    user: { id: actor.userId, email: actor.email, fullName: actor.fullName, status: 'ACTIVE' },
    company: tenant.kind === 'COMPANY' ? tenant.company : null,
    // authenticate refuses the reseller host, so only these two contexts reach here.
    context: tenant.kind === 'COMPANY' ? 'COMPANY' : 'PLATFORM',
    roles: actor.roles,
    memberKind: actor.memberKind,
    isOwner: actor.isOwner,
    permissions: [...actor.permissions].sort(),
    subscription: req.subscription ?? null,
  };
  res.json(body);
});
