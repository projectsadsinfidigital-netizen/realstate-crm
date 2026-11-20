/**
 * Steps 5–8 of the tenant workflow:
 *   5. verify the Supabase access token
 *   6. find the application user *inside the resolved tenant* (membership check)
 *   7. load the company's subscription and decide FULL / READ_ONLY access
 *   8. attach the trusted actor + permissions to the request
 *
 * Role rules applied here (defence in depth – the database holds the same facts):
 *   - the owner (companies.owner_user_id) always has every company permission
 *   - owner-only permissions (roles:manage) are dropped for everyone else, even if a
 *     role row says otherwise
 *   - a broker's requests run with a data scope that limits projects to their assignments
 */
import type { RequestHandler } from 'express';
import { OWNER_ONLY_PERMISSIONS, OWNER_PERMISSION_KEYS, type PermissionKey } from '@rems/shared-types';
import { db, type Tx } from '../shared/db.js';
import { cached } from '../shared/auth-cache.js';
import { AppError, forbidden, unauthorized } from '../shared/errors.js';
import { NO_BROKER_PROFILE, runWithScope } from '../shared/request-scope.js';
import { verifyAccessToken } from '../modules/auth/token-verifier.js';
import { summarize } from '../modules/subscriptions/access.js';
import { kindFromRoles } from '../modules/users/users.service.js';
import { getSettings } from '../shared/platform-settings.js';
import type { Actor } from '../shared/context.js';
import { resolvePartnerAccess } from '../modules/resellers/partner-access.js';

function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token.trim() : null;
}

const userWithRoles = {
  userRoles: {
    include: {
      role: { include: { permissions: { include: { permission: { select: { key: true, scope: true } } } } } },
    },
  },
  brokerProfile: { select: { id: true } },
} as const;

async function findUser(tx: Tx, companyId: string | null, authUserId: string) {
  return tx.user.findFirst({ where: { companyId, authUserId }, include: userWithRoles });
}

const ownerOnly = new Set<string>(OWNER_ONLY_PERMISSIONS);

export const authenticate: RequestHandler = async (req, _res, next) => {
  const tenant = req.tenant;
  if (!tenant) throw new Error('resolveTenant must run before authenticate');
  // The reseller portal has its own sign-in (authenticateReseller) – never platform or company access.
  if (tenant.kind === 'RESELLER') throw new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`);

  const token = bearer(req.get('authorization'));
  if (!token) throw unauthorized();
  const claims = await verifyAccessToken(token);
  req.auth = claims;

  const scope = tenant.kind === 'COMPANY' ? 'COMPANY' : 'PLATFORM';
  const companyId = tenant.kind === 'COMPANY' ? tenant.company.id : null;

  const { user, subscription, ownerUserId, reseller } = await cached(
    `actor:${companyId ?? 'platform'}:${claims.authUserId}`,
    () =>
      tenant.kind === 'COMPANY'
        ? db.system(async (tx) => ({
            // Membership lookup by (company, auth user) – same filter as before, plus the company's
            // reseller status (a company managed by a suspended reseller is read-only).
            user: await findUser(tx, companyId, claims.authUserId),
            subscription: await tx.subscription.findFirst({
              where: { companyId: tenant.company.id },
              orderBy: { createdAt: 'desc' },
              include: { plan: { select: { code: true, name: true } } },
            }),
            ownerUserId:
              (await tx.company.findUnique({ where: { id: tenant.company.id }, select: { ownerUserId: true } }))
                ?.ownerUserId ?? null,
            reseller:
              (
                await tx.resellerAgency.findFirst({
                  where: { companyId: tenant.company.id, detachedAt: null },
                  select: {
                    reseller: {
                      select: {
                        status: true,
                        name: true,
                        email: true,
                        phone: true,
                        branding: { select: { displayName: true, supportEmail: true, supportPhone: true, supportWhatsapp: true } },
                      },
                    },
                  },
                })
              )?.reseller ?? null,
          }))
        : db.system(async (tx) => ({
            user: await findUser(tx, null, claims.authUserId),
            subscription: null,
            ownerUserId: null,
            reseller: null,
          })),
  );

  // Reseller users inside one of their companies (never cached: access is re-checked every request,
  // and RLS re-checks it on every query).
  if (tenant.kind === 'COMPANY' && (!user || user.resellerUserId)) {
    const partner = await resolvePartnerAccess(req, tenant.company.id, claims.authUserId);
    if (partner) {
      req.actor = partner.actor;
      req.subscription = companyAccess(subscription, reseller, (await getSettings()).graceDays);
      return runWithScope({ brokerId: null, actorUserId: partner.actor.userId, resellerUserId: partner.resellerUserId }, () =>
        next(),
      );
    }
  }

  if (!user || user.resellerUserId) {
    throw forbidden(
      tenant.kind === 'COMPANY'
        ? 'Your account does not have access to this company.'
        : 'Your account is not a platform administrator.',
      'NOT_A_MEMBER',
    );
  }
  if (user.status !== 'ACTIVE') throw forbidden('Your account is not active.', 'ACCOUNT_INACTIVE');

  // Only permissions of the matching scope count, so a misconfigured role can never
  // give a company user platform powers (or the reverse).
  const isOwner = tenant.kind === 'COMPANY' && ownerUserId === user.id;
  const permissions = new Set<PermissionKey>();
  const roles: Actor['roles'] = [];
  for (const ur of user.userRoles) {
    if (ur.role.scope !== scope) continue;
    roles.push({ key: ur.role.key, name: ur.role.name });
    for (const rp of ur.role.permissions) {
      if (rp.permission.scope !== scope) continue;
      if (!isOwner && ownerOnly.has(rp.permission.key)) continue;
      permissions.add(rp.permission.key as PermissionKey);
    }
  }
  if (isOwner) for (const k of OWNER_PERMISSION_KEYS) permissions.add(k);

  const memberKind = tenant.kind === 'COMPANY' ? kindFromRoles(roles.map((r) => r.key), isOwner) : null;
  const isBroker = tenant.kind === 'COMPANY' && !isOwner && permissions.has('self:broker');
  const brokerId = isBroker ? (user.brokerProfile?.id ?? NO_BROKER_PROFILE) : null;

  req.actor = {
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    companyId: user.companyId,
    roles,
    permissions,
    memberKind,
    isOwner,
    brokerId: user.brokerProfile?.id ?? null,
  };
  if (tenant.kind === 'COMPANY') req.subscription = companyAccess(subscription, reseller, (await getSettings()).graceDays);
  // Everything after this point (and every db.*() it makes) runs in the actor's data scope.
  runWithScope({ brokerId, actorUserId: user.id }, () => next());
};

/**
 * Subscription summary. A company managed by a reseller is billed by that reseller, so its access
 * follows the reseller (decided 2026-11-20): FULL while the reseller is ACTIVE, READ_ONLY otherwise
 * (data is kept). Direct companies keep their own platform subscription.
 */
interface ManagingReseller {
  status: string;
  name: string;
  email: string;
  phone: string | null;
  branding: { displayName: string | null; supportEmail: string | null; supportPhone: string | null; supportWhatsapp: string | null } | null;
}

function companyAccess(subscription: Parameters<typeof summarize>[0], reseller: ManagingReseller | null, graceDays: number) {
  const summary = summarize(subscription, new Date(), graceDays);
  if (reseller) {
    summary.access = reseller.status === 'ACTIVE' ? 'FULL' : 'READ_ONLY';
    summary.managedBy = {
      resellerName: reseller.branding?.displayName ?? reseller.name,
      supportEmail: reseller.branding?.supportEmail ?? reseller.email,
      supportPhone: reseller.branding?.supportPhone ?? reseller.phone,
      supportWhatsapp: reseller.branding?.supportWhatsapp ?? null,
    };
  }
  return summary;
}

/** Requires every listed permission. Always enforced on the server. */
export function requirePermission(...required: PermissionKey[]): RequestHandler {
  return (req, _res, next) => {
    const actor = req.actor;
    if (!actor) throw unauthorized();
    const missing = required.filter((p) => !actor.permissions.has(p));
    if (missing.length) throw forbidden('You do not have permission to do this.');
    next();
  };
}

/** Only the company owner. */
export const requireOwner: RequestHandler = (req, _res, next) => {
  if (!req.actor) throw unauthorized();
  if (!req.actor.isOwner) throw forbidden('Only the company owner can do this.', 'OWNER_ONLY');
  next();
};
