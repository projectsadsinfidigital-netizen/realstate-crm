# Booking & payment workflow (Phase 4)

## Booking lifecycle

```
                 booking amount received & verified           fully paid, nothing pending
 (property AVAILABLE) ──create──▶ PENDING ──confirm──▶ CONFIRMED ──complete──▶ COMPLETED
                                     │  property RESERVED    │ property BOOKED   property SOLD + 100 % ownership
                                     │                       │ allotment ALT-xxxxx issued
                                     └──────── cancel (request → approval) ──────▶ CANCELLED (property AVAILABLE)
```

* **Double booking is impossible.** Creation locks the property row (`SELECT … FOR UPDATE`) and requires
  `AVAILABLE`; a partial unique index (`bookings_one_live_per_property`) refuses a second non-cancelled booking
  even if the application check were bypassed. A lost race returns `409 PROPERTY_ALREADY_BOOKED`.
* **Agreed price** defaults to the property price in the UI and is stored on the booking. Price changes after
  booking are **adjustments** (negative = discount, positive = extra charge) that take effect only after
  approval (`adjustments:approve`).
* **Confirm** needs verified money ≥ booking amount (`409 BOOKING_AMOUNT_NOT_RECEIVED`).
* **Complete** needs outstanding = 0 and no payment awaiting verification; creates a 100 % ownership record
  (`409 PROPERTY_HAS_OWNERS` if the property already has owners).
* **Cancellation** is two-step: someone with `bookings:cancel` requests it with a reason and refund amount;
  someone with `cancellations:approve` approves (may change the refund amount) or rejects. Approval releases the
  property, voids unpaid commission and records the refund as a liability (`RFD-xxxxx`, PENDING).

## Money

All amounts are decimals (`NUMERIC(14,2)`); the browser never computes or sends a payment status.

```
payable      = agreed price + approved adjustments
collected    = payments with status SUCCESS (or later REFUNDED)
refunded     = REFUND transactions with status SUCCESS
netCollected = collected − refunded
outstanding  = max(0, payable − netCollected)        (0 for cancelled bookings)
```

* A recorded payment is always **PENDING** (never counted) until an accountant verifies it → `SUCCESS`
  (receipt `RCT-xxxxx` issued, commission calculated, promotions evaluated, customer notified) or `FAILED`.
* Non-cash payments need a reference; references are unique per company (case-insensitive,
  `409 DUPLICATE_REFERENCE`). Overpayment beyond the outstanding amount is refused (`422 OVERPAYMENT`).
* A successful payment can be **reversed** (bounced cheque) → `REVERSED`; commission from it is voided or
  clawed back.
* Transaction amounts are immutable at the database level (column grants); nothing financial is deleted.
* **Refunds**: from a cancellation or from one payment (`POST /transactions/:id/refund`, ≤ amount not yet
  refunded). Paying a refund creates a `REFUND` transaction; a fully refunded payment is marked `REFUNDED`.

## Installments

Installments are a schedule, not money. The amount paid per installment is **derived** by allocating
`netCollected` oldest-due-first; status is `PAID / PARTIALLY_PAID / PENDING / OVERDUE`. "Generate schedule"
schedules the booking amount first, then splits the unscheduled balance equally (last one takes the rounding).
A daily job sends due-soon and overdue reminders (deduplicated per installment and day).

## Plot grid

`GET /layouts/:id/grid` returns the site plan: plots with an explicit `(layout_row, layout_col)` keep it; the
others are placed automatically in free cells by natural plot-number order. Editors move a plot with
`PATCH /properties/:id/position` (`409 CELL_TAKEN` if occupied, nulls = back to automatic). The grid width is
the layout's `gridColumns`.

## Documents

Receipts, refund vouchers, allotment letters and commission statements are generated as PDF in the browser
from server data (jsPDF, loaded on demand). Numbers are never computed client-side.
