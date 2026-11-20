import type {
  CompanyStatus,
  MemberKind,
  PermissionKey,
  ResellerStatus,
  ResellerUserRole,
  SubscriptionSummary,
} from '@rems/shared-types';

/** Who the request is for – resolved from the host name, never from the request body. */
export type TenantContext =
  | { kind: 'PLATFORM' }
  /** Reseller portal (partners.<root>). Phase 4 adds verified reseller domains (resellerId set). */
  | { kind: 'RESELLER'; resellerId: string | null }
  | { kind: 'COMPANY'; company: { id: string; name: string; slug: string; status: CompanyStatus } };

/** Verified claims from the Supabase access token. */
export interface AuthClaims {
  authUserId: string;
  email: string | null;
  sessionId: string | null;
}

/** The application user behind the token, within the resolved tenant. */
export interface Actor {
  userId: string;
  email: string;
  fullName: string;
  /** null for platform users */
  companyId: string | null;
  roles: { key: string; name: string }[];
  permissions: Set<PermissionKey>;
  /** Company members only; null for platform users. */
  memberKind: MemberKind | null;
  /** True for the company's owner (companies.owner_user_id). */
  isOwner: boolean;
  /** Broker profile id when the user is a broker (null otherwise). */
  brokerId: string | null;
  /** Set when a reseller user works inside one of their companies (see partner-access.ts). */
  partner?: { resellerUserId: string; resellerId: string; resellerName: string };
}

/** A reseller user in the reseller portal (resolved from the token + database only). */
export interface ResellerActor {
  resellerUserId: string;
  resellerId: string;
  resellerName: string;
  resellerSlug: string;
  resellerStatus: ResellerStatus;
  role: ResellerUserRole;
  isOwner: boolean;
  email: string;
  fullName: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      tenant?: TenantContext;
      auth?: AuthClaims;
      actor?: Actor;
      subscription?: SubscriptionSummary;
      /** Signed-in reseller user (reseller portal only). */
      reseller?: ResellerActor;
    }
  }
}

/** Narrowing helpers for controllers that run after the auth middleware. */
export function companyOf(req: Express.Request) {
  if (req.tenant?.kind !== 'COMPANY') throw new Error('Company context expected');
  return req.tenant.company;
}

export function actorOf(req: Express.Request): Actor {
  if (!req.actor) throw new Error('Authenticated actor expected');
  return req.actor;
}
