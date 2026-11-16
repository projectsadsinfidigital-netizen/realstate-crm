import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  REFUND_STATUSES,
  generateScheduleSchema,
  installmentListQuerySchema,
  installmentPaymentSchema,
  installmentSchema,
  payRefundSchema,
  recordPaymentSchema,
  refundTransactionSchema,
  reverseTransactionSchema,
  transactionListQuerySchema,
  uuidParamSchema,
  verifyTransactionSchema,
} from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import * as installments from '../installments/installments.service.js';
import * as service from './transactions.service.js';

const id = (req: Request) => parse(uuidParamSchema, req.params).id;

// ------------------------------------------------------------------ /transactions
export const transactionsRouter = Router();
transactionsRouter.use(requireModule('payments'));

transactionsRouter.get('/', requirePermission('transactions:read'), async (req: Request, res: Response) => {
  res.json(await service.listTransactions(req, companyOf(req).id, parse(transactionListQuerySchema, req.query)));
});

/** Records a payment as PENDING. The status is never taken from the client. */
transactionsRouter.post('/', requirePermission('transactions:manage'), async (req: Request, res: Response) => {
  res.status(201).json(await service.recordPayment(req, companyOf(req).id, parse(recordPaymentSchema, req.body)));
});

transactionsRouter.get('/:id', requirePermission('transactions:read'), async (req: Request, res: Response) => {
  res.json(await service.getTransaction(req, companyOf(req).id, id(req)));
});

transactionsRouter.post('/:id/verify', requirePermission('transactions:manage'), async (req: Request, res: Response) => {
  const { outcome, reason } = parse(verifyTransactionSchema, req.body);
  res.json(await service.verifyPayment(req, companyOf(req).id, id(req), outcome, reason));
});

transactionsRouter.post('/:id/reverse', requirePermission('transactions:manage'), async (req: Request, res: Response) => {
  const { reason } = parse(reverseTransactionSchema, req.body);
  res.json(await service.reversePayment(req, companyOf(req).id, id(req), reason));
});

transactionsRouter.post('/:id/refund', requirePermission('transactions:manage'), async (req: Request, res: Response) => {
  const { amount, reason } = parse(refundTransactionSchema, req.body);
  res.status(201).json(await service.createPaymentRefund(req, companyOf(req).id, id(req), amount, reason));
});

transactionsRouter.get('/:id/receipt', requirePermission('transactions:read'), async (req: Request, res: Response) => {
  res.json(await service.receiptFor(req, companyOf(req).id, id(req)));
});

// ------------------------------------------------------------------ /refunds
export const refundsRouter = Router();
refundsRouter.use(requireModule('payments'));

refundsRouter.get('/', requirePermission('transactions:read'), async (req: Request, res: Response) => {
  const { status } = parse(z.object({ status: z.enum(REFUND_STATUSES).optional() }), req.query);
  res.json({ data: await service.listRefunds(companyOf(req).id, status) });
});

refundsRouter.post('/:id/pay', requirePermission('transactions:manage'), async (req: Request, res: Response) => {
  res.json(await service.payRefund(req, companyOf(req).id, id(req), parse(payRefundSchema, req.body)));
});

// ------------------------------------------------------------------ /installments
export const installmentsRouter = Router();
installmentsRouter.use(requireModule('payments'));

installmentsRouter.get('/', requirePermission('installments:read'), async (req: Request, res: Response) => {
  res.json(await installments.listInstallments(req, companyOf(req).id, parse(installmentListQuerySchema, req.query)));
});

installmentsRouter.post('/', requirePermission('installments:manage'), async (req: Request, res: Response) => {
  const input = parse(installmentSchema, req.body);
  res.status(201).json({ id: await installments.addInstallment(req, companyOf(req).id, input) });
});

installmentsRouter.post('/generate', requirePermission('installments:manage'), async (req: Request, res: Response) => {
  await installments.generateSchedule(req, companyOf(req).id, parse(generateScheduleSchema, req.body));
  res.status(201).json({ ok: true });
});

installmentsRouter.post('/:id/cancel', requirePermission('installments:manage'), async (req: Request, res: Response) => {
  await installments.cancelInstallment(req, companyOf(req).id, id(req));
  res.json({ ok: true });
});

/** Records a (PENDING) payment against the installment's booking. */
installmentsRouter.post('/:id/payment', requirePermission('transactions:manage'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const input = parse(installmentPaymentSchema, req.body);
  const inst = await db.tenant(companyId, (tx) => tx.installment.findFirst({ where: { id: id(req), companyId, cancelledAt: null } }));
  if (!inst) throw notFound('Installment');
  const t = await service.recordPayment(req, companyId, {
    ...input,
    bookingId: inst.bookingId,
    category: 'INSTALLMENT',
    notes: input.notes ?? `Installment #${inst.installmentNumber}`,
  });
  res.status(201).json(t);
});
