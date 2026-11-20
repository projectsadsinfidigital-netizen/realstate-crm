# Resellers (white-label partners)

Partners (resellers) sell the software to builders under their own brand. The platform bills the
partner one licence; the partner bills its builders directly.

```
Platform (Super Admin, Finance, Support)
├── Partner A ──► Builder A1, Builder A2, Builder A3      (partner staff may see only some of them)
├── Partner B ──► Builder B1, Builder B2
└── Direct builders (no partner) – unchanged: own platform subscription and checkout
```

Contents: [Where things live](#where-things-live) · [Tables](#tables) · [Roles](#roles) ·
[Access model](#access-model-rls) · [Guard triggers](#guard-triggers) · [Billing](#licence-billing) ·
[Domains & branding](#custom-domains-and-branding) · [Storage](#storage) · [API](#api) · [Screens](#screens) ·
[Configuration](#configuration) · [Deployment runbook](#deployment-runbook) · [Rollback](#rollback) ·
[Tests](#tests-and-security-audit) · [Decisions & limits](#decisions-and-known-limits)

---

## Where things live

| Piece | Location |
|---|---|
| Migrations (additive) | `prisma/migrations/20261119000000_reseller_core` (schema, RLS, guards) · `20261120000000_reseller_onboarding` · `20261121000000_reseller_billing` · `20261122000000_reseller_storage` |
| Rollback scripts | `prisma/rollbacks/<migration>.down.sql` (+ `npm run db:verify-rollback -- <migration>`) |
| API | `apps/api/src/modules/resellers/*` (portal, platform, billing, domains, branding, files), `shared/buckets.ts`, `shared/upload.ts`, `shared/simple-pdf.ts`, `shared/domain-providers.ts` |
| Partner portal (new app) | `apps/reseller` – `partners.<root>` and verified partner domains (dev: `partners.localhost:5176`) |
| Super Admin screens | `apps/super-admin/src/features/PartnerPages.tsx` (Partners, Licence invoices, Partner packages) |
| Website | `apps/marketing/src/features/PartnersPage.tsx` (`/partners`) + “Partner with us” on the home page |
| Builder app | billing page shows “Provided by <partner>”; sign-in shows “Powered by <partner>” |
| Shared types / schemas | `packages/shared-types/src/reseller.ts` |

## Tables

The tenant stays **`companies`** (builders). Nothing existing was duplicated: partner staff working inside a
builder use a hidden *partner support* row in `users` (`users.reseller_user_id`), so every existing foreign key
and audit reference keeps working.

| Table | Purpose |
|---|---|
| `reseller_plans` | Partner packages (Starter Partner 5 / Partner 20 / Pro Partner 50 / Enterprise custom) |
| `resellers` | The partner: profile, status `PENDING → ACTIVE ↔ SUSPENDED`, `REJECTED`, `CANCELLED`; owner; `suspension_kind` (`BILLING`/`MANUAL`) |
| `reseller_users` | Partner logins (one Supabase Auth user = at most one partner); role `RESELLER_ADMIN` / `SUB_RESELLER_ADMIN` |
| `reseller_agencies` | Company ↔ partner link. Detaching keeps the row (history); one *current* partner per company |
| `reseller_user_agencies` | Companies assigned to a sub-reseller (staff) |
| `reseller_subscriptions` | The partner's licence (plan, cycle, period, trial, custom prices) – one row per partner |
| `reseller_branding` | Display name, logo, colours, support contacts, website, RERA number, footer, “Powered by” switch |
| `reseller_domains` | Custom domains with server-managed verification fields |
| `reseller_invoices` / `reseller_invoice_items` | Licence invoices (locked once issued) and their lines |
| `reseller_payments` | Manual UPI / bank payments (append-only) |
| `reseller_invoice_counters` | Gap-free invoice numbers per financial year (`RL/2026-27/00001`) |
| `reseller_notifications` | Invoice issued / due soon / overdue / suspended / reactivated |
| `reseller_support_tickets` | Partner → platform tickets (API arrives with the support module) |
| `reseller_audit_logs` | Everything partners and the platform do with partner data (append-only) |
| `reseller_documents` | Partner KYC (private bucket) |
| `agency_documents` | Company papers: partner agreement, owner ID proofs (private bucket) |
| `message_usage` | WhatsApp / SMS messages per company, billed per message to the partner |
| `property_media` | Public listing photos and brochures (public bucket) |

## Roles

Roles always come from the database (never from the request); nobody can change their own role or assignment.

| Role | Where | Can |
|---|---|---|
| Super Admin | platform | everything |
| Finance (`FINANCE`) | platform | read partners; packages, licence changes, invoices, payments, voids, billing run and settings |
| Support (`SUPPORT`) | platform | read partners, companies, invoices; support tickets – no changes |
| Partner admin (`RESELLER_ADMIN`) | partner portal | companies, team, branding, domains, KYC, invoices, activity; inside its builders: Company Admin powers |
| Partner staff (`SUB_RESELLER_ADMIN`) | partner portal | only the companies assigned to them (also inside those builders) |
| Builder roles | company | unchanged (Owner, Company Admin, Manager, Broker, Assistant, Accountant, Customer) |

Inside a builder, partner users get `PARTNER_COMPANY_PERMISSIONS` = Company Admin **without** owner-only powers
(roles, ownership transfer, closure) and **without** the platform checkout. Every visit is logged
(`PARTNER_COMPANY_ACCESS`, at most once per hour per user and company).

## Access model (RLS)

The browser never reads tables directly. In every transaction the API switches to the restricted role `app_api`
and sets context the policies read (transaction-local, safe with the pooler):

| Setting | Set from | Meaning |
|---|---|---|
| `app.access_mode` | the host | `tenant`, `reseller`, `platform` or `system` |
| `app.company_id` | the host (company) | the builder |
| `app.reseller_user_id` | verified token → `reseller_users` | the partner user |
| `app.actor_user_id` | verified token → `users` | the platform / company user (guards, payments) |

* **Partner portal** (`access_mode = reseller`): helpers `app_private.current_reseller_id()` (any non-closed
  status – invoices stay readable while suspended), `active_reseller_id()` (ACTIVE only – everything touching
  companies or changing data), `is_reseller_admin()`, `reseller_visible_company_ids()` (admins: all current
  companies; staff: assigned only). Company tables stay closed in this mode; the portal reads company summaries
  through `reseller_company_summaries()`.
* **Partner user inside a builder** (`access_mode = tenant` + `app.reseller_user_id`): the existing tenant helper
  `app_private.current_company_id()` was **extended**: it returns the company only while the partner is ACTIVE,
  the company is currently linked and (staff) assigned – otherwise `NULL`, so *every existing tenant policy*
  hides everything. No existing policy was rewritten.
* All helpers are `SECURITY DEFINER` in `app_private` with a pinned `search_path`; policies call helpers instead
  of querying policy-protected tables, so nothing recurses.
* **Suspended partner**: loses company access at once (database and API), keeps read access to its profile,
  licence and invoices; its builders become **read-only** (writes return 402), nothing is deleted.
* **Builders provided by a partner** have no platform subscription: access is FULL while the partner is ACTIVE,
  READ_ONLY otherwise; the platform checkout returns `MANAGED_BY_RESELLER`.

## Guard triggers

| Rule | Where |
|---|---|
| Nobody changes their own role / status / company assignments | `reseller_users_guard`, `reseller_user_agencies_guard`, `user_roles_no_self_change` (ownership transfer exempt) |
| Partner user cannot move to another partner or login; the partner owner stays an active admin | `reseller_users_guard`, `resellers_guard` |
| Partner status, approval, suspension (incl. kind), owner, email: platform only; slug: never | `resellers_guard` |
| Domain verification fields: server (system mode) only; claims expire after 72 h; a host name belongs to one tenant (company *or* partner) | `reseller_domains_guard`, `hostname_single_owner` |
| Payments, audit log, invoice items, billed message usage: append-only | `append_only`, `message_usage_guard` + revoked UPDATE/DELETE |
| Issued invoice amounts / period never change; paid amount only grows; VOID only while unpaid and final | `reseller_invoices_guard` + check constraints |
| One invoice per partner per billing period | unique `(reseller_id, period_start)` |
| One UTR / bank reference per payment; one idempotency key | unique indexes |
| Links only to ACTIVE partners, never archived companies, trial cap (2), detach = history | `reseller_agencies_guard` |
| Partner support users: created by the server only, locked for the company | `users_reseller_link_guard` |
| KYC / company document review: platform only | `document_review_guard` |

## Licence billing

Everything that decides money runs in SQL (`20261121000000_reseller_billing`):

* **Invoice** = package price (or custom price) + extra companies × extra price + unbilled WhatsApp/SMS usage,
  plus GST from the platform settings (`gstEnabled`, `gstRatePercent`, `gstInclusive`). Companies are counted
  **at invoice time**, archived ones excluded. **Annual** = 10 × monthly (2 months free), extra companies too.
  Billed **in advance** for each period; due `resellerPaymentTermsDays` (7) after issue – a late (catch-up)
  invoice is never due in the past.
  Example: Starter Partner with 6 companies → 1,999 + 1 × 399 = 2,398 + 18 % GST 431.64 = **₹2,829.64**.
* **`app_private.reseller_billing_run(now, reseller?)`** – daily via **pg_cron** (`reseller-billing-daily`,
  00:30 UTC = 06:00 IST) **and** the API scheduler (`LIFECYCLE_INTERVAL_MINUTES`); advisory-locked, safe to
  repeat. Steps: finished trials → paid periods; invoice every started period (catches up up to 36 periods);
  due-soon reminders (`resellerReminderDays`, default 7/1/0, deduplicated); overdue marking (licence → PAST_DUE);
  automatic suspension `resellerGraceDays` (7) after the due date (`suspension_kind = BILLING`).
* **`reseller_record_payment`** – manual UPI / bank transfer, by platform users with
  `platform:reseller_billing:manage` (actor = `app.actor_user_id`, never an argument). Requires an
  `Idempotency-Key` header (replays return the same payment); a UTR is accepted once; never more than the amount
  due; no future dates. When nothing is overdue any more, a **billing** suspension is lifted automatically; a
  lapsed period restarts today and is invoiced. **Manual** suspensions need “Reactivate”.
* **`reseller_void_invoice`** – unpaid invoices only, with a reason; the period is not billed again.
* **Plan changes** (Super Admin / Finance) apply from the **next** invoice – no proration. Enterprise needs a
  custom price ≥ the package floor and the number of companies included.
* **WhatsApp / SMS** – `app_private.record_message_usage(company, channel, qty)` (server only) at the rates in
  `resellerWhatsappRate` / `resellerSmsRate` (default 0 = not billed); billed once on the next invoice.
* **Invoice PDF** – generated on first download with a built-in PDF writer, stored privately, served by
  60-second links (the ₹ sign prints as “Rs.” in the built-in fonts).

Settings (Super Admin → Partner packages → Billing rules; stored in `platform_settings`):
`resellerTrialDays` 14 · `resellerTrialCompanyLimit` 2 · `resellerPaymentTermsDays` 7 · `resellerGraceDays` 7 ·
`resellerReminderDays` [7,1,0] · `resellerTrialRetentionDays` 30 (recorded; nothing is deleted automatically) ·
`resellerWhatsappRate` / `resellerSmsRate` "0".

## Custom domains and branding

* **Branding**: partner admins edit name, colours, contacts, website, RERA number, footer, logo and the
  “Powered by” switch. `GET /api/v1/site/branding` (public, any host) tells a page who provides it.
* **Domains**: the partner adds e.g. `crm.theirbrand.com` and creates the TXT record
  `_rems-verify.crm.theirbrand.com = <token>`. The **server** checks DNS (one check per
  `DOMAIN_CHECK_COOLDOWN_SECONDS`, default 60, per domain). Platform names, IPs and local names are refused.
  Unverified claims expire after **72 hours** and can then be claimed by someone else (squatting protection).
  Verified → optionally attached to the Vercel project for SSL (`VERCEL_TOKEN` + `VERCEL_PROJECT_ID`).
* A **verified** partner domain resolves to that partner's portal from the host name only; other partners' and
  platform logins are refused there. CORS allows verified company and partner domains (negative answers are
  cached for a minute).

## Storage

| Bucket | Public | Limit | Types | Keys |
|---|---|---|---|---|
| `reseller-logos` | yes | 1 MB | PNG JPEG WEBP (no SVG) | `<reseller_id>/<uuid>.<ext>` |
| `reseller-assets` (KYC) | no | 10 MB | PDF JPEG PNG | `<reseller_id>/kyc/<uuid>.<ext>` |
| `reseller-invoices` | no | 5 MB | PDF | `<reseller_id>/invoices/<invoice_id>.pdf` |
| `agency-documents` | no | 10 MB | PDF JPEG PNG | `<company_id>/<uuid>.<ext>` |
| `property-media` | yes | 20 MB (photos 5 MB) | JPEG PNG WEBP, PDF brochures | `<company_id>/<project_id>/<uuid>.<ext>` |

The type is decided by the **file's bytes**; names and declared types are ignored. Keys are generated by the
server. Private files only through **60-second signed links** (local driver: HMAC tokens – altered → 404,
expired → 410). On Supabase the migration creates the buckets with size / type limits and one read policy on
`storage.objects` (`rems_tenant_read`, using `storage_policies.can_read_as`) – the owning partner admin / company
members only; there are no write policies (uploads go through the API).

## API

Partner portal (host `partners.<root>` or a verified partner domain; own sign-in):
`GET /me · /dashboard · /plans · /profile`, `PATCH /profile`, `GET|POST /companies`, `GET /companies/:id`,
`POST /companies/:id/status`, `GET|POST /companies/:id/documents`, `…/documents/:docId/download`,
`GET|POST /team`, `PATCH /team/:id`, `PUT /team/:id/companies`, `GET /activity`, `GET /invoices`,
`GET /invoices/:id`, `GET /invoices/:id/pdf`, `GET /notifications`, `POST /notifications/:id/read | read-all`,
`GET|PUT /branding`, `POST|DELETE /branding/logo`, `GET|POST /domains`, `POST /domains/:id/verify | primary`,
`DELETE /domains/:id`, `GET|POST /documents`, `GET /documents/:id/download`, `DELETE /documents/:id`.

Super Admin (platform host): `/platform/resellers` (list, detail, create, approve, reject, suspend, reactivate,
attach / move / detach companies, KYC list / download / review, remove domain) and
`/platform/reseller-billing` (packages, licence change, invoices, PDF, payments, void, run, settings).

Public: `GET /partners/plans`, `POST /partners/apply` (5 per hour per IP), `GET /site/branding`.
Company host: `/agency-documents`, `/property-media`.

## Screens

* **Partner portal** – dashboard (usage bar, renewal, upgrade hint; pending / suspended states), companies,
  team, licence & invoices, notifications, branding (with preview), domains, business profile, KYC, activity.
  The menu follows role and status.
* **Super Admin** – Partners (pending applications, add partner), partner detail (approve / reject / suspend /
  reactivate, licence change, companies, KYC review, domains, invoices), Licence invoices (record payment, void,
  PDF, run billing), Partner packages (+ billing rules).
* **Website** – `/partners` (packages from the database, monthly / yearly, earnings example, application form)
  and a “Partner with us” home section.

## Configuration

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `DOMAIN_VERIFY_PREFIX` | API | `_rems-verify` | TXT record name prefix |
| `DOMAIN_CHECK_COOLDOWN_SECONDS` | API | 60 | Minimum time between DNS checks per domain |
| `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` | API (secret) | – | Optional: attach verified partner domains to the Vercel project |
| `STORAGE_DRIVER` | API | `local` | `supabase` in production (needs `SUPABASE_SERVICE_ROLE_KEY`, server only) |
| `LIFECYCLE_INTERVAL_MINUTES` | API | 60 | Also runs reseller billing and domain-claim expiry |

Hosts: `partners.<root>` (portal) is reserved like `admin`; `partners`, `partner`, `reseller`, `resellers` can no
longer be chosen as company addresses.

## Deployment runbook

Production is live – **migrations first, code second**. Ask before each production step.

1. **Freeze & back up.** Supabase → Database → Backups (or `pg_dump "$DIRECT_URL" -Fc -f before-resellers.dump`
   from a trusted machine). Note the current `main` commit.
2. **Dry run.** `npm run db:verify-rollback -- <each reseller migration>` (green on the branch) and, if possible,
   apply to a Supabase branch / staging project first.
3. **Apply migrations to production** (session pooler / direct URL, never the transaction pooler):
   `DIRECT_URL=... npm run db:migrate`, then `npm run db:migrate:status`.
4. **Seed reference data** (idempotent – only adds what is missing: partner packages, Finance/Support roles,
   permissions, reseller settings): `npm run db:seed`. ⚠ The seed also creates the demo partner `metro`
   (`metro.admin@example.com`); remove it afterwards in production if not wanted.
5. **Verify in SQL** (Supabase SQL editor):
   ```sql
   select jobname, schedule, command from cron.job where jobname = 'reseller-billing-daily';   -- 1 row
   select id, public, file_size_limit from storage.buckets where id like 'reseller-%' or id in ('agency-documents','property-media'); -- 5 rows
   select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'rems_tenant_read'; -- 1 row
   select count(*) from pg_policies where schemaname = 'public' and tablename like 'reseller%';  -- > 25
   select app_private.reseller_billing_run();  -- returns counts, no error
   ```
   If pg_cron is not enabled on the project: Database → Extensions → enable `pg_cron`, then
   `select cron.schedule('reseller-billing-daily', '30 0 * * *', 'select app_private.reseller_billing_run()');`
   (the API scheduler covers billing in the meantime).
6. **Deploy the API** (new env vars as needed, `STORAGE_DRIVER=supabase`).
7. **Deploy the web apps**: new Vercel project for `apps/reseller` on `partners.<root>`; redeploy marketing,
   super-admin and tenant. Partner custom domains: CNAME to the reseller project; optional automatic attachment
   via `VERCEL_TOKEN` / `VERCEL_PROJECT_ID`.
8. **Smoke test**: apply as a partner on the website → approve in Super Admin → register a builder in the portal →
   open the builder → record a test payment on a test partner and void it.
9. **Merge** `feature/reseller-module` → `main` and push (commit author = the Vercel account owner on Hobby).

## Rollback

Code first (redeploy the previous `main`), then the database **in reverse order**, as the owner:

```bash
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261122000000_reseller_storage.down.sql
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261121000000_reseller_billing.down.sql
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261120000000_reseller_onboarding.down.sql
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/rollbacks/20261119000000_reseller_core.down.sql
```

Each script runs in one transaction, restores the functions it replaced (`current_company_id`,
`set_company_owner`, the Phase 1 reseller guard), unschedules the pg_cron job, forgets the migration in
`_prisma_migrations`, and **deletes the reseller data** (take a backup first). Storage buckets are kept (they
may hold files). Partner support users inside companies are kept but disabled. Every script is proven by
`npm run db:verify-rollback`: apply → rollback → schema fingerprint identical → apply again → `schema.prisma`
still matches.

## Tests and security audit

Integration tests use a throwaway PostgreSQL 17 (UTC, like Supabase) with the real migrations, seed and real
tokens (`npm test`). Latest run: **468 passed / 468** (349 before the module).

| File | Tests | Covers |
|---|---|---|
| `reseller-core.test.ts` | 39 | cross-partner / cross-company access (API + RLS), forged contexts, privilege escalation, suspension & reactivation, links, domains, invoices, payments, KYC |
| `reseller-onboarding.test.ts` | 23 | application → approval → portal, trial cap, team, assignments, pause / resume, host isolation, Support vs manage |
| `reseller-billing.test.ts` | 18 | billing maths (monthly, annual, custom), catch-up, idempotent runs, reminders, overdue, auto-suspension, payments (idempotency, UTR, overpayment), void, manual suspension, packages, usage |
| `reseller-domains.test.ts` | 14 | branding, TXT verification, cooldown, squatting, host resolution, CORS |
| `reseller-storage.test.ts` | 12 | content checks, size limits, signed-link tampering / expiry, cross-tenant files, invoice PDF, property media, storage read rule |
| `security-audit.test.ts` | 13 | live HTTP audit (below) |

**Live security audit** (`security-audit.test.ts`, real HTTP server): every reseller endpoint × 11 identities
(anonymous, Super Admin, Finance, Support, partner admin A, partner staff A, partner admin B, builder owners A/B,
direct owner, direct broker) – no 5xx, every unauthorised call refused; random / malformed / injected ids;
forged tokens (wrong secret, `alg: none`, expired, wrong issuer / audience, anon role, tampered payload, garbage);
Host / forwarded-header tricks; SQL-ish search input; mass assignment; markup in host names / slugs; JSON > 1 MB
(413), malformed JSON (400), uploads over the limit (413), extra files / fields (400); signed-link tampering;
security headers (CSP, HSTS, nosniff, referrer policy, COOP, no `X-Powered-By`); error bodies without internals;
CORS (foreign / look-alike / `null` origins refused, no credentials).

Findings and fixes:

| Finding | Severity | Fix |
|---|---|---|
| Pausing another partner's company answered 409 instead of 404 | low (no data, consistency) | visibility check first → 404 |
| Marking an unknown notification read answered 200 | low | 404 |
| KYC list for a non-existent partner answered 200 `[]` | low | 404 |
| `npm audit`: `effect` ≤ 3.22.0 ReDoS (via Prisma CLI, form resolvers) – 3 high | high (build-time only) | `overrides.effect = ^3.22.5` |
| `npm audit`: `minimatch` ReDoS via typescript-eslint – 7 moderate | moderate (lint only) | `npm audit fix` |
| Earlier phases: partial updates cleared unsent fields; audit appends needed read access; RLS refusals were 500 | medium | fixed in phases 4–5 |

`npm audit` after the fixes: **0 vulnerabilities**.

## Decisions and known limits

* Decided: builders provided by a partner have no platform subscription; access follows the partner.
* Billing choices (changeable): in advance; due 7 days after issue; annual 10× incl. extras; companies counted at
  invoice time (additions mid-period are billed next invoice – on annual plans effectively at renewal); plan
  changes from the next invoice (no proration); automatic reactivation only when nothing is overdue.
* Not in this module: partner → platform support ticket API and screens (table and RLS exist), WhatsApp / SMS
  sending (usage metering is ready), Razorpay for licence payments (manual UPI / bank for now), public property
  listing pages (“Powered by” shows on sign-in and in the apps).
* Pre-existing, reported, not changed: `PATCH /company` (and the Super Admin company edit) clears profile fields
  that are not sent.
* Supabase-only parts (buckets, storage policy, pg_cron) are skipped by the test database; verify them in step 5.
