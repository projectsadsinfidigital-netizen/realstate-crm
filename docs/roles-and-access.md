# Roles and access

Five kinds of user, each enforced on the server (middleware + services) and, where it matters, by the
database (RLS policies and triggers). The UI only hides what a user cannot use.

| Spec role | Role key(s) | Where | What they can do |
|---|---|---|---|
| `platform_super_admin` | `SUPER_ADMIN` | `admin.<domain>` only | Companies, plans, subscriptions, payments, settings, platform audit log. Can change a company's owner. Never has company permissions. |
| `tenant_owner` | `OWNER` | `<company>.<domain>` | Everything in the company, always (also permissions added in later versions). The only user who can manage roles. Exactly one per company. |
| `tenant_admin` | `COMPANY_ADMIN`, `MANAGER`, `ASSISTANT`, `ACCOUNTANT`, custom roles | company | Whatever the owner allows. The four built-in roles are ready-made permission sets the owner can edit. |
| `broker` | `BROKER` | company | Only the projects assigned to them (and their properties); their own bookings, downline and commission. |
| `customer` | `CUSTOMER` | company | Only their own bookings, payments, receipts and ownership (customer portal). |

`GET /auth/me` returns `memberKind` (`OWNER` / `ADMIN` / `BROKER` / `CUSTOMER`) and `isOwner`.

## Tenant owner

* `companies.owner_user_id` points at the owner; they hold the `OWNER` role and nothing else.
* Whoever registers the company becomes its owner. For companies that existed before this change, the
  earliest active Company Admin was made owner by the migration (the demo companies use
  `<slug>.owner@example.com`).
* The owner **cannot be disabled, demoted or given other roles**, and only the owner can edit the owner's
  own name. Nobody can be given the `OWNER` role through user management (`OWNER_ROLE_RESERVED`).
* Database triggers enforce the same, even with full database access:
  * a user who is a company owner cannot be set to anything but `ACTIVE`
  * the `OWNER` role can only be held by `companies.owner_user_id`, and cannot be removed from them
  * once set, a company's owner cannot be cleared; a new owner must be an active member who is not a
    broker or customer; the owner must belong to the same company (foreign key)
* **Ownership transfer** – `POST /company/owner/transfer { userId, reason? }` (owner only) or
  `PATCH /companies/:id/owner` (Super Admin). The new owner must be an active team member. They get the
  `OWNER` role only; the previous owner stays on as Company Admin. Audited as `OWNERSHIP_TRANSFERRED`
  (cross-tenant when the Super Admin does it). Tenant mode cannot write the `companies` table, so the
  change goes through the `app_private.set_company_owner()` function, which only touches the caller's
  own company.

## Owner controls admin permissions

* `roles:manage` is **owner-only**: it is dropped at sign-in for anyone else even if a role row contains
  it, and it cannot be granted to any role (`OWNER_ONLY_PERMISSION`).
* `PATCH /roles/:id { permissions, name?, description? }` edits an admin role. Built-in admin roles keep
  their name; `OWNER`, `BROKER` and `CUSTOMER` are fixed (`ROLE_LOCKED`).
* `DELETE /roles/:id` removes an unused custom role (`ROLE_IN_USE` while anyone has it).
* Changes apply on the user's next request (the sign-in cache is cleared on every write).
* Every change is audited (`ROLE_CREATED`, `ROLE_UPDATED` with added/removed permissions, `ROLE_DELETED`).

## User management rules (`/users`)

* Broker and customer roles stand alone; team roles can be combined (`ROLE_COMBINATION`).
* You can only assign roles whose permissions you hold, and only change users whose permissions you hold
  (a user with `users:manage` cannot disable someone with more access).
* You cannot disable yourself. There is no "last admin" rule any more – the owner always exists.

## Broker project assignments

* Table `broker_projects` (broker, project, who assigned, when). `PUT /brokers/:id/projects
  { projectIds }` replaces the list (`brokers:manage`). The broker is notified of new projects; changes
  are audited as `BROKER_PROJECTS_CHANGED`.
* New brokers start with **no** projects; new projects are not assigned automatically. Brokers that
  existed before this change were assigned to every project they could already see.
* Enforcement:
  * **API** – project, layout and property lists show assigned projects only.
  * **Database** – when a broker is signed in, every transaction sets `app.broker_id`. A `RESTRICTIVE`
    RLS policy on `projects`, `layouts` and `properties` then hides everything outside the broker's
    assigned projects – so a forgotten filter cannot leak inventory. Projects where the broker already has
    a booking stay readable, so their booking history keeps working after an assignment is removed.
  * The scope is carried per request with `AsyncLocalStorage` (`apps/api/src/shared/request-scope.ts`);
    `db.tenant()` reads it automatically.
