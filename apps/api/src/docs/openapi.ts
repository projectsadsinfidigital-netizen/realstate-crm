/**
 * OpenAPI 3.1 description of the endpoints implemented so far.
 * Served at GET /api/v1/openapi.json and rendered at /api/v1/docs.
 * Extend this document in every phase together with the routes.
 */
const error = { $ref: '#/components/responses/Error' };
const paging = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
  { name: 'search', in: 'query', schema: { type: 'string', maxLength: 100 } },
];
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const tenantNote =
  'Company endpoint: call it on the company host (<slug>.<root-domain>). In local development the ' +
  'X-Tenant-Slug header may be used on the bare platform host.';

const base = {
  openapi: '3.1.0',
  info: {
    title: 'Real Estate Management SaaS API',
    version: '0.3.0 (Phases 1–3)',
    description:
      'Multi-tenant API. The company is resolved from the request host name – never from the request body. ' +
      'Authenticate with a Supabase Auth access token: `Authorization: Bearer <token>`.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    parameters: {
      tenantSlug: {
        name: 'X-Tenant-Slug',
        in: 'header',
        required: false,
        description: 'Development only (ALLOW_TENANT_HEADER=true).',
        schema: { type: 'string' },
      },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', examples: ['TENANT_NOT_FOUND', 'NOT_A_MEMBER', 'FORBIDDEN'] },
              message: { type: 'string' },
              details: {},
              requestId: { type: 'string' },
            },
          },
        },
      },
    },
    responses: {
      Error: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
    },
  },
  security: [{ bearer: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness + database check',
        security: [],
        responses: { 200: { description: 'OK' }, 503: error },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current user, company, roles, permissions and subscription access',
        description: 'Works on both the platform host (Super Admin) and company hosts.',
        parameters: [{ $ref: '#/components/parameters/tenantSlug' }],
        responses: { 200: { description: 'MeResponse' }, 401: error, 403: error, 404: error },
      },
    },
    '/users': {
      get: {
        tags: ['Users'],
        summary: 'List company users (users:read)',
        description: tenantNote,
        parameters: [...paging, { $ref: '#/components/parameters/tenantSlug' }],
        responses: { 200: { description: 'Paginated<UserListItem>' }, 401: error, 403: error },
      },
    },
    '/users/{id}': {
      get: {
        tags: ['Users'],
        summary: 'Get a company user (users:read)',
        description: `${tenantNote} Users of other companies return 404.`,
        parameters: [idParam, { $ref: '#/components/parameters/tenantSlug' }],
        responses: { 200: { description: 'UserListItem' }, 401: error, 403: error, 404: error },
      },
    },
    '/roles': {
      get: {
        tags: ['Roles'],
        summary: 'List company roles with permissions (roles:read)',
        parameters: [{ $ref: '#/components/parameters/tenantSlug' }],
        responses: { 200: { description: '{ data: RoleListItem[] }' }, 401: error, 403: error },
      },
      post: {
        tags: ['Roles'],
        summary: 'Create a custom role (roles:manage)',
        description: 'Only company permissions the caller holds can be granted. Blocked (402) when the subscription is read-only.',
        parameters: [{ $ref: '#/components/parameters/tenantSlug' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['key', 'name', 'permissions'],
                properties: {
                  key: { type: 'string', pattern: '^[A-Z][A-Z0-9_]{2,39}$' },
                  name: { type: 'string' },
                  description: { type: 'string' },
                  permissions: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Created' }, 400: error, 402: error, 403: error, 409: error },
      },
    },
    '/permissions': {
      get: {
        tags: ['Roles'],
        summary: 'Company permission catalogue (roles:read)',
        parameters: [{ $ref: '#/components/parameters/tenantSlug' }],
        responses: { 200: { description: '{ data: Permission[] }' }, 401: error, 403: error },
      },
    },
    '/audit-logs': {
      get: {
        tags: ['Audit'],
        summary: 'Audit log – company host: own company (audit:read); platform host: all (platform:audit:read)',
        parameters: [...paging, { $ref: '#/components/parameters/tenantSlug' }],
        responses: { 200: { description: 'Paginated<AuditLogItem>' }, 401: error, 403: error },
      },
    },
    '/companies': {
      get: {
        tags: ['Super Admin'],
        summary: 'List companies (platform host, platform:companies:read). Audited.',
        parameters: paging,
        responses: { 200: { description: 'Paginated<CompanyListItem>' }, 401: error, 403: error },
      },
    },
    '/companies/{id}': {
      get: {
        tags: ['Super Admin'],
        summary: 'View a company (platform host, platform:companies:read). Audited as cross-tenant access.',
        parameters: [idParam],
        responses: { 200: { description: 'CompanyListItem' }, 401: error, 403: error, 404: error },
      },
    },
  },
};

// ------------------------------------------------------------------ Phase 2 + 3 endpoints
type Op = [method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, tag: string, summary: string, opts?: { public?: boolean; body?: boolean; paged?: boolean }];

const ops: Op[] = [
  ['get', '/plans', 'Plans', 'Public pricing: active plans, annual savings, trial days, GST policy', { public: true }],
  ['post', '/auth/register', 'Auth', 'Public company sign-up (platform host): company + first admin + trial', { public: true, body: true }],
  ['get', '/platform/plans', 'Super Admin', 'All plans incl. inactive (platform:plans:manage)'],
  ['post', '/plans', 'Super Admin', 'Create plan (platform:plans:manage)', { body: true }],
  ['patch', '/plans/{id}', 'Super Admin', 'Update prices / limits / modules (platform:plans:manage)', { body: true }],
  ['post', '/companies', 'Super Admin', 'Register a company (platform:companies:manage)', { body: true }],
  ['patch', '/companies/{id}', 'Super Admin', 'Edit company profile – audited', { body: true }],
  ['patch', '/companies/{id}/status', 'Super Admin', 'Activate / suspend / deactivate with reason – audited', { body: true }],
  ['patch', '/companies/{id}/limits', 'Super Admin', 'Set or clear a package-limit override { action, key, max?, reason, until? } – until = last day of a temporary limit – audited', { body: true }],
  ['get', '/companies/{id}/limits/history', 'Super Admin', 'Limit override history'],
  ['get', '/companies/{id}/users', 'Super Admin', 'Company members with their kind and owner flag – audited'],
  ['patch', '/companies/{id}/owner', 'Super Admin', 'Change the company owner { userId, reason? } – audited as cross-tenant', { body: true }],
  ['patch', '/companies/{id}/subdomain', 'Super Admin', 'Change the company address { slug, reason }; the old address stays reserved for it (platform:domains:manage)', { body: true }],
  ['post', '/companies/{id}/subscription/extend', 'Super Admin', 'Add { days, reason } from the end date (or today if ended); restores access', { body: true }],
  ['post', '/companies/{id}/subscription/plan', 'Super Admin', 'Change plan / billing cycle now { planCode, billingCycle, reason } – no charge, refund or proration', { body: true }],
  ['get', '/platform/subdomains', 'Super Admin', 'All company addresses, previous addresses, custom domains and the reserved list'],
  ['get', '/platform/subdomains/check', 'Super Admin', 'Is ?slug= free (for ?companyId=)?'],
  ['post', '/platform/subdomains/reserved', 'Super Admin', 'Reserve an address { label, reason }', { body: true }],
  ['post', '/platform/subdomains/reserved/{label}/release', 'Super Admin', 'Release a reserved address { reason } (built-in names cannot be released)', { body: true }],
  ['get', '/platform/reports', 'Super Admin', 'Revenue by month, growth, plan mix, MRR, top companies (?from&to)'],
  ['post', '/companies/{id}/archive', 'Super Admin', '"Delete" a company { reason }: archived, hidden from the list (?archived=true shows them), sign-in blocked, all data kept – audited', { body: true }],
  ['post', '/companies/{id}/restore', 'Super Admin', 'Restore a deleted company to ACTIVE { reason } – audited', { body: true }],
  ['get', '/companies/closure-requests', 'Super Admin', 'Owners’ requests to close their company (?status=PENDING|APPROVED|REJECTED|CANCELLED)'],
  ['post', '/companies/closure-requests/{id}/decision', 'Super Admin', 'Approve (company → DEACTIVATED) or reject { decision, note } – note required to reject', { body: true }],
  ['post', '/company/closure-request', 'Company', 'Owner asks the platform to close the company { reason } (owner only; works while read-only)', { body: true }],
  ['post', '/company/closure-request/cancel', 'Company', 'Owner withdraws the open closure request'],
  ['get', '/platform/dashboard', 'Super Admin', 'Companies, subscriptions, MRR, ARR, collected, failed payments'],
  ['get', '/platform/settings', 'Super Admin', 'Trial days, grace days, GST, invoice seller'],
  ['put', '/platform/settings', 'Super Admin', 'Update platform settings – audited', { body: true }],
  ['get', '/platform/subscriptions', 'Super Admin', 'All subscriptions', { paged: true }],
  ['get', '/platform/payments', 'Super Admin', 'All subscription payments', { paged: true }],
  ['post', '/platform/jobs/subscription-lifecycle', 'Super Admin', 'Run trial/grace/expiry job now'],
  ['get', '/company', 'Company', 'Own company profile and usage (settings:read)'],
  ['patch', '/company', 'Company', 'Update own profile – GSTIN, address (settings:manage)', { body: true }],
  ['post', '/users', 'Users', 'Add a user with roles (users:manage); plan limits enforced', { body: true }],
  ['patch', '/users/{id}', 'Users', 'Edit name / status / roles (users:manage). The owner is protected (OWNER_PROTECTED)', { body: true }],
  ['get', '/buildings', 'Buildings', 'Towers / blocks with unit counts (?projectId=, ?archived=true)', { paged: true }],
  ['post', '/buildings', 'Buildings', 'Add a building { projectId, name, code, floorsAboveGround, basements } (inventory:manage)', { body: true }],
  ['get', '/buildings/{id}/grid', 'Buildings', 'Floor-by-floor unit grid, top floor first'],
  ['patch', '/buildings/{id}', 'Buildings', 'Edit name, code or floors (floors with units cannot be removed)', { body: true }],
  ['post', '/buildings/{id}/units', 'Buildings', 'Create units for a floor range (101, 102 … / G01 / B1-01); counts against the properties limit', { body: true }],
  ['post', '/buildings/{id}/archive', 'Buildings', 'Archive ("delete") with reason; refused while units are reserved/booked', { body: true }],
  ['post', '/buildings/{id}/restore', 'Buildings', 'Restore an archived building { reason }', { body: true }],
  ['get', '/expenses', 'Expenses', 'Expenses with filters and total of non-void entries (?format=csv for Excel)', { paged: true }],
  ['post', '/expenses', 'Expenses', 'Record an expense (expenses:manage) – numbered EXP-0001 …', { body: true }],
  ['patch', '/expenses/{id}', 'Expenses', 'Edit a recorded expense – audited', { body: true }],
  ['post', '/expenses/{id}/void', 'Expenses', 'Void with reason (never deleted; excluded from totals)', { body: true }],
  ['post', '/expenses/{id}/receipt', 'Expenses', 'Attach receipt (multipart "file": PDF/JPEG/PNG/WEBP, 10 MB)'],
  ['get', '/expenses/{id}/receipt', 'Expenses', '60-second download link for the receipt'],
  ['get', '/search', 'Search', 'Global search ?q= (2+ chars): customers, properties, bookings, projects, brokers – only types the user may read, broker-scoped, max 5 each'],
  ['get', '/reports/summary', 'Reports', 'Sales, inventory, brokers (reports:read); collections, dues, expenses, project cash (reports:financial). ?from&to&projectId'],
  ['get', '/reports/emis', 'Reports', 'EMI collections: due today / next 7 days / overdue, this month, next 14 days, worklist (installments:read)'],
  ['get', '/reminders', 'Reminders', 'Reminder log (?customerId=, paged)', { paged: true }],
  ['get', '/reminders/settings', 'Reminders', 'Automatic reminder settings'],
  ['put', '/reminders/settings', 'Reminders', 'Change reminder settings (installments:manage)', { body: true }],
  ['post', '/reminders/installments/{id}', 'Reminders', 'Send a payment reminder now (installments:manage)'],
  ['get', '/customers/{id}/statement', 'Customers', 'Account statement: bookings, installments, payments, totals (?format=csv for Excel)'],
  ['get', '/portal/statement', 'Customer portal', 'The signed-in customer’s own statement (?format=csv)'],
  ['post', '/company/owner/transfer', 'Company', 'Owner hands the company to another active team member { userId, reason? } (owner only)', { body: true }],
  ['patch', '/roles/{id}', 'Roles', 'Edit an admin role’s permissions (owner only – roles:manage). OWNER / BROKER / CUSTOMER are fixed', { body: true }],
  ['delete', '/roles/{id}', 'Roles', 'Delete an unused custom role (owner only)'],
  ['get', '/subscriptions', 'Billing', 'Current subscription, access, usage vs limits, payments (subscription:manage)'],
  ['post', '/subscriptions/checkout', 'Billing', 'Create a payment order; price + GST computed by the server', { body: true }],
  ['post', '/subscriptions/renew', 'Billing', 'Checkout for the current plan and cycle'],
  ['get', '/subscriptions/{id}', 'Billing', 'Subscription detail'],
  ['post', '/subscriptions/{id}/cancel', 'Billing', 'Cancel; access continues until the paid period ends'],
  ['get', '/subscriptions/invoices/{id}', 'Billing', 'Invoice for a successful payment'],
  ['post', '/payments/mock/{id}/complete', 'Billing', 'TEST MODE ONLY – simulate provider success/failure (idempotent)', { body: true }],
  ['get', '/projects', 'Projects', 'List with inventory counts (projects:read)', { paged: true }],
  ['post', '/projects', 'Projects', 'Create (projects:manage); plan limit enforced', { body: true }],
  ['get', '/projects/{id}', 'Projects', 'Project with inventory summary'],
  ['patch', '/projects/{id}', 'Projects', 'Update', { body: true }],
  ['delete', '/projects/{id}', 'Projects', 'Archive (never deleted)'],
  ['post', '/projects/{id}/restore', 'Projects', 'Restore an archived project'],
  ['get', '/projects/{id}/history', 'Projects', 'Change history'],
  ['get', '/layouts', 'Layouts', 'List (inventory:read), ?projectId=', { paged: true }],
  ['post', '/layouts', 'Layouts', 'Create (inventory:manage)', { body: true }],
  ['get', '/layouts/{id}', 'Layouts', 'Layout'],
  ['patch', '/layouts/{id}', 'Layouts', 'Update', { body: true }],
  ['get', '/properties', 'Properties', 'List with filters (project, layout, type, status, price); ?format=csv', { paged: true }],
  ['post', '/properties', 'Properties', 'Create; total price = area × rate with unit conversion (server-side)', { body: true }],
  ['post', '/properties/bulk', 'Properties', 'Generate a numbered series of plots', { body: true }],
  ['get', '/properties/{id}', 'Properties', 'Property'],
  ['patch', '/properties/{id}', 'Properties', 'Update; price locked when reserved/booked/sold', { body: true }],
  ['patch', '/properties/{id}/status', 'Properties', 'Manual status change with reason + optimistic version', { body: true }],
  ['get', '/properties/{id}/history', 'Properties', 'Change history'],
  ['get', '/customers', 'Customers', 'List (customers:read)', { paged: true }],
  ['post', '/customers', 'Customers', 'Register purchaser (customers:create)', { body: true }],
  ['get', '/customers/{id}', 'Customers', 'Profile + ownership; KYC masked without kyc:read'],
  ['patch', '/customers/{id}', 'Customers', 'Update / KYC status (customers:manage)', { body: true }],
  ['get', '/customers/{id}/history', 'Customers', 'Change history'],
  ['get', '/ownership', 'Ownership', 'Ownership records (?propertyId, ?customerId, ?activeOnly)', { paged: true }],
  ['post', '/ownership', 'Ownership', 'Register owners; active total ≤ 100%', { body: true }],
  ['get', '/ownership/transfers', 'Ownership', 'Transfer history of a property (?propertyId)'],
  ['get', '/ownership/{id}', 'Ownership', 'Ownership record'],
  ['post', '/ownership/{id}/transfer', 'Ownership', 'Transfer a share to new owner(s); history preserved', { body: true }],
  ['patch', '/ownership/{id}/verification', 'Ownership', 'Set verification status', { body: true }],
  ['get', '/documents', 'Documents', 'Documents of a record (?entityType=&entityId=); KYC hidden without kyc:read'],
  ['post', '/documents', 'Documents', 'multipart upload: file, entityType, entityId, category, title (PDF/JPEG/PNG/WEBP ≤ 10 MB)'],
  ['get', '/documents/{id}', 'Documents', '60-second signed download link (audited)'],
  ['delete', '/documents/{id}', 'Documents', 'Archive (file kept)'],
  ['get', '/reports/dashboard', 'Reports', 'Company dashboard – real data only'],
  ['get', '/reports/inventory', 'Reports', 'Inventory / availability report (?format=csv) (reports:read)', { paged: true }],
  // ---------------------------------------------------------------- Phase 4
  ['get', '/layouts/{id}/grid', 'Plot grid', 'Site-plan grid (explicit positions + automatic placement)'],
  ['patch', '/properties/{id}/position', 'Plot grid', 'Move a plot to a grid cell (nulls = automatic)', { body: true }],
  ['get', '/bookings', 'Bookings', 'List with collection summary (brokers: own only)', { paged: true }],
  ['post', '/bookings', 'Bookings', 'Create; reserves the property (one live booking per property)', { body: true }],
  ['get', '/bookings/{id}', 'Bookings', 'Detail: ledger, payments, installments, adjustments, cancellation, refunds, commission'],
  ['post', '/bookings/{id}/confirm', 'Bookings', 'Confirm once the booking amount is verified; issues allotment'],
  ['post', '/bookings/{id}/complete', 'Bookings', 'Complete when fully paid; property SOLD + 100% ownership'],
  ['post', '/bookings/{id}/cancel', 'Bookings', 'Request cancellation with reason + refund amount', { body: true }],
  ['post', '/bookings/{id}/cancellation/decision', 'Bookings', 'Approve / reject a cancellation (cancellations:approve)', { body: true }],
  ['post', '/bookings/{id}/adjustments', 'Bookings', 'Propose a price adjustment (needs approval)', { body: true }],
  ['post', '/adjustments/{id}/decision', 'Bookings', 'Approve / reject an adjustment', { body: true }],
  ['get', '/transactions', 'Payments', 'Payments and refunds', { paged: true }],
  ['post', '/transactions', 'Payments', 'Record a payment (always PENDING until verified)', { body: true }],
  ['get', '/transactions/{id}', 'Payments', 'Transaction'],
  ['post', '/transactions/{id}/verify', 'Payments', 'Verify SUCCESS (receipt + commission) or FAILED', { body: true }],
  ['post', '/transactions/{id}/reverse', 'Payments', 'Reverse a successful payment (bounce); commission voided/clawed back', { body: true }],
  ['post', '/transactions/{id}/refund', 'Payments', 'Create a refund for a payment', { body: true }],
  ['get', '/transactions/{id}/receipt', 'Payments', 'Receipt data (PDF rendered by the client)'],
  ['get', '/refunds', 'Payments', 'Refunds (?status)'],
  ['post', '/refunds/{id}/pay', 'Payments', 'Pay a refund (creates a REFUND transaction)', { body: true }],
  ['get', '/installments', 'Installments', 'Installments with derived paid amount (?bookingId, ?due=upcoming|overdue)', { paged: true }],
  ['post', '/installments', 'Installments', 'Add an installment', { body: true }],
  ['post', '/installments/generate', 'Installments', 'Generate an equal schedule', { body: true }],
  ['post', '/installments/{id}/cancel', 'Installments', 'Cancel an unpaid installment'],
  ['post', '/installments/{id}/payment', 'Installments', 'Record a payment against an installment', { body: true }],
  ['get', '/portal', 'Customer portal', 'Own bookings, schedule, payments and ownership (self:customer)'],
  ['get', '/portal/receipts/{id}', 'Customer portal', 'Own receipt'],
  ['get', '/notifications', 'Notifications', 'Own notifications (?unread=true)'],
  ['patch', '/notifications/{id}/read', 'Notifications', 'Mark read'],
  ['post', '/notifications/read-all', 'Notifications', 'Mark all read'],
  // ---------------------------------------------------------------- Phase 5
  ['get', '/brokers', 'Brokers', 'List (brokers: own subtree)', { paged: true }],
  ['post', '/brokers', 'Brokers', 'Register a broker (login + profile at P1; upline by id or referral code)', { body: true }],
  ['get', '/brokers/network', 'Brokers', 'Hierarchy tree with metrics'],
  ['get', '/brokers/me/dashboard', 'Brokers', 'Dashboard of the signed-in broker'],
  ['get', '/brokers/{id}', 'Brokers', 'Profile, metrics, upline history, promotions'],
  ['get', '/brokers/{id}/referrals', 'Brokers', 'Direct downline + upline history'],
  ['get', '/brokers/{id}/commissions', 'Brokers', 'Commission statement', { paged: true }],
  ['patch', '/brokers/{id}/upline', 'Brokers', 'Change upline (no cycles)', { body: true }],
  ['patch', '/brokers/{id}/status', 'Brokers', 'Activate / deactivate', { body: true }],
  ['post', '/brokers/{id}/level', 'Brokers', 'Manual level change (promotions:manage)', { body: true }],
  ['put', '/brokers/{id}/projects', 'Brokers', 'Replace the projects a broker may see { projectIds } (brokers:manage)', { body: true }],
  ['get', '/commissions', 'Commission', 'Ledger with summary (brokers: own only)', { paged: true }],
  ['get', '/commissions/config', 'Commission', 'Levels, rule versions and settings'],
  ['post', '/commissions/rules', 'Commission', 'New effective-dated rate version for a level', { body: true }],
  ['put', '/commissions/settings', 'Commission', 'Approval, eligibility and upline settings', { body: true }],
  ['patch', '/commissions/levels/{id}', 'Commission', 'Rename a level', { body: true }],
  ['post', '/commissions/calculate', 'Commission', 'Idempotent recalculation (?bookingId in body)', { body: true }],
  ['post', '/commissions/adjustments', 'Commission', 'Manual adjustment (pending approval)', { body: true }],
  ['post', '/commissions/{id}/approve', 'Commission', 'Approve / reject', { body: true }],
  ['post', '/commissions/{id}/reverse', 'Commission', 'Void (unpaid) or claw back (paid)', { body: true }],
  ['get', '/payouts', 'Payouts', 'Payouts (?status)'],
  ['post', '/payouts', 'Payouts', "Bundle a broker's approved commission", { body: true }],
  ['post', '/payouts/{id}/approve', 'Payouts', 'Approve'],
  ['post', '/payouts/{id}/mark-paid', 'Payouts', 'Record the transfer', { body: true }],
  ['post', '/payouts/{id}/cancel', 'Payouts', 'Cancel an unpaid payout'],
  ['get', '/promotions/rules', 'Promotions', 'Promotion criteria per level'],
  ['post', '/promotions/rules', 'Promotions', 'Create / replace criteria', { body: true }],
  ['post', '/promotions/evaluate', 'Promotions', 'Evaluate all brokers now'],
  ['get', '/promotions', 'Promotions', 'Recommendations and history (?status)'],
  ['post', '/promotions/{id}/decision', 'Promotions', 'Approve / reject a recommendation', { body: true }],
];

const extraPaths: Record<string, Record<string, unknown>> = {};
for (const [method, path, tag, summary, o = {}] of ops) {
  const params: unknown[] = [];
  if (path.includes('{id}')) params.push(idParam);
  if (o.paged) params.push(...paging);
  extraPaths[path] ??= {};
  extraPaths[path][method] = {
    tags: [tag],
    summary,
    ...(o.public ? { security: [] } : {}),
    ...(params.length ? { parameters: params } : {}),
    ...(o.body ? { requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
    responses: { 200: { description: 'OK' }, 400: error, 401: error, 402: error, 403: error, 404: error, 409: error },
  };
}

export const openApiDocument = {
  ...base,
  paths: Object.fromEntries(
    [...new Set([...Object.keys(base.paths), ...Object.keys(extraPaths)])].map((p) => [
      p,
      { ...(base.paths as Record<string, object>)[p], ...extraPaths[p] },
    ]),
  ),
};
