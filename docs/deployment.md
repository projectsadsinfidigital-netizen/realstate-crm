# Deployment

## Local development (₹0)

Requirements: Node 22.12+ (tested on Node 24), a free Supabase project. No Docker, no local Postgres.

1. **Create a Supabase project** (free plan) at supabase.com.
2. `cp .env.example .env` and fill in:
   * `DATABASE_URL` — *Connect → Transaction pooler* (port 6543)
   * `DIRECT_URL` — *Connect → Session pooler* (port 5432)
   * `SUPABASE_URL`, `VITE_SUPABASE_URL` — *Project Settings → API*
   * `VITE_SUPABASE_ANON_KEY` — publishable / anon key
   * `SUPABASE_SERVICE_ROLE_KEY` + `SEED_DEMO_PASSWORD` — to create the demo login users
3. Install, migrate, seed:
   ```bash
   npm install
   npm run db:migrate
   npm run db:seed
   ```
4. Run (two terminals):
   ```bash
   npm run dev:api     # http://localhost:4000/api/v1  (docs at /api/v1/docs)
   npm run dev:web     # http://localhost:5173
   ```
5. Open:
   * `http://sunrise.localhost:5173` — Company A (sign in as `sunrise.admin@example.com`)
   * `http://greenfield.localhost:5173` — Company B
   * `http://localhost:5173` — Super Admin (`superadmin@example.com`), or pick a company in the dev box
   `*.localhost` resolves to your machine in Chrome, Edge and Firefox — no hosts-file or DNS changes.

### Automated tests

```bash
npm test
```

Tests do **not** need Supabase: they start a throwaway PostgreSQL 17 (`embedded-postgres`, downloaded as an npm
package), apply the real migrations, run the real seed, and sign test tokens with a test-only secret.
Set `TEST_DATABASE_URL` to run against another empty database instead.

## Demo deployment (free tiers — verify current limits first)

| Piece | Option |
|---|---|
| Database / Auth / Storage | Supabase Free (projects pause after inactivity; no backups on free) |
| API | Any Node host with a free tier (e.g. Render, Fly.io, Railway); `npm run build` → `npm start -w @rems/api` |
| Web apps | Vercel / Netlify / Cloudflare Pages: build `apps/marketing`, `apps/super-admin` and `apps/tenant` (one site each), SPA rewrite to `index.html` |

API environment in hosting: `NODE_ENV=production`, `ALLOW_TENANT_HEADER=false`,
`PLATFORM_ROOT_DOMAIN=<your domain>`, `TRUST_PROXY=1` (behind one proxy), `CORS_ORIGINS=https://<your domain>`.

Wildcard subdomains (`*.yourdomain.com`) need a custom domain with a wildcard DNS record pointing to the web
host, and the web host must route `/api/*` to the API (or set `VITE_API_BASE_URL` to the API URL — CORS
allows `*.yourdomain.com`).

**Platform-provided subdomain (e.g. `myapp.vercel.app`)** — such a host cannot have per-company
sub-subdomains. Options for a demo without buying a domain:
* register the demo company's host as a verified row in `domains` (one deployment/host per company), or
* a cheap domain with wildcard DNS (recommended; this is also the production setup).
The `X-Tenant-Slug` header is a development tool and is refused when `NODE_ENV=production`.

The current Vercel project still deploys the **legacy prototype** (`vercel.json` → `npm run build:legacy`).
Switch it to the new apps (`apps/marketing`, `apps/super-admin`, `apps/tenant`) when they are ready to replace it.

## Upgrade path

| Need | Upgrade |
|---|---|
| Backups, no pausing | Supabase Pro (same connection strings – no code change) |
| Custom company domains | `domains` table already supported; add DNS verification flow (Phase 2) |
| Files | Supabase Storage (private buckets) via the storage adapter (Phase 3) |
| Email / SMS | Notification adapter (in-app first) |
| Payments | Razorpay adapter (Phase 7), mock adapter until then |

## Production readiness checklist (Phase 8)

- [ ] Backups + tested restore
- [ ] Monitoring / alerting
- [ ] `ALLOW_TENANT_HEADER=false`, HTTPS only, secrets rotated
- [ ] Rate limits tuned, Supabase Auth hardening (see `security.md`)
- [ ] Load test of booking concurrency
- [ ] Security review / pen test

## Reseller (partner) module

The partner portal is a fourth web app (`apps/reseller`) served on `partners.<your domain>` and on partners'
verified custom domains. The module adds four migrations with tested rollback scripts, Supabase Storage buckets,
a storage read policy and a pg_cron job. Follow the step-by-step runbook (migrations before code) in
[RESELLERS.md → Deployment runbook](RESELLERS.md#deployment-runbook).