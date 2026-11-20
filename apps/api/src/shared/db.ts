/**
 * Database access with tenant scoping.
 *
 * Every query the API runs goes through one of the three helpers below. Each opens a
 * transaction, drops privileges to the `app_api` role (which is subject to Row Level
 * Security) and sets the access context the RLS policies read:
 *
 *   db.tenant(companyId, fn)  – only rows of that company are visible / writable
 *                               (and, for a signed-in broker, only their assigned projects –
 *                               see request-scope.ts)
 *   db.platform(fn)           – Super Admin, cross-company. Callers must audit (see platform-access.ts)
 *   db.system(fn)             – internal lookups before a tenant is known (host → company,
 *                               token → user). Never used with user-supplied filters.
 *
 * Services still filter by companyId explicitly; RLS is a second, independent safety net
 * that catches a forgotten `where: { companyId }`.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import { env } from '../config/env.js';
import { currentActorUserId, currentBrokerId, currentResellerUserId } from './request-scope.js';

export type Tx = Prisma.TransactionClient;
type AccessMode = 'tenant' | 'platform' | 'system' | 'reseller';

// Keep connections open: opening a new one to a remote pooler costs several round trips (~2 s).
// But never trust an old connection blindly – the pooler, a Wi-Fi change or laptop sleep can drop
// it silently, and requests then hang for minutes:
//  - TCP keep-alive probes start after 10 s idle (OS default on Windows is 2 hours)
//  - waiting for a free connection and each query are time-limited, so a dead socket fails fast
//    (the request errors once, the broken connection is discarded and the next request reconnects)
const adapter = new PrismaPg({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  connectionTimeoutMillis: env.DB_CONNECT_TIMEOUT_MS,
  query_timeout: env.DB_QUERY_TIMEOUT_MS,
});

/** Owner connection. Do not import outside this file – use `db.*`. */
const prisma = new PrismaClient({ adapter });

interface RunOptions {
  timeoutMs?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

async function run<T>(
  mode: AccessMode,
  companyId: string | null,
  fn: (tx: Tx) => Promise<T>,
  options: RunOptions = {},
  resellerUser: string | null = null,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      // set_config(..., true) is transaction-local: safe with connection poolers
      // (Supabase Supavisor transaction mode) because nothing leaks to the next client.
      // Broker requests: RLS limits projects / layouts / properties to the broker's assignments.
      const brokerId = mode === 'tenant' ? (currentBrokerId() ?? '') : '';
      // Reseller users: in reseller mode the id is the caller's argument; inside a company it
      // comes from the request scope, and RLS re-checks the reseller's access to that company.
      const resellerUserId =
        mode === 'reseller' ? (resellerUser ?? '') : mode === 'tenant' ? (currentResellerUserId() ?? '') : '';
      const actorUserId = mode === 'system' ? '' : (currentActorUserId() ?? '');
      await tx.$queryRaw`SELECT
        set_config('role', 'app_api', true),
        set_config('app.access_mode', ${mode}, true),
        set_config('app.company_id', ${companyId ?? ''}, true),
        set_config('app.broker_id', ${brokerId}, true),
        set_config('app.reseller_user_id', ${resellerUserId}, true),
        set_config('app.actor_user_id', ${actorUserId}, true)`;
      return fn(tx);
    },
    {
      // Waiting for a free (or new) connection; opening one to a distant pooler can take seconds.
      maxWait: env.DB_TX_MAX_WAIT_MS,
      timeout: options.timeoutMs ?? env.DB_TX_TIMEOUT_MS,
      ...(options.isolationLevel ? { isolationLevel: options.isolationLevel } : {}),
    },
  );
}

export const db = {
  tenant<T>(companyId: string, fn: (tx: Tx) => Promise<T>, options?: RunOptions) {
    if (!companyId) throw new Error('db.tenant() requires a companyId');
    return run('tenant', companyId, fn, options);
  },
  platform<T>(fn: (tx: Tx) => Promise<T>, options?: RunOptions) {
    return run('platform', null, fn, options);
  },
  /**
   * Reseller portal: RLS limits rows to this reseller user's reseller (and, for sub-reseller
   * admins, to their assigned companies). The id must come from `authenticate`, never from input.
   */
  reseller<T>(resellerUserId: string, fn: (tx: Tx) => Promise<T>, options?: RunOptions) {
    if (!resellerUserId) throw new Error('db.reseller() requires a resellerUserId');
    return run('reseller', null, fn, options, resellerUserId);
  },
  system<T>(fn: (tx: Tx) => Promise<T>, options?: RunOptions) {
    return run('system', null, fn, options);
  },
  async disconnect() {
    await prisma.$disconnect();
  },
};
