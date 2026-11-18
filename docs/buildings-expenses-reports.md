# Buildings, expenses and reports (Phase F)

## Buildings, floors and units

A **building** (tower / block) belongs to a project and has floors from `-basements` to
`floorsAboveGround` (0 = ground). Units are ordinary properties with `buildingId`, `floorNumber` and
`unitNumber`, so bookings, payments, EMIs and commissions work on them exactly like on plots.

* **Add units** creates every unit of a floor range in one step. Numbers: `G01` (ground), `101`, `1201`,
  `B1-01` (basement). Property codes are `<prefix>-<unit number>`, prefix = building code by default.
* One unit number per floor per building (database unique index).
* Creation counts against the plan's **properties** limit – all or nothing.
* Floors can't be reduced below existing units; the building name is copied to its units' `block`.
* **Archive** ("delete") needs a reason and is refused while units are reserved or booked; **restore**
  brings it back. Buildings are never deleted (no DELETE grant).
* Brokers see only buildings in their assigned projects (RLS policy `broker_project_scope`).
* Existing data: the migration turned every distinct project + `block` text into a building and linked its units.

## Expenses

* Optional project (empty = company overhead), category, date, amount, payment method, paid to, reference,
  description and an optional receipt (PDF / JPEG / PNG / WEBP, 10 MB, checked by file signature, counts
  against the storage limit, private, 60-second download link).
* Numbered per company: `EXP-0001`, …
* Edits are audited. **Never deleted** – a wrong entry is **voided with a reason** and excluded from all totals.
* Categories (fixed list, text column with a database check): land purchase, construction, materials,
  labour, approvals & legal, marketing, salaries, office & utilities, taxes & fees, maintenance, other.
  Broker commission is not an expense category – it is tracked in the commission module.
* Permissions: `expenses:read`, `expenses:manage`. Defaults: owner, company admin and accountant manage;
  manager reads. Brokers, assistants and customers have no access. Owners can change admin roles.
* Plan module `expenses` (plans that list modules got it switched on by the migration).

## Reports (`/reports`)

Filters: date range (default: the last 12 months) and project. Every table exports to Excel (CSV).

| Section | Permission | Rule |
|---|---|---|
| Sales | `reports:read` | Bookings in the range by booking date, agreed price; cancelled excluded (counted separately) |
| Inventory | `reports:read` | Current status per project (not date-limited) |
| Brokers | `reports:read` | Bookings by broker in the range; commission created in the range – "approved" = all rows except pending/rejected (reversals are negative rows), "paid" = paid rows |
| Collections | `reports:financial` | Successful payments (incl. later refunded) by payment date, minus successful refunds |
| Dues | `reports:financial` | Outstanding EMIs as of today, money applied oldest-first, by age (not date-limited) |
| Expenses | `reports:financial` + `expenses:read` | Recorded (non-void) expenses by category, month and project |
| Project cash | `reports:financial` | Net collections vs expenses per project, plus company overheads. Cash movement, not profit |
