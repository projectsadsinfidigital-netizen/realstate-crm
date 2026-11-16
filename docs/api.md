# API

Base URL `/api/v1`. Interactive docs: **`/api/v1/docs`** (Swagger UI), raw spec: `/api/v1/openapi.json`.

## Conventions

* **Auth:** `Authorization: Bearer <Supabase access token>`.
* **Tenant:** taken from the host (`<slug>.<root>`). Local tools (Postman/Bruno) can call
  `http://localhost:4000` with `X-Tenant-Slug: sunrise` when `ALLOW_TENANT_HEADER=true`.
* **Pagination:** `?page=1&pageSize=20&search=…` → `{ data, page, pageSize, total }` (max pageSize 100).
* **Money:** decimal strings (`"15999.00"`). Dates: `YYYY-MM-DD`; timestamps ISO-8601.
* **Errors:** `{ "error": { "code", "message", "details?", "requestId" } }`. Every response carries `X-Request-Id`.

| Status | Codes |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_JSON` |
| 401 | `UNAUTHENTICATED` |
| 402 | `SUBSCRIPTION_INACTIVE` (write on a lapsed subscription) |
| 403 | `FORBIDDEN`, `NOT_A_MEMBER`, `ACCOUNT_INACTIVE`, `TENANT_INACTIVE`, `PROJECT_LIMIT_REACHED`, `ADMIN_LIMIT_REACHED`, `BROKER_LIMIT_REACHED`, `CUSTOMER_LIMIT_REACHED`, `PROPERTY_LIMIT_REACHED`, `STORAGE_LIMIT_REACHED` (see [package limits](package-limits.md)), `MODULE_NOT_IN_PLAN` |
| 404 | `NOT_FOUND` (also for other companies' records), `TENANT_NOT_FOUND`, `ROUTE_NOT_FOUND` |
| 409 | `DUPLICATE`, `DUPLICATE_MOBILE`, `SLUG_TAKEN`, `EMAIL_IN_USE`, `STALE`, `INVALID_TRANSITION`, `PRICE_LOCKED`, `ARCHIVED`, `OWNER_PROTECTED`, `OWNER_INVALID`, `ROLE_LOCKED`, `ROLE_IN_USE`, `ALREADY_ENDED` |
| 413 / 415 | `FILE_TOO_LARGE` / `UNSUPPORTED_FILE_TYPE`, `FILE_CONTENT_MISMATCH` |
| 409 (Phases 4–5) | `PROPERTY_NOT_AVAILABLE`, `PROPERTY_ALREADY_BOOKED`, `BOOKING_AMOUNT_NOT_RECEIVED`, `PROPERTY_HAS_OWNERS`, `CANCELLATION_PENDING`, `DUPLICATE_REFERENCE`, `CELL_TAKEN`, `RULE_OVERLAP`, `ALREADY_DECIDED`, `INVALID_STATUS`, `NOT_REVERSIBLE` |
| 422 | `OWNERSHIP_EXCEEDS_100`, `SHARE_MISMATCH`, `OVERPAYMENT`, `HIERARCHY_CYCLE` |
| 429 | `RATE_LIMITED` |

## Endpoints

**Public:** `GET /health`, `GET /plans`, `POST /auth/register` (platform host), `GET /files/:token` (signed, 60 s).

**Both hosts:** `GET /auth/me`, `GET /audit-logs`.

**Company host**

| Area | Endpoints |
|---|---|
| Company | `GET/PATCH /company` |
| Users & roles | `GET/POST /users`, `GET/PATCH /users/:id`, `GET/POST /roles`, `PATCH/DELETE /roles/:id` (owner), `GET /permissions`, `POST /company/owner/transfer` (owner), `PUT /brokers/:id/projects` – see [roles and access](roles-and-access.md) |
| Billing | `GET /subscriptions`, `POST /subscriptions/checkout`, `POST /subscriptions/renew`, `GET /subscriptions/:id`, `POST /subscriptions/:id/cancel`, `GET /subscriptions/invoices/:paymentId`, `POST /payments/mock/:id/complete` (test mode) |
| Projects | `GET/POST /projects`, `GET/PATCH/DELETE(archive) /projects/:id`, `POST /projects/:id/restore`, `GET /projects/:id/history` |
| Layouts | `GET/POST /layouts`, `GET/PATCH /layouts/:id` |
| Properties | `GET/POST /properties` (`?format=csv`), `POST /properties/bulk`, `GET/PATCH /properties/:id`, `PATCH /properties/:id/status`, `GET /properties/:id/history` |
| Customers | `GET/POST /customers`, `GET/PATCH /customers/:id`, `GET /customers/:id/history`, `GET /customers/:id/statement` (`?format=csv`; needs `transactions:read`), portal: `GET /portal/statement` |
| Ownership | `GET/POST /ownership`, `GET /ownership/transfers?propertyId=`, `GET /ownership/:id`, `POST /ownership/:id/transfer`, `PATCH /ownership/:id/verification` |
| Documents | `GET /documents?entityType&entityId`, `POST /documents` (multipart), `GET /documents/:id` (signed link), `DELETE /documents/:id` (archive) |
| Reports | `GET /reports/emis` (EMI collections), `GET /reports/dashboard` (includes `finance` for finance roles), `GET /reports/inventory` (`?format=csv`) |
| Plot grid | `GET /layouts/:id/grid`, `PATCH /properties/:id/position` |
| Bookings | `GET/POST /bookings`, `GET /bookings/:id`, `POST /bookings/:id/confirm`, `POST /bookings/:id/complete`, `POST /bookings/:id/cancel`, `POST /bookings/:id/cancellation/decision`, `POST /bookings/:id/adjustments`, `POST /adjustments/:id/decision` |
| Payments | `GET/POST /transactions`, `GET /transactions/:id`, `POST /transactions/:id/verify`, `POST /transactions/:id/reverse`, `POST /transactions/:id/refund`, `GET /transactions/:id/receipt` |
| Refunds | `GET /refunds`, `POST /refunds/:id/pay` |
| Installments | `GET/POST /installments` (`?due=upcoming\|overdue`), `POST /installments/generate`, `POST /installments/:id/cancel`, `POST /installments/:id/payment` |
| Brokers | `GET/POST /brokers`, `GET /brokers/network`, `GET /brokers/me/dashboard`, `GET /brokers/:id`, `GET /brokers/:id/referrals`, `GET /brokers/:id/commissions`, `PATCH /brokers/:id/upline`, `PATCH /brokers/:id/status`, `POST /brokers/:id/level` |
| Commission | `GET /commissions`, `GET /commissions/config`, `POST /commissions/rules`, `PUT /commissions/settings`, `PATCH /commissions/levels/:id`, `POST /commissions/calculate`, `POST /commissions/adjustments`, `POST /commissions/:id/approve`, `POST /commissions/:id/reverse` |
| Payouts | `GET/POST /payouts`, `POST /payouts/:id/approve`, `POST /payouts/:id/mark-paid`, `POST /payouts/:id/cancel` |
| Promotions | `GET/POST /promotions/rules`, `POST /promotions/evaluate`, `GET /promotions`, `POST /promotions/:id/decision` |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` |
| Customer portal | `GET /portal`, `GET /portal/receipts/:id` |

**Platform host (Super Admin)**

| Area | Endpoints |
|---|---|
| Companies | `GET/POST /companies`, `GET/PATCH /companies/:id`, `PATCH /companies/:id/status` |
| Plans | `GET /platform/plans`, `POST /plans`, `PATCH /plans/:id` |
| Platform | `GET /platform/dashboard`, `GET/PUT /platform/settings`, `GET /platform/subscriptions`, `GET /platform/payments`, `POST /platform/jobs/subscription-lifecycle` |

## Delivered by Supabase Auth instead of this API

| Spec endpoint | Replacement |
|---|---|
| `POST /auth/login` | `supabase.auth.signInWithPassword()` |
| `POST /auth/refresh` | automatic in supabase-js (rotation + reuse detection) |
| `POST /auth/logout` | `supabase.auth.signOut()` |

`POST /payments/orders`, `/payments/verify`, `/payments/webhooks/razorpay` arrive with Razorpay in Phase 7
(the checkout endpoint and the idempotent event processor they will use already exist).
