import { env } from './config/env.js';
import { createApp } from './app.js';
import { db } from './shared/db.js';
import { runSubscriptionLifecycle } from './modules/subscriptions/billing.service.js';
import { runInstallmentReminders } from './modules/finance/reminders.js';
import { runResellerBilling } from './modules/resellers/billing.service.js';
import { expireDomainClaims } from './modules/resellers/domains.service.js';

const server = createApp().listen(env.API_PORT, () => {
  console.log(`API listening on http://localhost:${env.API_PORT}/api/v1 (docs: /api/v1/docs)`);
});

// Open a few database connections up front so the first visitors don't pay the connection setup.
void Promise.all(Array.from({ length: Math.min(4, env.DB_POOL_MAX) }, () => db.system((tx) => tx.$queryRaw`SELECT 1`))).catch((err) =>
  console.warn('Database warm-up failed (will retry on first request):', err instanceof Error ? err.message : err),
);

/** Subscription expiry / grace job. Idempotent, so running it on several instances is harmless. */
async function lifecycle() {
  try {
    const r = await runSubscriptionLifecycle();
    if (r.trialsExpired || r.movedToPastDue || r.expired) console.log('Subscription lifecycle:', r);
    const rem = await runInstallmentReminders();
    if (rem.reminders) console.log('Installment reminders:', rem);
    // Reseller licence billing (pg_cron runs it daily as well; repeating it is harmless).
    const rb = await runResellerBilling();
    if (rb.invoicesIssued || rb.markedOverdue || rb.suspended || rb.trialsConverted) console.log('Reseller billing:', rb);
    const expired = await expireDomainClaims();
    if (expired) console.log('Expired unverified domain claims:', expired);
  } catch (err) {
    console.error('Subscription lifecycle job failed', err);
  }
}
let timer: NodeJS.Timeout | null = null;
if (env.LIFECYCLE_INTERVAL_MINUTES > 0) {
  void lifecycle();
  timer = setInterval(() => void lifecycle(), env.LIFECYCLE_INTERVAL_MINUTES * 60_000);
}

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down…`);
  if (timer) clearInterval(timer);
  server.close();
  await db.disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
