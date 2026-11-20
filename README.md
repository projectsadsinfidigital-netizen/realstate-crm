# Real Estate Management SaaS

Multi-tenant SaaS for real estate companies: projects, layouts, plots / flats / commercial units, customers,
ownership, bookings, payments, EMIs and reminders, brokers and commissions, documents and reports.
**Not a lead-management CRM.**

Each company works in its own isolated workspace (`<company>.yourdomain.com`). The platform owner manages
companies, plans and subscriptions from the Super Admin panel (`admin.yourdomain.com`). The public website with
pricing and registration is `yourdomain.com`.

| Layer | Tech |
|---|---|
| Web | React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, React Hook Form, Zod, Lucide |
| API | Node.js, Express 5, TypeScript, Zod, Prisma 7 (pg driver adapter), jose |
| Platform | Supabase: PostgreSQL (with Row Level Security), Auth, Storage |
| Tests | Vitest, Supertest, embedded PostgreSQL 17 (no Docker) |

---

## Run it locally – step by step

About 15 minutes the first time. You need **one Supabase project** (free tier is fine); everything else runs on
your machine.

### 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| [Node.js](https://nodejs.org) | **22.12 or newer** | `node -v` |
| npm | 10+ (comes with Node) | `npm -v` |
| Git | any | `git --version` |
| Browser | Chrome, Edge or Firefox (they open `*.localhost` addresses without any setup) | |
| [Supabase](https://supabase.com) account | free | |

### 2. Get the code and install

```bash
git clone https://github.com/projectsadsinfidigital-netizen/realstate-crm.git
cd realstate-crm
git checkout feature/saas-platform     # until it is merged into main
npm install                            # also generates the Prisma client
```

### 3. Create the Supabase project

1. In Supabase, **New project**. Pick the region closest to your users (for India: **Mumbai, ap-south-1**).
   Save the **database password** you choose – you need it below.
2. Collect these values:

| You need | Where in the Supabase dashboard |
|---|---|
| Project URL `https://<ref>.supabase.co` | Project Settings → API (or **Connect**) |
| Publishable / `anon` key | Project Settings → API Keys |
| Secret / `service_role` key | Project Settings → API Keys (**server only – never put it in a `VITE_` variable**) |
| Transaction pooler connection string (port **6543**) | **Connect** → Connection string → Transaction pooler |
| Session pooler connection string (port **5432**) | **Connect** → Connection string → Session pooler |

### 4. Create the `.env` file

Copy the template to the **repository root** (one file serves the API, Prisma, the seed and all web apps):

```bash
cp .env.example .env        # Windows (PowerShell / cmd): copy .env.example .env
```

Fill in at least these lines – everything else can keep its default for local development:

```ini
DATABASE_URL="postgresql://postgres.<ref>:<db-password>@aws-0-<region>.pooler.supabase.com:6543/postgres"
DIRECT_URL="postgresql://postgres.<ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres"

SUPABASE_URL="https://<ref>.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="<secret key>"        # used by the seed to create demo logins
SEED_DEMO_PASSWORD="<choose a password, 8+ characters>"

VITE_SUPABASE_URL="https://<ref>.supabase.co"
VITE_SUPABASE_ANON_KEY="<publishable / anon key>"
```

> `.env` is git-ignored. Never commit it and never paste the secret key or database password anywhere public.
> If your database password contains special characters (`@ : / # ?`), URL-encode them in the two connection strings.

### 5. Create the database tables and demo data

```bash
npm run db:migrate          # creates all tables, row-level security and triggers
npm run db:seed             # plans, the Super Admin, 2 demo companies with demo logins
```

`npm run db:migrate:status` shows which migrations are applied. Both commands are safe to run again.

### 6. Start the apps

Each command runs in its own terminal window and keeps running:

```bash
npm run dev:api             # API                 http://localhost:4000/api/v1  (docs: /api/v1/docs)
npm run dev:tenant          # company workspace   http://sunrise.localhost:5174
npm run dev:admin           # Super Admin panel   http://admin.localhost:5175
npm run dev:reseller        # partner portal      http://partners.localhost:5176
npm run dev:marketing       # public website      http://localhost:5173
```

You only need the API plus the app you want to use. The web apps forward `/api` calls to the API on port 4000.

### 7. Sign in

Every demo login uses the password you set in `SEED_DEMO_PASSWORD`.

| Open | Sign in as | You get |
|---|---|---|
| http://admin.localhost:5175 | `superadmin@example.com` | Super Admin: companies, plans, subscriptions, payments |
| http://sunrise.localhost:5174 | `sunrise.owner@example.com` | Company owner – full access |
| | `sunrise.admin@example.com` | Company admin |
| | `sunrise.manager@example.com`, `sunrise.accountant@example.com`, `sunrise.assistant@example.com` | Staff roles |
| | `sunrise.broker@example.com` | Broker – only assigned projects, own commissions |
| | `sunrise.customer@example.com` | Customer portal – own bookings, payments, statement |
| http://greenfield.localhost:5174 | `greenfield.owner@example.com` (same pattern as above) | Second company – its data is fully separate |
| http://partners.localhost:5176 | `metro.admin@example.com` | Partner (reseller) admin – companies, team, licence, branding, domains |
| | `metro.staff@example.com` | Partner staff – only the companies assigned to them |

A company login works only on its own company address, and the Super Admin login only on the admin panel – that
separation is intentional.

**Change `SEED_DEMO_PASSWORD` and re-run `npm run db:seed` before sharing the environment with anyone.**

---

## Troubleshooting

| You see | Fix |
|---|---|
| `Invalid environment configuration: …` when starting the API | A required `.env` value is missing or malformed – the message names it. |
| "This site can't be reached" | That app's dev server isn't running (or the port is taken). Start the matching `npm run dev:*`. |
| "Cannot reach the server" on the login page | The API isn't running – `npm run dev:api`. |
| "Supabase is not configured" on the login page | `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are empty. Fill them in and **restart** the web app. |
| "Invalid login credentials" | Run `npm run db:seed` (needs `SUPABASE_SERVICE_ROLE_KEY` and `SEED_DEMO_PASSWORD`). |
| "Too many sign-in attempts" | Supabase limits sign-ins per network (about 30 per 5 minutes). Wait a few minutes. |
| "Company not found" / wrong company | Check the address: `sunrise.localhost:5174`, not `localhost:5174`. On plain `localhost` the login page offers a development workspace picker. |
| `*.localhost` doesn't open (e.g. Safari) | Use Chrome / Edge / Firefox, or add `127.0.0.1 sunrise.localhost admin.localhost` to your hosts file. |
| Migration fails with a connection / timeout error | `DIRECT_URL` must be the **session pooler (5432)** or direct connection, not the transaction pooler. |
| `prepared statement … already exists` | `DATABASE_URL` should be the **transaction pooler (6543)**. |
| `npm install` fails on the engine check | Upgrade Node to 22.12+. |

---

## Tests and quality checks

```bash
npm test                # API test suite – starts its own throwaway PostgreSQL, no Supabase needed
npm run typecheck       # TypeScript, all packages
npm run lint            # ESLint
npm run build           # production builds: shared-types → API → marketing, super-admin, tenant
```

The first `npm test` downloads an embedded PostgreSQL binary, so it takes longer. The suite covers tenant
isolation, row-level security, roles, limits, bookings, finance, commissions and security checks (forged tokens,
rate limiting, headers, CORS, injection-style input, privilege escalation).

## All commands

| Command | What |
|---|---|
| `npm run dev:api` / `dev:tenant` / `dev:admin` / `dev:reseller` / `dev:marketing` | Run one app in development mode |
| `npm run db:verify-rollback -- <migration>` | Prove a migration's rollback script on a throwaway database |
| `npm test` | API test suite |
| `npm run typecheck` · `npm run lint` · `npm run build` | Quality checks and production build |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:migrate:status` | Show applied / pending migrations |
| `npm run db:seed` | Plans, Super Admin and demo companies |
| `npm run db:generate` | Regenerate the Prisma client after editing `prisma/schema.prisma` |
| `npm run build:legacy` | The old prototype in `client/` (current Vercel deployment) |

## Optional settings (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `EMAIL_PROVIDER` | `log` | `log` records installment reminders without sending; `resend` sends them (needs `RESEND_API_KEY`, `EMAIL_FROM`). |
| `STORAGE_DRIVER` | `local` | `local` stores documents in `./uploads`; `supabase` uses a private bucket (needs the secret key). |
| `PAYMENT_PROVIDER` | `mock` | Test-mode subscription payments. Razorpay is not integrated yet. |
| `VITE_TURNSTILE_SITE_KEY` | empty | Shows a CAPTCHA on sign-in. Also enable CAPTCHA in Supabase (Authentication → Attack Protection). |
| `LIFECYCLE_INTERVAL_MINUTES` | `60` | How often trial / grace / expiry is checked (0 = off). |
| `RATE_LIMIT_PER_MINUTE` | `300` | API requests per minute per IP address. |

## Recommended Supabase settings

In the Supabase dashboard → **Authentication**:

1. **Turn off "Allow new users to sign up".** Companies register through this app; open sign-up lets anyone create logins.
2. **Attack Protection → CAPTCHA** with Cloudflare Turnstile (and set `VITE_TURNSTILE_SITE_KEY`).
3. **Passwords:** minimum length 8 or more; leaked-password protection if your plan has it.
4. **Rate Limits:** lower the sign-in limit if you want stricter brute-force protection.

Production hosting, domains and wildcard DNS are covered in [docs/deployment.md](docs/deployment.md).

---

## Repository

```
apps/api            Express API (modules: auth, users, roles, companies, subscriptions, bookings, finance …)
apps/marketing      public website: home, pricing, registration (yourdomain.com)
apps/super-admin    platform Super Admin panel (admin.yourdomain.com)
apps/reseller       partner (reseller) portal (partners.yourdomain.com + partners' own domains)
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
* [Buildings, expenses and reports](docs/buildings-expenses-reports.md)
* [Super Admin tools](docs/super-admin.md)
* [Resellers (white-label partners)](docs/RESELLERS.md)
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
* **Reminders & dashboard** – automatic installment reminders (email + portal, log, settings, manual send); dashboard with collections, overdue, items needing attention and EMIs due. See [reminders](docs/reminders.md).
* **Company lifecycle** – Super Admin can delete (archive) and restore companies with all data kept; owners can request closure, which the Super Admin approves or rejects.
* **Security hardening** – sign-in cooldown and clear rate-limit messages, optional CAPTCHA, LIKE-wildcard escaping in search, dedicated security test suite.
* **Phase F** buildings, expenses & reports – towers/blocks with floors and a floor-by-floor unit view, bulk unit creation; expenses with receipts and void-with-reason; Reports page (sales, collections, dues ageing, inventory, brokers, expenses, project cash) with Excel export. See [buildings, expenses and reports](docs/buildings-expenses-reports.md).
* **Phase G** Super Admin completion – change company addresses (old address kept reserved), reserved-address list, extend subscriptions, change plan / billing cycle, temporary extra capacity (limits with an end date), platform reports (revenue, growth, plan mix, MRR, top companies). See [Super Admin tools](docs/super-admin.md).
* **UI enhancements** – global search (Ctrl + K / "/") over pages and records (customers, properties, bookings, projects, brokers – permission- and broker-scoped; companies in the Super Admin panel); dark mode (Light / Dark / System, per browser; palette generated by `scripts/gen-dark-theme.mjs`); every table becomes labelled cards on phones.
* **Next:** Phase D (Razorpay pay-first sign-up), Phase H (hardening & deployment).
