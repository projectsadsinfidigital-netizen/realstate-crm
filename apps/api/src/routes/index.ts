/**
 * /api/v1 router.
 *
 *   /health, /files/:token                 no tenant, no auth
 *   resolveTenant
 *   ├── GET /plans                          public pricing (any host)
 *   ├── POST /auth/register                 public company sign-up (platform host)
 *   ├── /auth/me                            both contexts
 *   ├── /partners/plans, /partners/apply      public partner packages + application
 *   ├── company host  → authenticate → subscriptionGuard → company modules
 *   ├── partners host → authenticateReseller → reseller portal
 *   └── platform host → authenticate → Super Admin modules
 */
import { Router, type RequestHandler } from 'express';
import { resolveTenant } from '../middleware/tenant-resolver.js';
import { invalidateAuthCacheOnWrite } from '../shared/auth-cache.js';
import { authenticate } from '../middleware/authenticate.js';
import { subscriptionGuard } from '../middleware/subscription-guard.js';
import { db } from '../shared/db.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { usersRouter } from '../modules/users/users.routes.js';
import { permissionsRouter, rolesRouter } from '../modules/roles/roles.routes.js';
import { companyAuditRouter, platformAuditRouter } from '../modules/audit-logs/audit.routes.js';
import { companiesRouter } from '../modules/companies/companies.routes.js';
import { companyProfileRouter, registrationRouter } from '../modules/companies/registration.routes.js';
import { platformPlansRouter, publicPlansRouter } from '../modules/plans/plans.routes.js';
import { platformRouter } from '../modules/platform/platform.routes.js';
import { paymentsRouter, subscriptionsRouter } from '../modules/subscriptions/subscriptions.routes.js';
import { projectsRouter } from '../modules/projects/projects.routes.js';
import { layoutsRouter } from '../modules/layouts/layouts.routes.js';
import { buildingsRouter } from '../modules/buildings/buildings.routes.js';
import { expensesRouter } from '../modules/expenses/expenses.routes.js';
import { propertiesRouter } from '../modules/properties/properties.routes.js';
import { customersRouter } from '../modules/customers/customers.routes.js';
import { ownershipRouter } from '../modules/ownership/ownership.routes.js';
import { documentsRouter, fileDownloadRouter } from '../modules/documents/documents.routes.js';
import { reportsRouter } from '../modules/reports/reports.routes.js';
import { adjustmentsRouter, bookingsRouter } from '../modules/bookings/bookings.routes.js';
import { installmentsRouter, refundsRouter, transactionsRouter } from '../modules/transactions/transactions.routes.js';
import { brokersRouter } from '../modules/brokers/brokers.routes.js';
import { commissionsRouter, payoutsRouter } from '../modules/commissions/commissions.routes.js';
import { promotionsRouter } from '../modules/promotions/promotions.routes.js';
import { notificationsRouter } from '../modules/notifications/notifications.routes.js';
import { portalRouter } from '../modules/portal/portal.routes.js';
import { remindersRouter } from '../modules/finance/reminders.routes.js';
import { searchRouter } from '../modules/search/search.routes.js';
import { platformResellersRouter } from '../modules/resellers/platform-resellers.routes.js';
import { platformResellerBillingRouter } from '../modules/resellers/platform-billing.routes.js';
import { resellerPortalRouter } from '../modules/resellers/portal.routes.js';
import { publicPartnersRouter } from '../modules/resellers/public.routes.js';
import { publicBrandingRouter } from '../modules/resellers/branding.js';
import { publicSiteInfoRouter } from '../modules/platform/site-info.routes.js';
import { bucketFilesRouter } from '../shared/upload.js';
import { agencyDocumentsRouter, propertyMediaRouter } from '../modules/resellers/company-files.routes.js';

const health: RequestHandler = async (_req, res) => {
  try {
    await db.system((tx) => tx.$queryRaw`SELECT 1`);
    res.json({ status: 'ok', database: 'ok' });
  } catch {
    res.status(503).json({ status: 'degraded', database: 'unreachable' });
  }
};

// ---- company context
const companyApi = Router();
companyApi.use(authenticate, subscriptionGuard);
companyApi.use('/company', companyProfileRouter);
companyApi.use('/users', usersRouter);
companyApi.use('/roles', rolesRouter);
companyApi.use('/permissions', permissionsRouter);
companyApi.use('/audit-logs', companyAuditRouter);
companyApi.use('/subscriptions', subscriptionsRouter);
companyApi.use('/payments', paymentsRouter);
companyApi.use('/projects', projectsRouter);
companyApi.use('/layouts', layoutsRouter);
companyApi.use('/buildings', buildingsRouter);
companyApi.use('/expenses', expensesRouter);
companyApi.use('/properties', propertiesRouter);
companyApi.use('/customers', customersRouter);
companyApi.use('/ownership', ownershipRouter);
companyApi.use('/documents', documentsRouter);
companyApi.use('/reports', reportsRouter);
companyApi.use('/bookings', bookingsRouter);
companyApi.use('/adjustments', adjustmentsRouter);
companyApi.use('/transactions', transactionsRouter);
companyApi.use('/refunds', refundsRouter);
companyApi.use('/installments', installmentsRouter);
companyApi.use('/brokers', brokersRouter);
companyApi.use('/commissions', commissionsRouter);
companyApi.use('/payouts', payoutsRouter);
companyApi.use('/promotions', promotionsRouter);
companyApi.use('/notifications', notificationsRouter);
companyApi.use('/portal', portalRouter);
companyApi.use('/reminders', remindersRouter);
companyApi.use('/search', searchRouter);
companyApi.use('/agency-documents', agencyDocumentsRouter);
companyApi.use('/property-media', propertyMediaRouter);

// ---- platform (Super Admin) context
const platformApi = Router();
platformApi.use(authenticate);
platformApi.use('/companies', companiesRouter);
platformApi.use('/plans', platformPlansRouter); // POST /plans, PATCH /plans/:id
platformApi.use('/platform/plans', platformPlansRouter); // GET – all plans incl. inactive
platformApi.use('/platform/resellers', platformResellersRouter);
platformApi.use('/platform/reseller-billing', platformResellerBillingRouter);
platformApi.use('/platform', platformRouter);
platformApi.use('/audit-logs', platformAuditRouter);

export function apiRouter() {
  const api = Router();
  api.get('/health', health);
  api.use('/files', fileDownloadRouter);
  api.use(bucketFilesRouter); // /bucket-files/:token, /public-files/:bucket/* (local driver)
  api.use(invalidateAuthCacheOnWrite);
  api.use(resolveTenant);
  api.use('/plans', publicPlansRouter); // GET only; other methods fall through to the platform router
  api.use('/partners', publicPartnersRouter); // public partner packages + application
  api.use('/site/branding', publicBrandingRouter); // GET: who provides this page (white label)
api.use('/site/info', publicSiteInfoRouter); // GET: business name, address and contact details for the website
  api.use('/auth', registrationRouter);
  api.use('/auth', authRouter);
  api.use((req, res, next) => {
    const kind = req.tenant?.kind;
    const target = kind === 'COMPANY' ? companyApi : kind === 'RESELLER' ? resellerPortalRouter : platformApi;
    return target(req, res, next);
  });
  return api;
}
