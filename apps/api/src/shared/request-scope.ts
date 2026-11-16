/**
 * Per-request data scope, carried with AsyncLocalStorage so every `db.tenant()` call made
 * while handling the request picks it up without threading it through each service.
 *
 * Today it holds the broker restriction: when a broker is signed in, `db.tenant()` sets
 * `app.broker_id`, and the RLS policy `broker_project_scope` hides projects, layouts and
 * properties outside the broker's assigned projects.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestScope {
  /** Broker profile id of the signed-in broker; null for everyone else. */
  brokerId: string | null;
}

/** Used when a broker has no profile yet: matches no project, so they see nothing. */
export const NO_BROKER_PROFILE = '00000000-0000-0000-0000-000000000000';

const storage = new AsyncLocalStorage<RequestScope>();

export function runWithScope<T>(scope: RequestScope, fn: () => T): T {
  return storage.run(scope, fn);
}

export function currentScope(): RequestScope | undefined {
  return storage.getStore();
}

/** Broker profile id when the current request is restricted to a broker's projects. */
export function currentBrokerId(): string | null {
  return storage.getStore()?.brokerId ?? null;
}
