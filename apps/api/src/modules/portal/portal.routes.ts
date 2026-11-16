/**
 * Customer self-service (role CUSTOMER, permission self:customer). Read-only: own profile,
 * properties, bookings, installments, payments and receipts. Customers can never change money records.
 */
import { Router, type Request, type Response } from 'express';
import { uuidParamSchema, type CustomerPortalDto } from '@rems/shared-types';
import { requirePermission } from '../../middleware/authenticate.js';
import { actorOf, companyOf } from '../../shared/context.js';
import { db, type Tx } from '../../shared/db.js';
import { forbidden } from '../../shared/errors.js';
import { day } from '../../shared/counters.js';
import { parse } from '../../shared/validation.js';
import { allocate, ledgersFor } from '../finance/ledger.js';
import { bookingInclude, toBookingDto, toTransactionDto, transactionInclude } from '../bookings/mappers.js';
import { receiptFor } from '../transactions/transactions.service.js';
import { customerStatement } from '../customers/statement.js';
import { sendStatement } from '../customers/customers.routes.js';

async function ownCustomer(tx: Tx, req: Request) {
  const c = await tx.customer.findFirst({ where: { companyId: companyOf(req).id, userId: actorOf(req).userId } });
  if (!c) throw forbidden('Your login is not linked to a customer record yet. Please contact the office.', 'NO_CUSTOMER_PROFILE');
  return c;
}

export const portalRouter = Router();

portalRouter.get('/', requirePermission('self:customer'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const body: CustomerPortalDto = await db.tenant(companyId, async (tx) => {
    const c = await ownCustomer(tx, req);
    const bookings = await tx.booking.findMany({ where: { companyId, customerId: c.id }, include: bookingInclude, orderBy: { createdAt: 'desc' } });
    const ids = bookings.map((b) => b.id);
    const [ledgers, installments, transactions, ownership] = await Promise.all([
      ledgersFor(tx, companyId, ids),
      tx.installment.findMany({ where: { companyId, bookingId: { in: ids }, cancelledAt: null } }),
      tx.transaction.findMany({ where: { companyId, bookingId: { in: ids }, status: { in: ['SUCCESS', 'REFUNDED', 'PENDING'] } }, include: transactionInclude, orderBy: { paymentDate: 'desc' } }),
      tx.ownershipRecord.findMany({
        where: { companyId, customerId: c.id, endDate: null },
        include: { property: { select: { propertyCode: true, project: { select: { projectName: true } } } } },
      }),
    ]);
    return {
      customer: { fullName: c.fullName, customerCode: c.customerCode, mobile: c.mobile, email: c.email },
      bookings: bookings.map((b) => {
        const l = ledgers.get(b.id)!;
        // Brokers' identities are internal; customers see only the booking itself.
        return {
          ...toBookingDto(b, l),
          broker: null,
          installments: b.status === 'CANCELLED' ? [] : allocate(installments.filter((i) => i.bookingId === b.id), l.netCollected),
          transactions: transactions.filter((t) => t.bookingId === b.id).map(toTransactionDto),
        };
      }),
      ownership: ownership.map((o) => ({
        propertyCode: o.property.propertyCode,
        projectName: o.property.project.projectName,
        percentage: o.percentage.toFixed(2),
        startDate: day(o.startDate)!,
      })),
    };
  });
  res.json(body);
});

/** The signed-in customer's own statement (?format=csv for a spreadsheet). */
portalRouter.get('/statement', requirePermission('self:customer'), async (req: Request, res: Response) => {
  const companyId = companyOf(req).id;
  const statement = await db.tenant(companyId, async (tx) => customerStatement(tx, companyId, (await ownCustomer(tx, req)).id));
  sendStatement(res, statement, req.query.format);
});

portalRouter.get('/receipts/:id', requirePermission('self:customer'), async (req: Request, res: Response) => {
  const { id } = parse(uuidParamSchema, req.params);
  const companyId = companyOf(req).id;
  const customer = await db.tenant(companyId, (tx) => ownCustomer(tx, req));
  res.json(await receiptFor(req, companyId, id, customer.id));
});
