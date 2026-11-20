import { Router, type Request, type Response } from 'express';
import {
  adjustmentSchema,
  bookingListQuerySchema,
  cancellationDecisionSchema,
  cancellationRequestSchema,
  createBookingSchema,
  decisionSchema,
  uuidParamSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as service from './bookings.service.js';

export const bookingsRouter = Router();
bookingsRouter.use(requireModule('bookings'));

const id = (req: Request) => parse(uuidParamSchema, req.params).id;

/** List with filters. ?format=csv exports the complete details of every matching booking for Excel. */
bookingsRouter.get('/', requirePermission('bookings:read'), async (req: Request, res: Response) => {
  const q = parse(bookingListQuerySchema, req.query);
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bookings-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('Cache-Control', 'private, no-store');
    // BOM so Excel reads the ₹ and other characters as UTF-8.
    res.send(`${String.fromCharCode(0xfeff)}${await service.bookingsCsv(req, companyOf(req).id, q)}`);
    return;
  }
  res.json(await service.listBookings(req, companyOf(req).id, q));
});

bookingsRouter.post('/', requirePermission('bookings:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createBooking(req, companyOf(req).id, parse(createBookingSchema, req.body)));
});

bookingsRouter.get('/:id', requirePermission('bookings:read'), async (req: Request, res: Response) => {
  res.json(await service.getBookingDetail(req, companyOf(req).id, id(req)));
});

bookingsRouter.post('/:id/confirm', requirePermission('bookings:manage'), async (req: Request, res: Response) => {
  res.json(await service.confirmBooking(req, companyOf(req).id, id(req)));
});

bookingsRouter.post('/:id/complete', requirePermission('bookings:manage'), async (req: Request, res: Response) => {
  res.json(await service.completeBooking(req, companyOf(req).id, id(req)));
});

/** Requests cancellation (reason + refund amount). Approval is a separate step. */
bookingsRouter.post('/:id/cancel', requirePermission('bookings:cancel'), async (req: Request, res: Response) => {
  const { reason, refundAmount } = parse(cancellationRequestSchema, req.body);
  res.json(await service.requestCancellation(req, companyOf(req).id, id(req), reason, refundAmount));
});

bookingsRouter.post('/:id/cancellation/decision', requirePermission('cancellations:approve'), async (req: Request, res: Response) => {
  res.json(await service.decideCancellation(req, companyOf(req).id, id(req), parse(cancellationDecisionSchema, req.body)));
});

bookingsRouter.post('/:id/adjustments', requirePermission('bookings:manage'), async (req: Request, res: Response) => {
  const { amount, reason } = parse(adjustmentSchema, req.body);
  res.status(201).json(await service.addAdjustment(req, companyOf(req).id, id(req), amount, reason));
});

export const adjustmentsRouter = Router();
adjustmentsRouter.use(requireModule('bookings'));

adjustmentsRouter.post('/:id/decision', requirePermission('adjustments:approve'), async (req: Request, res: Response) => {
  const { approve, remarks } = parse(decisionSchema, req.body);
  res.json(await service.decideAdjustment(req, companyOf(req).id, id(req), approve, remarks));
});
