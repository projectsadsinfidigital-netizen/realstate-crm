# Real Estate Management SaaS

Multi-tenant SaaS for real estate companies: projects, layouts, plots / flats / commercial units, customers,
ownership, bookings, payments, brokers and commissions, documents and reports.
**Not a lead-management CRM.**

Each company works in its own isolated workspace (`<company>.yourdomain.com`); the platform owner manages
companies, plans and subscriptions from the Super Admin panel (`admin.yourdomain.com`). The public website with pricing and registration is `yourdomain.com`.

| Layer | Tech |
|---|---|
| Web | React 19, TypeScript, Vite, Tailwind CSS 4, shadcn/ui-style components, React Router, TanStack Query, React Hook Form, Zod, Lucide |
| API | Node.js, Express 5, TypeScript, Zod, Prisma 7 (pg driver adapter), jose |
| Platform | Supabase: PostgreSQL (with Row Level Security), Auth, Storage |
| Tests | Vitest, Supertest, embedded PostgreSQL 17 (no Docker) |

## Quick start

```bash
cp .env.example .env        # fill in your Supabase project values (see docs/deployment.md)
npm install
npm run db:migrate          # apply migrations (incl. RLS)
npm run db:seed             # plans, super admin, 2 demo companies
npm run dev:api             # http://localhost:4000/api/v1   – docs: /api/v1/docs
npm run dev:marketing       # public website     http://localhost:5173
npm run dev:tenant          # company workspace  http://sunrise.localhost:5174
npm run dev:admin           # Super Admin panel  http://admin.localhost:5175
```

Open `http://sunrise.localhost:5174` (Company A), `http://greenfield.localhost:5174` (Company B),
`http://admin.localhost:5175` (Super Admin) or `http://localhost:5173` (public website). Demo logins: `superadmin@example.com`,
`sunrise.owner@example.com` (company owner), `sunrise.admin@example.com`, `sunrise.manager@example.com`, `sunrise.broker@example.com`, … with the password you set in `SEED_DEMO_PASSWORD`.

## Commands

| Command | What |
|---|---|
| `npm test` | API test suite (starts its own throwaway Postgres – no Supabase needed) |
| `npm run typecheck` | TypeScript, all packages |
| `npm run lint` | ESLint |
| `npm run build` | shared-types → API (`apps/api/dist`) → marketing, super-admin, tenant (`apps/*/dist`) |
| `npm run db:migrate` / `db:seed` / `db:generate` | database |
| `npm run build:legacy` | the old prototype in `client/` (current Vercel deployment) |

## Repository

```
apps/api            Express API (modules: auth, users, roles, companies, audit-logs, subscriptions …)
apps/marketing      public website: home, pricing, registration (yourdomain.com)
apps/super-admin    platform Super Admin panel (admin.yourdomain.com)
apps/tenant         company workspace for owner, admins, brokers, customers (<company>.yourdomain.com)
packages/shared-types  permission catalogue, roles, enums, DTOs, zod schemas (validation)
packages/ui         shared React components, layout, sign-in, API client, hooks
packages/utils      money / date formatting, PDF documents
prisma/             schema, migrations (incl. RLS), seed
docs/               architecture, database, API, tenant isolation, security, deployment
client/, shared/    legacy browser-only prototype – not used by the new app
```

## Documentation

* [Architecture](docs/architecture.md)
* [Payment workflow](docs/payment-workflow.md)
* [Property management](docs/property-management.md)
* [Booking workflow](docs/booking-workflow.md)
* [Commission engine](docs/commission-engine.md)
* [Roles and access](docs/roles-and-access.md)
* [Package limits](docs/package-limits.md)
* [Installment reminders](docs/reminders.md)
* [Tenant isolation](docs/tenant-isolation.md)
* [Database](docs/database.md)
* [API](docs/api.md)
* [Security](docs/security.md)
* [Deployment](docs/deployment.md)

## Status

* **Phase 1** foundation – Supabase auth, tenant resolution, RBAC, row-level security, isolation tests.
* **Phase 2** SaaS platform – public sign-up with 14-day trial, plans (monthly/annual + savings), checkout with
  18 % GST (exclusive), test-mode payments, renewal/plan change/cancel, 7-day grace, expiry → read-only,
  invoices, plan limits & modules, Super Admin dashboard/companies/plans/subscriptions/payments/settings,
  company user management. See [payment workflow](docs/payment-workflow.md).
* **Phase 3** real estate core – projects, layouts, property inventory (unit-converted pricing, bulk plots,
  status with optimistic locking, CSV), customers with KYC references, ownership & transfers, private
  documents, real-data dashboard. See [property management](docs/property-management.md).
* **Phase 4** bookings & finance – booking wizard with plot-grid selection, double-booking protection,
  confirmation & allotment letter, payments with verification and PDF receipts, reversals, installment
  schedules with reminders, price adjustments and cancellations with approval, refunds, sale completion with
  ownership, customer portal. See [booking workflow](docs/booking-workflow.md).
* **Phase 5** brokers & commission – broker registration with referral codes, network org chart, P1–P3 levels
  with effective-dated rates (P1 = 2 %), idempotent commission ledger, upline (stacked/split, off by default),
  approvals, payouts, clawbacks, promotions, broker dashboard, notifications. See
  [commission engine](docs/commission-engine.md).
* **Phase B** roles & access – tenant owner (protected, transferable), owner-controlled admin permissions, broker project assignments enforced by RLS. See [roles and access](docs/roles-and-access.md).
* **Phase C** package limits – per-plan limits for projects, admin users, brokers, customers, properties and storage; Super Admin overrides with reason and audit; race-safe enforcement; usage bars. See [package limits](docs/package-limits.md).
* **Customer statement** – per-customer account statement (bookings, installment schedule, payments, refunds, overdue) on screen, as PDF and as Excel/CSV; customers can download their own from the portal.
* **Reminders & dashboard** – automatic installment reminders (email + portal, log, settings, manual send); dashboard with collections, overdue, items needing attention and collections due. See [reminders](docs/reminders.md).
