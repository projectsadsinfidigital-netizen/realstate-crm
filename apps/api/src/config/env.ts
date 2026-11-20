import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Load the single repo-root .env (Node >= 20.12 built-in loader). Real env vars win.
const rootEnv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../.env');
try {
  process.loadEnvFile(rootEnv);
} catch {
  // no .env file – fine in CI / hosting
}

const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().positive().default(4000),

    /** Runtime connection (Supabase: transaction pooler, port 6543). */
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

    /** Supabase project URL, e.g. https://abcd.supabase.co */
    SUPABASE_URL: z.url().optional(),
    /**
     * Only for projects still on the legacy shared HS256 JWT secret (and for tests).
     * Leave empty to verify tokens with the project's JWKS (asymmetric signing keys).
     */
    SUPABASE_JWT_SECRET: z.string().optional(),
    /** Expected JWT audience. Supabase uses "authenticated". */
    SUPABASE_JWT_AUDIENCE: z.string().default('authenticated'),

    /** Root domain for tenant subdomains: <slug>.<root>. "localhost" in development. */
    PLATFORM_ROOT_DOMAIN: z.string().min(1).default('localhost'),
    /** Extra host names that serve the platform (Super Admin) app, comma separated. */
    PLATFORM_EXTRA_HOSTS: z.string().default(''),
    /** Development only: allow the X-Tenant-Slug header to pick a tenant on the platform host. */
    ALLOW_TENANT_HEADER: bool,
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    /** Number of reverse-proxy hops to trust for X-Forwarded-* (0 = none). */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),

    /** Server-only Supabase secret key (sb_secret_… or legacy service_role). Creates auth users, signs storage URLs. */
    SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
    /** Subscription payment provider. "mock" until Razorpay is integrated (Phase 7). */
    PAYMENT_PROVIDER: z.enum(['mock']).default('mock'),
    /** Where uploaded documents are stored. */
    STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('uploads'),
    STORAGE_BUCKET: z.string().default('documents'),
    /** HMAC secret for short-lived local download links. Required in production with the local driver. */
    FILE_URL_SECRET: z.string().min(32).optional(),
    /**
     * Customer emails (installment reminders). "log" = nothing leaves the server; reminders are
     * recorded as LOGGED. "resend" = sent through Resend (https://resend.com) with RESEND_API_KEY.
     */
    EMAIL_PROVIDER: z.enum(['log', 'resend']).default('log'),
    RESEND_API_KEY: z.string().optional(),
    /** Sender, e.g. "Sunrise Developers <billing@yourdomain.com>" (domain verified in Resend). */
    EMAIL_FROM: z.string().optional(),
    /** Run the subscription lifecycle job every N minutes (0 = disabled). */
    LIFECYCLE_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(60),

    /**
     * Reseller custom domains. The partner adds a DNS TXT record
     * `<DOMAIN_VERIFY_PREFIX>.<host>` = <token>; the server checks it (at most once per
     * DOMAIN_CHECK_COOLDOWN_SECONDS per domain). Optional Vercel attachment (SSL): set both
     * VERCEL_TOKEN and VERCEL_PROJECT_ID (VERCEL_TEAM_ID for team projects). Server-side only.
     */
    DOMAIN_VERIFY_PREFIX: z.string().regex(/^_[a-z0-9-]{2,40}$/).default('_rems-verify'),
    DOMAIN_CHECK_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
    VERCEL_TOKEN: z.string().optional(),
    VERCEL_PROJECT_ID: z.string().optional(),
    VERCEL_TEAM_ID: z.string().optional(),
    /** How long the company + signed-in user lookup is reused (0 = off). Any write request clears it. */
    AUTH_CACHE_TTL_MS: z.coerce.number().int().min(0).default(30_000),
    /** Database pool: max connections and how long idle connections are kept (avoids slow reconnects). */
    DB_POOL_MAX: z.coerce.number().int().min(1).default(10),
    DB_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
    /** Max wait to open/get a database connection, and max time for one query (dead connections fail fast). */
    DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
    DB_QUERY_TIMEOUT_MS: z.coerce.number().int().min(1000).default(25_000),
    DB_TX_MAX_WAIT_MS: z.coerce.number().int().min(1000).default(15_000),
    DB_TX_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
  })
  .superRefine((env, ctx) => {
    if (!env.SUPABASE_JWT_SECRET && !env.SUPABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SUPABASE_URL'],
        message: 'Set SUPABASE_URL (JWKS verification) or SUPABASE_JWT_SECRET (legacy HS256).',
      });
    }
    if (env.STORAGE_DRIVER === 'supabase' && (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_DRIVER'],
        message: 'STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      });
    }
    if (env.NODE_ENV === 'production' && env.STORAGE_DRIVER === 'local' && !env.FILE_URL_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['FILE_URL_SECRET'], message: 'Required in production with local storage.' });
    }
    if (env.EMAIL_PROVIDER === 'resend' && (!env.RESEND_API_KEY || !env.EMAIL_FROM)) {
      ctx.addIssue({ code: 'custom', path: ['EMAIL_PROVIDER'], message: 'EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM.' });
    }
    if (env.NODE_ENV === 'production' && env.ALLOW_TENANT_HEADER) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_TENANT_HEADER'],
        message: 'ALLOW_TENANT_HEADER must be false in production.',
      });
    }
  });

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export const env = load();

export const platformHosts = new Set(
  [
    env.PLATFORM_ROOT_DOMAIN,
    `www.${env.PLATFORM_ROOT_DOMAIN}`,
    // Super Admin panel. "admin" is a reserved subdomain, so no company can claim it.
    `admin.${env.PLATFORM_ROOT_DOMAIN}`,
    ...(env.PLATFORM_ROOT_DOMAIN === 'localhost' ? ['127.0.0.1', '::1'] : []),
    ...env.PLATFORM_EXTRA_HOSTS.split(','),
  ]
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);
