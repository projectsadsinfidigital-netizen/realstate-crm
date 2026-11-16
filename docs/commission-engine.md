# Brokers & commission engine (Phase 5)

## Brokers and hierarchy

* A broker is a user with the `BROKER` role plus a `broker_profiles` row (`BRK-xxxx`, a referral code, level,
  upline). New brokers start at the lowest level (P1).
* The upline is set by id (admin) or by the sponsor's **referral code**. Changes are recorded in
  `broker_referrals` (history). Self-upline → 400, a cycle → `422 HIERARCHY_CYCLE` (also enforced by the
  `app_private.broker_no_cycle()` trigger), another company's broker → 404.
* Brokers see only themselves and their downline (network, bookings, commission).

## Levels and rules (as agreed)

| Level | Direct rate | Upline rate | Basis |
|---|---|---|---|
| P1 | **2 %** | not set | collected amount |
| P2 | not set – entered by the Company Admin | | |
| P3 | not set – entered by the Company Admin | | |

* A level **without a rate earns nothing** – nothing is assumed.
* Rules are **versioned by effective date**: adding a rate closes the current version the day the new one
  starts (`409 RULE_OVERLAP` if a version already starts on/after that date). Commission keeps the rate
  snapshot it was generated with; history is never recalculated.
* Bases: `COLLECTED_AMOUNT` (each verified payment), `BOOKING_AMOUNT` (once collected), `AGREED_PRICE` (once
  fully collected). Optional cap per booking.
* Settings (per company): approval required (default on), only confirmed bookings (on), only KYC-verified
  customers (off), only active brokers (on), **upline commission off** until enabled, generations, and mode:
  `STACKED` (uplines earn on top) or `SPLIT` (upline amounts come out of the seller's commission).

## Ledger

* Every entry has a unique `dedupe_key` (e.g. `TX:<payment>:<broker>:DIRECT`), so re-running the engine
  (`POST /commissions/calculate`, after every verified payment, on confirmation, after a rule change) never
  double-pays.
* Statuses: `PENDING → APPROVED | REJECTED`, `APPROVED → PAYABLE` (in a payout) `→ PAID`, `REVERSED` (voided).
* Amounts are immutable (column grants); corrections are new `REVERSAL` or `ADJUSTMENT` rows.

### Reversal policy (implemented – please confirm)

| Event | Unpaid commission (pending/approved) | Commission in a payout or paid |
|---|---|---|
| Payment reversed (bounced) | voided | negative clawback entry |
| Refund paid | — | clawback = refund × original rate per beneficiary, capped at what they hold |
| Cancellation approved | voided | clawback |

Clawbacks are `APPROVED` negative entries and are netted into the broker's next payout.

## Payouts

`POST /payouts` bundles all approved, unpaid entries of a broker (clawbacks included; total must be positive)
→ `PENDING_APPROVAL` → approve (`commissions:approve`) → mark paid with method/reference/date
(`payouts:manage`). Cancelling an unpaid payout returns its entries to `APPROVED`.

## Promotions

The Company Admin sets criteria per target level (personal booking value, personal collected, team bookings,
team collected, active team members – any subset). Brokers meeting all criteria for the next level get a
**recommendation** (after each verified payment for the seller and uplines, or "Evaluate now"); an admin
approves or rejects it. Automatic promotion happens only if the rule says approval is not required.
The level changes immediately on approval, so the effective date cannot be in the future. Metrics count only
confirmed/completed bookings.
