# EstatePro – Real Estate Management & Broker Commission System

**Frontend prototype.** Every screen and button works, but the backend is simulated in the browser
(data is kept in `localStorage`). The UI is wired so a real REST backend can replace the mock layer
without changing any page.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build (client/dist)
```

Requires Node 20.19+.

### Demo accounts (also offered as one-click buttons on the login page)

| Role | Email | Password |
|---|---|---|
| Super Admin | admin@estatepro.in | Admin@123 |
| Broker (P2, has a team) | amit.kulkarni@estatepro.in | Broker@123 |
| Customer | priya.sharma@example.in | Customer@123 |

Every broker and assistant can sign in with `Broker@123`, and every customer who has a portal login with `Customer@123`.
Use **Profile menu → Reset demo data** (or Settings → Demo data) to restore the sample data.

## Structure

```
shared/src/          enums, Zod validation schemas, role→permission map (reusable by the future backend)
client/src/
  api/index.ts       API facade used by all pages – each method maps to a REST route (see comments)
  api/http.ts        Axios instance + error mapping, ready for the real backend
  mock/              PROTOTYPE BACKEND – delete when the real API exists
    types.ts         domain DTOs (money = integer paise, % = integer units of 0.0001 %)
    db.ts            localStorage store with atomic mutate() ("DB transaction") + audit/notify
    engine.ts        commission engine, promotion engine, hierarchy rules
    services/*.ts    one module per resource with validation, RBAC and data scoping
    seed.ts          replays ~12 months of activity through the real services
  pages/             24 screens (admin, broker, customer)
  components/        design system (ui/), forms, layout, charts
```

## Business rules implemented

- **Money** is never floating point: integer paise, BigInt multiplication, half-up rounding.
- **Plot price** = area × rate, computed by the service on save. Price is locked once a plot is booked or sold.
- **No double booking:** a plot must be AVAILABLE when the booking commits, and it is put on hold atomically. Only one active booking is allowed per plot.
- **Duplicate customers** are blocked by the normalised Indian mobile number.
- **Payments** stay PENDING until an admin verifies them. Overpayments, duplicate references and refunds above the amount received are rejected.
- **Commission engine**
  - Runs only on verified payments, so an unverified payment never earns commission.
  - The base is configurable: each verified receipt, or the full price once the plot is fully paid.
  - Pays direct commission to the selling broker, plus optional upline commission for N generations.
  - Eligibility rules: the booking must be approved, the customer's KYC verified and the broker active.
  - An idempotency key per payment, beneficiary and type prevents duplicate commission.
  - Each record stores the config version and the beneficiary's level at calculation time.
  - Publishing new rules creates a new version; history is never recalculated.
  - Refunds post reversal entries. A cancellation voids unpaid commission and claws back commission already paid.
- **Hierarchy:** every broker gets a unique referral code. Self-sponsorship and circular sponsorship are rejected, and sponsor changes are recorded.
- **Promotions:** P2 and P3 criteria are set by the admin; nothing is evaluated without them. Brokers are evaluated after each verified payment and on demand. A broker is promoted automatically, or an approval request is raised, depending on the rule. History is kept.
- **Role scoping:** brokers see only their own customers, bookings and commission, plus aggregated downline data. Customers see only their own records.
- **Audit log:** covers logins, plot changes, booking decisions, verifications, commission approvals and payouts, promotions and settings changes. Financial entries are flagged.

## Backend hand-off

1. Implement the endpoints listed next to each module in `client/src/api/index.ts`, returning the DTOs in `mock/types.ts`.
2. Reuse `shared/` for request validation and the permission map. Port `mock/engine.ts` to the server, inside DB transactions.
3. Replace each `asyncify(module)` with Axios calls through `http.ts`, then delete `src/mock`.

**Prototype-only shortcuts, to be replaced:**
- Demo passwords in `mock/services/auth.ts`. Use bcrypt and JWT instead.
- Documents over 400 KB are stored as metadata only.
- Exported PDFs print "Rs." because the built-in PDF fonts have no ₹ glyph. Embed a font such as Noto Sans to print ₹.
