# SaaS subscriptions & payments (Phase 2)

## Agreed rules (configurable by the Super Admin in **Platform settings**)

| Setting | Starting value |
|---|---|
| Free trial | 14 days on the plan chosen at sign-up |
| Grace period after a missed renewal | 7 days (status `PAST_DUE`, full access) |
| GST | 18 %, **exclusive** – added on top of the advertised plan price |
| Plan limits | not set = unlimited; enforced as soon as a number is entered |
| Plan modules | not set = all modules; a plan with a module list only gets those modules |

Prices: Basic ₹9,999 / ₹99,990 · Commercial ₹15,999 / ₹1,59,990 · Enterprise ₹21,999 / ₹2,19,990
(annual = 10 × monthly, savings ₹19,998 / ₹31,998 / ₹43,998).
Example: Basic monthly = ₹9,999 + ₹1,799.82 GST = **₹11,798.82**.

## Lifecycle

```
sign-up ─► TRIAL (14 d) ──trial ends──► EXPIRED (read-only)
              │ pay                         │ pay
              ▼                             ▼
           ACTIVE ──period ends──► PAST_DUE (grace 7 d, full access) ──grace ends──► EXPIRED
              │ cancel                       │ pay (renewal)
              ▼                              ▼
          CANCELLED (access until period end) ACTIVE (period extended)
```

* **Monthly** = 1 calendar month, **annual** = 12 calendar months (31 Jan + 1 month → 28/29 Feb).
* **Renewal** (same plan + cycle while ACTIVE/PAST_DUE): new period starts at the current period end
  (or now, if that has already passed).
* **New / plan change** (from trial, expired, or a different plan/cycle): a new subscription starts now;
  the previous one is closed as CANCELLED. **Unused time is not credited** – proration is a business rule
  that has not been decided yet (see *Open decisions*).
* `EXPIRED` / `SUSPENDED` / lapsed subscriptions are **read-only**: every GET works, writes return
  `402 SUBSCRIPTION_INACTIVE`, except `/subscriptions/*` and `/payments/*` so the company can always pay.
* Data is never deleted because of a subscription state.
* The lifecycle job runs on API start and every `LIFECYCLE_INTERVAL_MINUTES` (also: Super Admin →
  Subscriptions → *Run expiry check now*). It is idempotent and notifies Company Admins (in-app).

## Payment flow

1. `POST /subscriptions/checkout {planCode, billingCycle}` – the **server** computes price, GST and total and
   stores a `CREATED` payment with a provider order id. The client never sends amounts.
2. Provider confirms the payment (Phase 7: Razorpay webhook with signature verification).
   In test mode the UI calls `POST /payments/mock/:id/complete {outcome}` (disabled in production).
3. Every provider event is stored in `payment_webhook_events` with a unique `(provider, event_id)`;
   a replay is ignored, so a payment can never extend a subscription twice. The payment row is locked
   (`SELECT … FOR UPDATE`) while it is processed.
4. On success: subscription activated/extended, invoice number `INV-YYYY-000001` (platform-wide sequence),
   audit entry `SUBSCRIPTION_ACTIVATED`.

## Invoices

`GET /subscriptions/invoices/:paymentId` returns seller (Platform settings), buyer (company profile incl.
GSTIN), service period, taxable value, GST and total. The UI prints it / saves as PDF.
CGST+SGST vs IGST split depends on seller and buyer states and is shown once the seller GSTIN is configured.

## Open decisions (please confirm before production billing)

1. Proration / credit for unused time when upgrading mid-period.
2. Downgrade timing (immediately vs at period end).
3. Refund policy for cancelled subscriptions.
4. Auto-renew (needs Razorpay mandate support – Phase 7).
