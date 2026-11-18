import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { closureRequestSchema, registerCompanySchema, transferCompanyOwnerSchema, updateCompanySchema } from '@rems/shared-types';
import { cancelClosure, requestClosure } from './closure.js';
import { env } from '../../config/env.js';
import { requireOwner, requirePermission } from '../../middleware/authenticate.js';
import { transferOwnership } from './ownership.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { AppError } from '../../shared/errors.js';
import { parse } from '../../shared/validation.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { companyDetail, registerCompany, updateCompany } from './companies.service.js';

/** POST /auth/register – public company sign-up (platform host). */
export const registrationRouter = Router();

registrationRouter.post(
  '/register',
  rateLimit({
    windowMs: 60 * 60_000,
    limit: 10,
    skip: () => env.NODE_ENV === 'test',
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many sign-ups from this network. Try again later.', requestId: req.requestId } }),
  }),
  async (req: Request, res: Response) => {
    if (req.tenant?.kind !== 'PLATFORM') {
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'Sign up on the main website address.');
    }
    const input = parse(registerCompanySchema, req.body);
    res.status(201).json(await registerCompany(req, input, 'self'));
  },
);

/** GET/PATCH /company – a company's own profile (name, GSTIN, address – used on invoices). */
export const companyProfileRouter = Router();

companyProfileRouter.get('/', requirePermission('settings:read'), async (req: Request, res: Response) => {
  const id = companyOf(req).id;
  res.json(await db.tenant(id, (tx) => companyDetail(tx, id)));
});

companyProfileRouter.patch('/', requirePermission('settings:manage'), async (req: Request, res: Response) => {
  const id = companyOf(req).id;
  const input = parse(updateCompanySchema, req.body);
  // Tenants cannot write the companies table under RLS; the id comes from the resolved host, never the client.
  await db.system(async (tx) => {
    await updateCompany(tx, id, input);
    await writeAudit(tx, req, { companyId: id, action: 'COMPANY_PROFILE_UPDATED', entityType: 'Company', entityId: id, metadata: input });
  });
  res.json(await db.tenant(id, (tx) => companyDetail(tx, id)));
});

/** POST /company/owner/transfer – the owner hands the company over to another team member. */
companyProfileRouter.post('/owner/transfer', requireOwner, async (req: Request, res: Response) => {
  const id = companyOf(req).id;
  const { userId, reason } = parse(transferCompanyOwnerSchema, req.body);
  await db.tenant(id, (tx) => transferOwnership(req, tx, id, userId, reason, 'OWNER'));
  res.json(await db.tenant(id, (tx) => companyDetail(tx, id)));
});

/** POST /company/closure-request – the owner asks the platform to close the company. */
companyProfileRouter.post('/closure-request', requireOwner, async (req: Request, res: Response) => {
  const id = companyOf(req).id;
  const { reason } = parse(closureRequestSchema, req.body);
  await db.tenant(id, (tx) => requestClosure(req, tx, id, req.actor!.userId, reason));
  res.status(201).json(await db.tenant(id, (tx) => companyDetail(tx, id)));
});

/** POST /company/closure-request/cancel – the owner withdraws an open request. */
companyProfileRouter.post('/closure-request/cancel', requireOwner, async (req: Request, res: Response) => {
  const id = companyOf(req).id;
  await db.tenant(id, (tx) => cancelClosure(req, tx, id));
  res.json(await db.tenant(id, (tx) => companyDetail(tx, id)));
});
