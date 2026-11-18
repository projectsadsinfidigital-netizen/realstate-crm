# Super Admin tools (Phase G)

Everything here is done from the Super Admin panel, needs a reason, and is written to the company's
audit log as a cross-tenant action.

## Company addresses (subdomains)

* **Change address** (company page → Address → Change, permission `platform:domains:manage`):
  format check, built-in platform names, the reserved list and other companies are all checked; the
  dialog shows availability live. Users sign in at the new address immediately; the old one stops working.
  Company admins get an in-app notice.
* The **old address stays reserved for that company**, so nobody else can register it and receive the
  company's old links or bookmarks. Moving back to it releases the reservation. It can also be released on
  the Subdomains page.
* **Subdomains page**: every company's address, previous addresses and custom domains; the reserved list
  (reserve / release with reason); the built-in platform names (`www`, `admin`, `api`, … – cannot be released).
* Public sign-up and Super Admin registration refuse reserved addresses.
* Custom domains (DNS verification) are not managed here yet.

## Subscriptions

* **Extend** (company page → Subscription → Extend, `platform:subscriptions:manage`): adds 1–730 days to
  the end date, or from today if the period has already ended. Expired / past-due subscriptions become
  active again (an expired trial becomes a trial again); suspended and cancelled keep their status. No
  invoice or payment is created.
* **Change plan**: switches plan and/or billing cycle immediately. The price snapshot follows the plan
  (charged from the next renewal); the period end stays. New limits and modules apply at once; records
  above a lower limit are kept but no new ones can be added. **No charge, refund or proration is created** –
  proration rules are still an open business decision.

## Temporary extra capacity

A custom limit can have an end date ("applies until"). It applies through that day (India time) and then
the plan value is used again automatically – nothing has to be undone by hand. Usage bars show
"Extra until <date>".

## Platform reports (`/reports` in the Super Admin panel)

Date range (default: last 12 months), Excel export for every table.

* **Revenue by month** – successful subscription payments by payment date: amount, GST, total.
* **New companies by month** – registrations, with expired subscriptions (lifecycle job) and cancellations.
* **Companies by plan** – current subscription of every non-deleted company by status, and MRR per plan
  (monthly equivalent of active and past-due subscriptions; annual ÷ 12).
* **Top companies by revenue** in the range.
