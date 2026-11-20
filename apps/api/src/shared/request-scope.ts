/**
 * Per-request data scope, carried with AsyncLocalStorage so every `db.*()` call made while
 * handling the request picks it up without threading it through each service.
 *
 *  brokerId        – when a broker is signed in, `db.tenant()` sets `app.broker_id` and the RLS
 *                    policy `broker_project_scope` hides projects, layouts and properties outside
 *                    the broker's assigned projects.
 *  actorUserId     – users.id of the signed-in platform / company user → `app.actor_user_id`
 *                    (database guards, e.g. "nobody changes their own roles").
 *  resellerUserId  – reseller_users.id of a signed-in reseller user → `app.reseller_user_id`.
 *                    Inside a company, RLS then only works while the reseller may open it.
 *
 * All three come from the verified token + database lookups in `authenticate`, never from input.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestScope {
  /** Broker profile id of the signed-in broker; null for everyone else. */
  brokerId: string | null;
  actorUserId?: string | null;
  resellerUserId?: string | null;
}

/** Used when a broker has no profile yet: matches no project, so they see nothing. */
export const NO_BROKER_PROFILE = '00000000-0000-0000-0000-000000000000';

const storage = new AsyncLocalStorage<RequestScope>();

export function runWithScope<T>(scope: RequestScope, fn: () => T): T {
  return storage.run(scope, fn);
}

/** Broker profile id when the current request is restricted to a broker's projects. */
export function currentBrokerId(): string | null {
  return storage.getStore()?.brokerId ?? null;
}

export function currentActorUserId(): string | null {
  return storage.getStore()?.actorUserId ?? null;
}

export function currentResellerUserId(): string | null {
  return storage.getStore()?.resellerUserId ?? null;
}
