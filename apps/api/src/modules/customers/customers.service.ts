/**
 * Customers = property purchasers (or registered prospective purchasers). Not sales leads.
 * Codes are sequential per company (CUS-0001). Mobile numbers are unique per company.
 * KYC: only references are stored here (PAN, last 4 of Aadhaar, status); scans live in documents.
 */
import type { Request } from 'express';
import type { z } from 'zod';
import type { CustomerDto, CustomerInput, Paginated, customerListQuerySchema, updateCustomerSchema } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { db } from '../../shared/db.js';
import { conflict, notFound } from '../../shared/errors.js';
import { day, nextCounter, pad, toDate } from '../../shared/counters.js';
import { diff } from '../../shared/history.js';
import { writeAudit } from '../audit-logs/audit.service.js';
import { assertWithinLimit } from '../subscriptions/entitlements.js';

type Row = Prisma.CustomerGetPayload<object>;

export const toCustomerDto = (c: Row): CustomerDto => ({
  id: c.id,
  customerCode: c.customerCode,
  fullName: c.fullName,
  mobile: c.mobile,
  alternateMobile: c.alternateMobile,
  email: c.email,
  address: c.address,
  city: c.city,
  state: c.state,
  pincode: c.pincode,
  dateOfBirth: day(c.dateOfBirth),
  panNumber: c.panNumber,
  aadhaarLast4: c.aadhaarLast4,
  kycStatus: c.kycStatus,
  notes: c.notes,
  status: c.status,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

export async function listCustomers(companyId: string, q: z.infer<typeof customerListQuerySchema>): Promise<Paginated<CustomerDto>> {
  const where: Prisma.CustomerWhereInput = {
    companyId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.kycStatus ? { kycStatus: q.kycStatus } : {}),
    ...(q.search
      ? {
          OR: [
            { fullName: { contains: q.search, mode: 'insensitive' } },
            { customerCode: { contains: q.search, mode: 'insensitive' } },
            { mobile: { contains: q.search.replace(/\D/g, '') || q.search } },
            { email: { contains: q.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  return db.tenant(companyId, async (tx) => {
    const [rows, total] = await Promise.all([
      tx.customer.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      tx.customer.count({ where }),
    ]);
    return { data: rows.map(toCustomerDto), page: q.page, pageSize: q.pageSize, total };
  });
}

export async function getCustomer(companyId: string, id: string) {
  const c = await db.tenant(companyId, (tx) => tx.customer.findFirst({ where: { id, companyId } }));
  if (!c) throw notFound('Customer');
  return toCustomerDto(c);
}

export async function createCustomer(req: Request, companyId: string, input: CustomerInput) {
  const c = await db.tenant(companyId, async (tx) => {
    if (await tx.customer.count({ where: { companyId, mobile: input.mobile } })) {
      throw conflict('A customer with this mobile number already exists.', 'DUPLICATE_MOBILE');
    }
    await assertWithinLimit(tx, companyId, 'customers');
    const n = await nextCounter(tx, companyId, 'customer');
    const created = await tx.customer.create({
      data: { ...input, companyId, customerCode: `CUS-${pad(n)}`, dateOfBirth: toDate(input.dateOfBirth) },
    });
    await writeAudit(tx, req, {
      companyId,
      action: 'CUSTOMER_CREATED',
      entityType: 'Customer',
      entityId: created.id,
      metadata: { customerCode: created.customerCode },
    });
    return created;
  });
  return toCustomerDto(c);
}

export async function updateCustomer(req: Request, companyId: string, id: string, input: z.infer<typeof updateCustomerSchema>) {
  const c = await db.tenant(companyId, async (tx) => {
    const before = await tx.customer.findFirst({ where: { id, companyId } });
    if (!before) throw notFound('Customer');
    if (input.mobile && input.mobile !== before.mobile) {
      if (await tx.customer.count({ where: { companyId, mobile: input.mobile } })) {
        throw conflict('A customer with this mobile number already exists.', 'DUPLICATE_MOBILE');
      }
    }
    // Re-activating a customer record takes a slot in the customer limit.
    if (input.status === 'ACTIVE' && before.status !== 'ACTIVE') await assertWithinLimit(tx, companyId, 'customers');
    const { dateOfBirth, ...rest } = input;
    const data: Prisma.CustomerUpdateInput = {
      ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
      ...(dateOfBirth !== undefined ? { dateOfBirth: toDate(dateOfBirth) } : {}),
      ...(input.kycStatus && input.kycStatus !== before.kycStatus
        ? { kycVerifiedAt: input.kycStatus === 'VERIFIED' ? new Date() : null }
        : {}),
    };
    const updated = await tx.customer.update({ where: { id }, data });
    // Never put full KYC values in the audit trail – only which fields changed.
    const changes = diff(before, input as Record<string, unknown>);
    for (const k of ['panNumber', 'aadhaarLast4'] as const) if (changes[k]) changes[k] = { from: '***', to: '***' };
    await writeAudit(tx, req, {
      companyId,
      action: input.kycStatus && input.kycStatus !== before.kycStatus ? 'CUSTOMER_KYC_STATUS_CHANGED' : 'CUSTOMER_UPDATED',
      entityType: 'Customer',
      entityId: id,
      metadata: JSON.parse(JSON.stringify(changes)),
    });
    return updated;
  });
  return toCustomerDto(c);
}
