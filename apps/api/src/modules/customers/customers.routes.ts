import { Router, type Request, type Response } from 'express';
import { customerListQuerySchema, customerSchema, updateCustomerSchema, uuidParamSchema, type CustomerStatementDto } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { db } from '../../shared/db.js';
import { notFound } from '../../shared/errors.js';
import { entityHistory } from '../../shared/history.js';
import { parse } from '../../shared/validation.js';
import { requireModule } from '../subscriptions/entitlements.js';
import { listOwnerships } from '../ownership/ownership.service.js';
import * as service from './customers.service.js';
import { customerStatement, statementCsv, statementFileName } from './statement.js';

export function sendStatement(res: Response, statement: CustomerStatementDto, format: unknown) {
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${statementFileName(statement, 'csv')}"`);
    // Byte-order mark so Excel opens the UTF-8 file with the right encoding.
    res.send(String.fromCharCode(0xfeff) + statementCsv(statement));
    return;
  }
  res.json(statement);
}

export const customersRouter = Router();
customersRouter.use(requireModule('customers'));

customersRouter.get('/', requirePermission('customers:read'), async (req: Request, res: Response) => {
  res.json(await service.listCustomers(companyOf(req).id, parse(customerListQuerySchema, req.query)));
});

customersRouter.post('/', requirePermission('customers:create'), async (req: Request, res: Response) => {
  res.status(201).json(await service.createCustomer(req, companyOf(req).id, parse(customerSchema, req.body)));
});

/** Profile plus property ownership (active and past). KYC references are masked without kyc:read. */
customersRouter.get('/:id', requirePermission('customers:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const customer = await service.getCustomer(companyId, id);
  if (!actorOf(req).permissions.has('kyc:read')) {
    customer.panNumber = customer.panNumber ? `******${customer.panNumber.slice(-4)}` : null;
    customer.aadhaarLast4 = customer.aadhaarLast4 ? '****' : null;
  }
  const ownership = actorOf(req).permissions.has('ownership:read')
    ? (await listOwnerships(companyId, { page: 1, pageSize: 100, customerId: id, activeOnly: false })).data
    : null;
  res.json({ customer, ownership });
});

/** Account statement: bookings, installments, payments and totals. ?format=csv for a spreadsheet. */
customersRouter.get('/:id/statement', requirePermission('customers:read', 'transactions:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const statement = await db.tenant(companyId, (tx) => customerStatement(tx, companyId, id));
  sendStatement(res, statement, req.query.format);
});

customersRouter.patch('/:id', requirePermission('customers:manage'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  res.json(await service.updateCustomer(req, companyOf(req).id, id, parse(updateCustomerSchema, req.body)));
});

customersRouter.get('/:id/history', requirePermission('customers:read'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const data = await db.tenant(companyId, async (tx) => {
    if (!(await tx.customer.count({ where: { id, companyId } }))) throw notFound('Customer');
    return entityHistory(tx, companyId, 'Customer', id);
  });
  res.json({ data });
});
