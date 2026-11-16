# Installment reminders

Customers are reminded about unpaid installments automatically, and staff can send a reminder at any
time with **Remind** (Installments page, customer statement, customer page, dashboard).

## When

| Reminder | Sent |
|---|---|
| Due soon | once, when the due date is within *days before due date* (default 3) |
| Due today | once, on the due date |
| Overdue | after the due date, then every *repeat overdue every* days (default 7), until paid; stops after *max overdue reminders* (default 6, 0 = never stop) |
| Sent by staff | whenever someone clicks **Remind** |

Only the unpaid part counts: verified payments are applied to installments oldest-first, so a
partly-paid installment is reminded for its balance and a paid one is never reminded. Only confirmed
bookings are reminded. Settings: **Installments → Reminder settings** (`installments:manage`).

The job runs with the server's lifecycle timer (`LIFECYCLE_INTERVAL_MINUTES`, default every 60 min).
It is idempotent: each reminder is claimed in the database before it is sent (unique per installment,
channel and period), so restarts or several servers never send the same reminder twice.

## How

* **Email** to the customer's email address (customers without one are logged as *Skipped*).
* **Customer portal** notification, for customers with a portal login.
* Staff (Owner, Company Admin, Accountant) get one in-app notice per overdue installment, linking to the
  customer's statement.

Every attempt is in the reminder log (**Installments → Reminders sent**, and on each customer page):
*Sent*, *Recorded (email not set up)*, *Failed* (with the provider's reason) or *Skipped*.

## Turning on real email

By default `EMAIL_PROVIDER=log`: reminders are recorded but **no email leaves the server**. To deliver:

1. Create an account at [resend.com](https://resend.com), verify your sending domain, create an API key.
2. In `.env`:
   ```
   EMAIL_PROVIDER=resend
   RESEND_API_KEY=re_...
   EMAIL_FROM="Sunrise Developers <accounts@yourdomain.com>"
   ```
3. Restart the API. Replies go to the company's email (Company → profile).

SMS / WhatsApp can be added as another channel later; tell us which provider you use.

## API

| Endpoint | Permission |
|---|---|
| `GET /reminders?customerId=&page=` – log | `installments:read` |
| `GET /reminders/settings`, `PUT /reminders/settings` | read / `installments:manage` |
| `POST /reminders/installments/:id` – send now | `installments:manage` |
