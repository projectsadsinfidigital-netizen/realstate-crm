# Package limits

Each plan (package) has a limit per resource. The Super Admin can override any limit for a single
company. The **effective limit** is the company override if there is one, otherwise the plan value.

| Key | What is counted | Error code when full |
|---|---|---|
| `projects` | Projects that are not archived | `PROJECT_LIMIT_REACHED` |
| `admins` | Active team members (any admin role) – **the owner is not counted**, nor brokers or customers | `ADMIN_LIMIT_REACHED` |
| `brokers` | Broker logins that are not disabled | `BROKER_LIMIT_REACHED` |
| `customers` | Customer records with status Active | `CUSTOMER_LIMIT_REACHED` |
| `properties` | Plots / units that are not cancelled | `PROPERTY_LIMIT_REACHED` |
| `storageMb` | Size of uploaded documents that are not archived | `STORAGE_LIMIT_REACHED` |

Values: **empty / `null` = unlimited**, **`0` = not included**, **n = at most n**.
Errors are HTTP 403 with `details: { limit, max, used }`.

## Where they are stored

* `plan_limits (plan_id, limit_key, max_value)` – one row per plan and key. No row = unlimited.
  Adding a new kind of limit needs no schema change.
* `tenant_limit_overrides (company_id, limit_key, max_value, reason, set_by_id, set_at)` – only the
  platform can write it (RLS); a company can read its own. Every change is also written to the audit
  log (`TENANT_LIMIT_OVERRIDE_SET` / `_CLEARED`, cross-tenant) with the old and new value and the reason.

## Enforcement (no race conditions)

`assertWithinLimit(tx, companyId, key, adding)` runs inside the same transaction as the insert it
protects. It first takes a transaction-scoped advisory lock for *(company, limit)*, then counts. A
second request for the same company and limit waits until the first commits, then counts the new row –
so two simultaneous requests can never both use the last slot. (Tested with 5 and 6 parallel requests.)

Checked when: creating a project / property / customer / broker / user, uploading a document, restoring
an archived project, re-activating a customer or user, and changing a user's role into another group.

Creating a login involves Supabase Auth between two transactions, so users and brokers are checked
once before the login is created and again (locked) in the transaction that inserts them.

## Downgrades and lowered limits

Nothing is ever deleted or hidden. If a company is above a limit (after a downgrade or a lowered
override), existing records stay usable and only **new** records of that kind are refused until use
drops below the limit or the limit is raised. The usage bars show "Over the limit" in that case.

## Screens

* **Owner dashboard** – "Plan usage" card with bars (amber at 80 %, red when full) and "See upgrade
  options". Shown to whoever has `subscription:manage` (the owner by default).
* **Plan & billing** – the same bars plus the plan cards.
* **Super Admin → Plans** – edit each plan's limits; buttons fill in the sample values below.
* **Super Admin → Company** – usage bars with "Change" per limit (custom number, unlimited, or back to
  the plan value; reason required) and the history of changes.

## Sample values (not applied automatically)

| | Projects | Admins | Brokers | Customers |
|---|---|---|---|---|
| Starter | 5 | 1 | 5 | 100 |
| Business | 20 | 3 | 20 | 500 |
| Enterprise | unlimited | 10 | 100 | unlimited |

The seeded plans (Basic, Commercial, Enterprise) start **unlimited**, as agreed earlier. Apply limits in
Super Admin → Plans.

## API

| Endpoint | Who |
|---|---|
| `GET /subscriptions` → `usage: { planName, used, limits, planLimits, overrides }` | company (`subscription:manage`) |
| `PATCH /plans/:id { limits: { projects: 20, customers: null, … } }` – keys left out are unchanged | Super Admin |
| `PATCH /companies/:id/limits { action: 'SET', key, max, reason }` / `{ action: 'CLEAR', key, reason }` | Super Admin |
| `GET /companies/:id/limits/history` | Super Admin |
