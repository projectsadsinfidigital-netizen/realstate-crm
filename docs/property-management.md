# Projects, inventory, customers, ownership & documents (Phase 3)

## Projects & layouts
* Project code unique per company (stored upper-case). Dates validated (completion ≥ start).
* "Delete" **archives** the project (refused while any property is reserved, booked or sold); restore is possible.
* Layout code unique per project. A property's layout must belong to the same project.

## Property inventory
* Types: LAND, PLOT, FLAT, APARTMENT, COMMERCIAL_SHOP, OFFICE, OTHER.
  Land/plots need a plot (survey) number; flats/apartments/shops/offices need a unit number.
* **Price** (server-side only): `area converted to the rate's unit × rate`, rounded half-up to paise.
  Units: SQFT, SQYD (= 9 sq ft), SQM (= 10.7639 sq ft), ACRE (= 43,560 sq ft).
  Example: 200 sq yd at ₹2,500/sq ft = 1,800 sq ft × 2,500 = ₹45,00,000.
* Duplicate plot numbers in the same project + layout are rejected by a database unique index
  (case-insensitive). Duplicate property codes per company are rejected.
* **Status**: manual changes are only `AVAILABLE ↔ BLOCKED`, `AVAILABLE/BLOCKED → CANCELLED` (withdrawn),
  `CANCELLED → AVAILABLE`, always with a reason. `RESERVED / BOOKED / SOLD` are set only by the booking workflow (see [booking-workflow.md](booking-workflow.md)).
* **Optimistic locking**: every change increments `version`; a status change with an old version returns
  `409 STALE` – two people cannot overwrite each other. (Booking will add row locks for double-booking.)
* Price fields are **locked** while a property is reserved, booked or sold.
* Bulk "Generate plots" creates up to 500 numbered plots in one transaction (all or nothing).
* Availability report: `GET /properties?…&format=csv` or `GET /reports/inventory?format=csv`
  (spreadsheet-formula injection is neutralised).

## Customers
* Purchasers / registered prospective purchasers – **not** leads.
* Code `CUS-0001…` per company (atomic counter). Indian mobile normalised (+91/0 removed) and unique per company.
* KYC references only: PAN, **last 4 digits** of Aadhaar (never the full number), KYC status.
  Without `kyc:read` PAN is masked and KYC documents are invisible. KYC values never appear in the audit log.
* Brokers can register purchasers (`customers:create`) but not browse the customer list.

## Ownership
* A property can have several owners; **active shares ≤ 100 %** – checked under a row lock on the property
  and again by a deferred database trigger.
* Records are never overwritten or deleted (no DELETE privilege). A **transfer** moves one owner's share:
  the old record gets an end date, new records start on the transfer date, and a numbered transfer
  (`TRF-0001`) records reason and the approving user. New shares must add up exactly to the transferred share.
* Completing a booking creates the buyer's 100 % ownership record automatically.
* *Open decision:* a multi-step approval workflow for transfers (currently: any user with `ownership:manage`
  records and approves in one step).

## Documents
* PDF, JPEG, PNG, WEBP up to 10 MB; the declared type must match the file signature (magic bytes).
* Stored privately: `uploads/` (local driver) or a private Supabase Storage bucket. Object keys are prefixed
  with the company id. Downloads use **60-second signed links** issued after a permission check; every
  download is audited. "Delete" archives. Plan storage limit is enforced.
