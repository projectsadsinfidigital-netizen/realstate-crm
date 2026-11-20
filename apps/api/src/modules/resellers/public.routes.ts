/**
 * Public partner endpoints (marketing site / partner portal, no sign-in):
 *
 *   GET  /partners/plans   partner packages with prices from the database
 *   POST /partners/apply   "Become a partner" application → reseller PENDING + its first admin
 *
 * The applicant can then sign in on partners.<root> to follow the application. Nothing is
 * active until the Super Admin approves it (which starts the trial).
 */
import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { partnerApplicationSchema } from '@rems/shared-types';
import { env } from '../../config/env.js';
import { db } from '../../shared/db.js';
import { AppError, conflict } from '../../shared/errors.js';
import { authAdmin } from '../../shared/auth-admin.js';
import { parse } from '../../shared/validation.js';
import { toPlanDto, uniqueResellerSlug, writeResellerAudit } from './reseller-common.js';

export const publicPartnersRouter = Router();

/** Company hosts never serve partner endpoints. */
publicPartnersRouter.use((req, _res, next) => {
  if (req.tenant?.kind === 'COMPANY') throw new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`);
  next();
});

publicPartnersRouter.get('/plans', async (_req: Request, res: Response) => {
  const plans = await db.system((tx) => tx.resellerPlan.findMany({ where: { status: 'ACTIVE', isPublic: true }, orderBy: { sortOrder: 'asc' } }));
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ data: plans.map(toPlanDto) });
});

publicPartnersRouter.post(
  '/apply',
  rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    skip: () => env.NODE_ENV === 'test',
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many applications from this network. Try again later.', requestId: req.requestId } }),
  }),
  async (req: Request, res: Response) => {
    const input = parse(partnerApplicationSchema, req.body);
    const admin = authAdmin();
    // A new login only: an application never takes over an existing account.
    if (
      (await db.system((tx) => tx.resellerUser.count({ where: { email: input.email } }))) ||
      (await admin.findUserIdByEmail(input.email))
    ) {
      throw conflict('An account with this email already exists. Use a different email or contact us.', 'EMAIL_IN_USE');
    }
    const authUserId = await admin.createUser(input.email, input.password);
    try {
      const reseller = await db.system(async (tx) => {
        const r = await tx.reseller.create({
          data: {
            slug: await uniqueResellerSlug(tx, input.businessName),
            name: input.businessName,
            email: input.email,
            phone: input.phone,
            city: input.city,
            state: input.state,
            gstin: input.gstin ?? null,
            pan: input.pan ?? null,
            expectedCompanies: input.expectedCompanies,
            applicationNote: input.message,
            status: 'PENDING',
          },
        });
        const owner = await tx.resellerUser.create({
          data: { resellerId: r.id, authUserId, email: input.email, fullName: input.contactName, phone: input.phone, role: 'RESELLER_ADMIN' },
        });
        await tx.reseller.update({ where: { id: r.id }, data: { ownerResellerUserId: owner.id } });
        await writeResellerAudit(tx, req, {
          resellerId: r.id,
          action: 'RESELLER_APPLIED',
          entityType: 'Reseller',
          entityId: r.id,
          metadata: { email: input.email, city: input.city, expectedCompanies: input.expectedCompanies },
        });
        return r;
      });
      res.status(201).json({ id: reseller.id, slug: reseller.slug, status: reseller.status });
    } catch (err) {
      await admin.deleteUser(authUserId).catch(() => {});
      throw err;
    }
  },
);
