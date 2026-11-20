/**
 * Reseller users inside one of their companies ("partner access").
 *
 * A reseller user is not a member of the companies they manage. When they open
 * <company>.<root> the API:
 *   1. checks in the database that the reseller is ACTIVE, the company is currently linked to it
 *      and – for sub-reseller admins – assigned to them (app_private.reseller_user_can_access_company);
 *   2. uses a hidden "partner support" user row in that company (created once, server-only) so
 *      created_by / audit references point at a real users.id;
 *   3. runs every query with app.reseller_user_id set, so RLS re-checks step 1 on each query –
 *      a suspended reseller loses access immediately, whatever the API caches.
 *
 * Permissions are fixed (PARTNER_COMPANY_PERMISSIONS): Company Admin powers without the owner-only
 * ones and without the platform checkout. Nothing here is read from the request.
 */
import type { Request } from 'express';
import { PARTNER_COMPANY_PERMISSIONS, type PermissionKey } from '@rems/shared-types';
import { db } from '../../shared/db.js';
import { forbidden } from '../../shared/errors.js';
import type { Actor } from '../../shared/context.js';

export interface PartnerAccess {
  actor: Actor;
  resellerUserId: string;
}

/** Last audit time per partner user + company (one "visit" entry per hour, not per request). */
const lastVisit = new Map<string, number>();
const VISIT_AUDIT_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Returns partner access for this auth user in this company, or null when the auth user is not
 * a reseller user at all. Throws 403 when they are a reseller user without access.
 */
export async function resolvePartnerAccess(req: Request, companyId: string, authUserId: string): Promise<PartnerAccess | null> {
  const result = await db.system(async (tx) => {
    const ru = await tx.resellerUser.findUnique({
      where: { authUserId },
      include: { reseller: { select: { id: true, name: true, status: true } } },
    });
    if (!ru) return null;
    const [row] = await tx.$queryRaw<{ ok: boolean }[]>`
      SELECT app_private.reseller_user_can_access_company(${ru.id}::uuid, ${companyId}::uuid) AS ok`;
    if (!row?.ok) return { ru, user: null };

    let user = await tx.user.findFirst({ where: { companyId, resellerUserId: ru.id } });
    if (!user) {
      if (await tx.user.findFirst({ where: { companyId, email: ru.email }, select: { id: true } })) {
        throw forbidden('Your email is already a member of this company. Sign in with that account.', 'PARTNER_EMAIL_IN_USE');
      }
      user = await tx.user.create({
        data: {
          companyId,
          authUserId: ru.authUserId,
          email: ru.email,
          fullName: `${ru.fullName} (${ru.reseller.name})`,
          resellerUserId: ru.id,
        },
      });
    }
    return { ru, user };
  });

  if (!result) return null;
  const { ru, user } = result;
  if (!user || ru.status !== 'ACTIVE') {
    throw forbidden(
      ru.reseller.status === 'SUSPENDED'
        ? 'Your partner account is suspended. Company access is paused until it is reactivated.'
        : 'Your partner account does not have access to this company.',
      'PARTNER_NO_ACCESS',
    );
  }

  const key = `${ru.id}:${companyId}`;
  const now = Date.now();
  if ((lastVisit.get(key) ?? 0) + VISIT_AUDIT_INTERVAL_MS < now) {
    lastVisit.set(key, now);
    await db
      .system((tx) =>
        tx.resellerAuditLog.create({
          data: {
            resellerId: ru.resellerId,
            companyId,
            actorType: 'RESELLER_USER',
            actorResellerUserId: ru.id,
            actorEmail: ru.email,
            action: 'PARTNER_COMPANY_ACCESS',
            entityType: 'Company',
            entityId: companyId,
            ipAddress: req.ip ?? null,
            userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
          },
        }),
      )
      .catch(() => lastVisit.delete(key));
  }

  return {
    resellerUserId: ru.id,
    actor: {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      companyId,
      roles: [{ key: 'PARTNER', name: `Partner – ${ru.reseller.name}` }],
      permissions: new Set<PermissionKey>(PARTNER_COMPANY_PERMISSIONS),
      memberKind: 'ADMIN',
      isOwner: false,
      brokerId: null,
      partner: { resellerUserId: ru.id, resellerId: ru.resellerId, resellerName: ru.reseller.name },
    },
  };
}
