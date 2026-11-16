# Architecture

## Product scope

A multi-tenant **real estate management** SaaS: projects, layouts, property inventory, customers,
ownership, bookings, payments, brokers, commissions, documents and reports.
It is **not** a lead-management CRM — there are no lead, pipeline or campaign features.

## Shape: modular monolith

```
Browser (React SPA)
   │  1. sign in / refresh / sign out ──────────────► Supabase Auth
   │  2. REST + Bearer access token
   ▼
Express API (apps/api)  ── one process, one module per business area
   │  tenant resolution → token verification → membership → subscription → RBAC
   │  every query: BEGIN; SET ROLE app_api; set app.company_id; …; COMMIT
   ▼
Supabase PostgreSQL (Row Level Security on every tenant table)
Supabase Storage (private buckets, signed URLs)            ← Phase 3
```

* **Supabase** provides managed Postgres, Auth and Storage. It is infrastructure only:
  the browser never queries tables through the Supabase Data API (those roles have no table grants).
* **Express + Prisma** own all business logic and data access.
* **React** is a thin client: no business rules, no trusted values.

## Repository layout

```
apps/
  api/                 Express + TypeScript API
    src/
      config/          env validation (zod)
      middleware/      request id, tenant resolver, authenticate, subscription guard, errors
      modules/<name>/  routes · controller · service · tests (one folder per business module)
      shared/          db.ts (tenant-scoped transactions), errors, validation, request context
      docs/            OpenAPI document
      routes/          /api/v1 router assembly
      test/            test DB bootstrap, helpers, cross-cutting isolation tests
      generated/       Prisma client (generated, git-ignored)
  web/                 React + Vite + Tailwind (shadcn/ui-style components)
    src/
      app/             router
      components/      ui (primitives), common (StatusBadge, EmptyState, Pagination…), layout
      features/        authentication, dashboard, settings, super-admin, … (one folder per module)
      lib/             supabase client, tenant detection, utils
      services/        API client
packages/
  shared-types/        roles, permission catalogue, enums, DTOs, zod request schemas
prisma/
  schema.prisma        data model
  migrations/          SQL migrations (init + hand-written security/RLS)
  seed.ts              idempotent dev seed: plans, super admin, 2 demo companies
docs/                  this documentation
client/, shared/       LEGACY browser-only prototype (see "Legacy prototype" below)
```

## Request lifecycle (company host)

| Step | Where | What |
|---|---|---|
| 1–4 | `middleware/tenant-resolver.ts` | Host → company (slug or verified custom domain); company must be `ACTIVE` |
| 5 | `modules/auth/token-verifier.ts` | Verify Supabase JWT: signature (JWKS or HS256), expiry, issuer, audience, not anonymous |
| 6 | `middleware/authenticate.ts` | Find the app user **in this company** by Supabase user id; must be `ACTIVE` |
| 7 | same | Load latest subscription → `FULL` or `READ_ONLY` access |
| 8 | same | Attach actor (user, roles, permission set) to the request |
| 9 | `shared/db.ts` | Services run inside `db.tenant(companyId, …)`; RLS enforces the company scope |

Writes on a `READ_ONLY` subscription return **402 SUBSCRIPTION_INACTIVE**; reads keep working.

## Contexts

| Host | Context | Who | DB mode |
|---|---|---|---|
| `yourdomain.com` / `localhost` | PLATFORM | Super Admin (user with `company_id = NULL`) | `platform` (audited) |
| `<slug>.yourdomain.com` / `<slug>.localhost` | COMPANY | Company users | `tenant` |
| verified custom domain | COMPANY | Company users | `tenant` |

Super Admins are **not** implicitly members of companies. Cross-tenant access happens only through
platform endpoints, and each one writes an audit record (`is_cross_tenant = true`) against the company
it touched — visible in that company's own audit log.

## Authentication model

* Passwords, sessions, refresh-token rotation and reuse detection: **Supabase Auth**.
  The API never receives a password and keeps no refresh-token table.
* The API trusts only the verified access token's `sub` (Supabase user id) and maps it to
  a `users` row inside the resolved company. One Supabase identity can belong to several companies
  (one `users` row per company).
* Spec endpoints `POST /auth/login`, `/auth/refresh`, `/auth/logout` are provided by Supabase Auth
  (`supabase.auth.signInWithPassword`, automatic refresh, `signOut`). `POST /auth/register`
  (company self-registration) is Phase 2.

## Authorization (RBAC)

* Permission catalogue in `packages/shared-types/src/permissions.ts`, seeded into `permissions`.
* Each company gets its own copy of the seven built-in roles (`OWNER`, four admin presets, `BROKER`,
  `CUSTOMER`); `SUPER_ADMIN` is a platform role. Only the company owner manages roles. Details:
  [roles and access](roles-and-access.md).
* Only permissions whose scope matches the context count (a company role can never yield
  `platform:*` permissions — also enforced by a database trigger).
* Checks run on the server (`requirePermission`). The UI hides what you cannot use, for convenience only.
* `self:broker` / `self:customer` mark roles whose data is limited to their own records. Brokers are also
  limited to their assigned projects, in the API and by a restrictive RLS policy.

## Legacy prototype

`client/` and `shared/` are the earlier browser-only prototype (data in `localStorage`, includes
lead/CRM screens that are out of scope). They are untouched so the existing Vercel demo keeps working
(`npm run build:legacy`). They will be removed once the new web app reaches feature parity; nothing in
`apps/` or `packages/` depends on them.

## Phase status

| Phase | Status |
|---|---|
| 1 Foundation (monorepo, schema, auth, tenant resolution, RBAC, isolation tests) | **done** |
| 2 SaaS platform (registration, plans, billing with GST, lifecycle, entitlements, Super Admin) | **done** – mock payment provider; see `payment-workflow.md` |
| 3 Real estate core (projects, layouts, inventory, customers, ownership, documents, dashboard) | **done** – see `property-management.md` |
| 4 Booking & finance | next |
| 5–8 | not started |

Super Admin pages not built yet: Domains (custom-domain verification), Platform administrators, Support tickets,
platform Reports – the tables exist; screens come with Phase 6/8.
