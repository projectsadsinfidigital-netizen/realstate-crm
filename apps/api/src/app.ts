import express from 'express';
import cors, { type CorsOptions } from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { requestId } from './middleware/request-id.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { apiRouter } from './routes/index.js';
import { isVerifiedCustomHost } from './middleware/tenant-resolver.js';
import { openApiDocument } from './docs/openapi.js';

const root = env.PLATFORM_ROOT_DOMAIN.toLowerCase();
const allowList = new Set(env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean));

/** Allows configured origins plus the platform domain and its tenant subdomains. */
function isAllowedOrigin(origin: string): boolean {
  if (allowList.has(origin)) return true;
  try {
    const { hostname, protocol } = new URL(origin);
    if (env.NODE_ENV === 'production' && protocol !== 'https:') return false;
    return hostname === root || hostname.endsWith(`.${root}`);
  } catch {
    return false;
  }
}

/**
 * Verified company / reseller custom domains (looked up, cached briefly). Unknown origins are
 * remembered for a minute too, so random Origin headers cannot make every request hit the database.
 */
const deniedOrigins = new Map<string, number>();
async function isCustomDomainOrigin(origin: string): Promise<boolean> {
  const denied = deniedOrigins.get(origin);
  if (denied && denied > Date.now()) return false;
  let ok = false;
  try {
    const { hostname, protocol, port } = new URL(origin);
    const prodOk = env.NODE_ENV !== 'production' || (protocol === 'https:' && !port);
    ok = prodOk && (await isVerifiedCustomHost(hostname.toLowerCase()));
  } catch {
    ok = false;
  }
  if (!ok) {
    if (deniedOrigins.size > 10_000) deniedOrigins.clear();
    deniedOrigins.set(origin, Date.now() + 60_000);
  }
  return ok;
}

const corsOptions: CorsOptions = {
  origin: (origin, cb) => {
    if (!origin || isAllowedOrigin(origin)) return cb(null, true);
    isCustomDomainOrigin(origin).then(
      (ok) => cb(null, ok),
      () => cb(null, false),
    );
  },
  // Auth uses bearer tokens, not cookies – no credentials, so no CSRF surface.
  credentials: false,
  allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id', 'X-Tenant-Slug', 'Idempotency-Key'],
  exposedHeaders: ['X-Request-Id'],
  maxAge: 600,
};

export interface AppOptions {
  /** Per-IP request limit. On everywhere except the test suite (which turns it on to test it). */
  rateLimit?: boolean;
  rateLimitPerMinute?: number;
}

export function createApp(opts: AppOptions = {}) {
  const limited = opts.rateLimit ?? env.NODE_ENV !== 'test';
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(requestId);

  // API docs (Swagger UI needs inline scripts, so it gets its own relaxed CSP).
  app.get('/api/v1/openapi.json', (_req, res) => res.json(openApiDocument));
  app.use('/api/v1/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(openApiDocument));

  app.use(helmet());
  app.use(cors(corsOptions));
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: opts.rateLimitPerMinute ?? env.RATE_LIMIT_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => !limited,
      handler: (req, res) =>
        res.status(429).json({
          error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.', requestId: req.requestId },
        }),
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/v1', apiRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
