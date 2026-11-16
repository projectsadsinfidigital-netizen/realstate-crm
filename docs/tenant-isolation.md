# Tenant isolation

Companies share one database. Isolation is enforced in **four independent layers**, so a bug in one
layer does not expose another company's data.

## 1. Tenant comes from the host, never from the client

`middleware/tenant-resolver.ts` maps the request host to a company:

| Host | Result |
|---|---|
| `PLATFORM_ROOT_DOMAIN`, `www.` + root, (`127.0.0.1` when root is `localhost`) | platform |
| `<slug>.<root>` (one label) | company by `companies.slug` |
| anything else | company owning that **verified** row in `domains` |
| platform host + `X-Tenant-Slug` | company by slug — only if `ALLOW_TENANT_HEADER=true` (refused in production) |

Unknown host → `404 TENANT_NOT_FOUND`. Company not `ACTIVE` → `403 TENANT_INACTIVE` (data kept).
A `companyId` in a body or query string is ignored (zod schemas strip unknown keys; services take the
company id from `req.tenant`). Tests: `tenant-resolver.test.ts`, `tenant-isolation.test.ts`.

## 2. Membership check

A valid Supabase token is not enough: the user must have a `users` row **in the resolved company**
(`403 NOT_A_MEMBER` otherwise). A Company A token used on Company B's host is rejected.

## 3. Application filters

Services always include `companyId` in their queries and look records up with
`{ id, companyId }`. A record of another company returns **404**, so its existence is not revealed.

## 4. PostgreSQL Row Level Security

`prisma/migrations/20261116000100_security_rls/migration.sql`:

* Role **`app_api`** (`NOLOGIN NOBYPASSRLS`). The API switches to it at the start of every transaction:

  ```sql
  SELECT set_config('role', 'app_api', true),
         set_config('app.access_mode', 'tenant', true),   -- or 'platform' | 'system'
         set_config('app.company_id', '<uuid>', true);
  ```

  `true` = transaction-local, so nothing leaks to the next request through the connection pooler.
* Policy on every tenant table:
  `company_id = app_private.current_company_id() OR app_private.cross_tenant_allowed()`.
  `current_company_id()` returns a value **only** in `tenant` mode; `cross_tenant_allowed()` is true only in
  `platform` / `system` mode. With no mode set, `app_api` sees nothing.
* `companies`: a tenant can read only its own row and cannot change it.
* `plans`, `plan_features`, `permissions`: readable by all, writable only in platform/system mode.
* `audit_logs`: `app_api` has `SELECT, INSERT` only (append-only).

### Access modes in code (`apps/api/src/shared/db.ts`)

| Helper | Mode | Use |
|---|---|---|
| `db.tenant(companyId, fn)` | tenant | All company endpoints |
| `db.platform(fn)` | platform | Super Admin endpoints — always through `withPlatformAccess()` which writes an audit row in the same transaction |
| `db.system(fn)` | system | Pre-tenant lookups only: host → company, token → platform user, health check |

An ESLint rule forbids `new PrismaClient()` anywhere in the API except `shared/db.ts`.

## Database integrity (also cross-company)

* Child tables reference parents with **composite foreign keys** `(parent_id, company_id)` — a layout
  cannot point at another company's project, a property at another company's layout, etc.
* Triggers: `user_roles` must join a user and a role of the same company; `role_permissions` cannot grant a
  platform permission to a company role (and copy `company_id` for RLS).

## Supabase Data API

`anon` and `authenticated` lose all privileges on `public` tables, sequences and functions (also for future
objects). The browser's anon key therefore cannot read data even if someone calls the Data API directly.

## Tests that prove it (`apps/api/src/test/rls.test.ts`)

* queries run as `app_api` (`SELECT current_user`)
* no `where` clause → only own rows, for projects, properties, layouts, customers, users, roles, subscriptions
* inserting/updating/deleting another company's rows fails or affects 0 rows
* moving a row to another company fails
* composite FK and trigger violations
* audit log is append-only
* **schema guard:** every table with a `company_id` column must have RLS enabled and a policy — a new
  table without RLS fails the build.

## Adding a new tenant table (checklist)

1. Add `companyId` + `@@unique([id, companyId])`; reference parents with `(parentId, companyId)`.
2. Add the table to the RLS loop in a new migration (copy the policy statement).
3. Grants are automatic (default privileges). Revoke `DELETE`/`UPDATE` for immutable financial tables.
4. Use `db.tenant()` in the service; filter by `companyId` explicitly anyway.
5. Add an isolation test.
