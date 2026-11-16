# Security

## Implemented (Phase 1)

| Area | Implementation |
|---|---|
| Passwords | Never handled by this code — Supabase Auth (bcrypt) |
| Sessions | Supabase access JWT (short-lived) + refresh token rotation with reuse detection |
| Token verification | `jose`: JWKS (ES256/RS256) or legacy HS256; checks signature, `exp`, `iss`, `aud=authenticated`, rejects anonymous users |
| Tenant isolation | Host-based resolution, membership check, explicit filters, PostgreSQL RLS (`tenant-isolation.md`) |
| Authorization | Server-side `requirePermission`; scope-matched permissions; no privilege escalation when creating roles; DB trigger blocks platform permissions on company roles |
| Super Admin | No implicit company membership; every cross-tenant read audited in the same transaction |
| Input validation | zod on every body/query/param; unknown keys stripped; 1 MB JSON limit |
| Errors | Uniform envelope; no stack traces or SQL in responses (debug text only in development) |
| HTTP | `helmet` (CSP etc.), CORS allow-list (root domain + subdomains, https-only in production), no cookies → no CSRF surface |
| Rate limiting | `express-rate-limit` per IP (`RATE_LIMIT_PER_MINUTE`) |
| Audit | Append-only `audit_logs` (`app_api` cannot UPDATE/DELETE) with actor, IP, user agent, request id |
| Supabase Data API | `anon` / `authenticated` have no privileges on `public` objects |
| Secrets | Only `VITE_*` variables reach the browser; the service-role key is server/seed-only; `.env` is git-ignored; env validated at startup |
| Production guard | API refuses to start with `ALLOW_TENANT_HEADER=true` in production |

## Rules for later phases

* Never trust a company id, payment status, price, commission value or ownership percentage from the client.
* Financial tables: revoke `UPDATE`/`DELETE` from `app_api` where records must be immutable; corrections are new rows.
* Documents: private Supabase Storage buckets, object keys prefixed by company id, short-lived signed URLs
  issued only after a permission check. KYC requires `kyc:read`.
* Payment webhooks: verify signature on the raw body; store in `payment_webhook_events` (unique per provider event).
* Concurrency (booking): row lock (`SELECT … FOR UPDATE`) or optimistic `version` on `properties` inside a transaction.

## Before commercial launch

* Supabase **Pro** (daily backups, no project pausing) or another plan with PITR; test a restore.
* Enable Supabase Auth protections: email confirmation, leaked-password check, CAPTCHA, MFA for admins.
* Monitoring and alerting (API errors, DB load), log retention policy.
* Penetration test of tenant isolation and file access.
* Data protection review (KYC data, India DPDP Act obligations).
* Rotate all keys used during development.
