import type { BookingDto, CommissionDto, TransactionDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { day, iso } from '../../shared/counters.js';
import { summaryDto, type Ledger } from '../finance/ledger.js';

export const bookingInclude = {
  property: { select: { id: true, propertyCode: true, propertyType: true, status: true, projectId: true, project: { select: { id: true, projectName: true } } } },
  customer: { select: { id: true, fullName: true, customerCode: true, mobile: true } },
  broker: { select: { id: true, brokerCode: true, user: { select: { fullName: true } } } },
} satisfies Prisma.BookingInclude;

export type BookingRow = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

export function toBookingDto(b: BookingRow, ledger: Ledger): BookingDto {
  return {
    id: b.id,
    bookingNumber: b.bookingNumber,
    bookingDate: day(b.bookingDate)!,
    status: b.status,
    paymentStatus: b.paymentStatus,
    agreedPrice: b.agreedPrice.toFixed(2),
    bookingAmount: b.bookingAmount.toFixed(2),
    referenceNumber: b.referenceNumber,
    notes: b.notes,
    project: b.property.project,
    property: { id: b.property.id, propertyCode: b.property.propertyCode, propertyType: b.property.propertyType, status: b.property.status },
    customer: b.customer,
    broker: b.broker ? { id: b.broker.id, brokerCode: b.broker.brokerCode, fullName: b.broker.user.fullName } : null,
    summary: summaryDto(ledger),
    createdAt: b.createdAt.toISOString(),
  };
}

export const transactionInclude = {
  booking: { select: { bookingNumber: true, customer: { select: { fullName: true } } } },
  receipt: { select: { receiptNumber: true } },
} satisfies Prisma.TransactionInclude;

export type TransactionRow = Prisma.TransactionGetPayload<{ include: typeof transactionInclude }>;

export function toTransactionDto(t: TransactionRow): TransactionDto {
  return {
    id: t.id,
    transactionNumber: t.transactionNumber,
    bookingId: t.bookingId,
    bookingNumber: t.booking.bookingNumber,
    customerName: t.booking.customer.fullName,
    type: t.type,
    category: t.category,
    amount: t.amount.toFixed(2),
    paymentMethod: t.paymentMethod,
    transactionReference: t.transactionReference,
    paymentDate: day(t.paymentDate)!,
    status: t.status,
    statusReason: t.statusReason,
    notes: t.notes,
    receiptNumber: t.receipt?.receiptNumber ?? null,
    verifiedAt: iso(t.verifiedAt),
    createdAt: t.createdAt.toISOString(),
  };
}

export const commissionInclude = {
  broker: { select: { id: true, brokerCode: true, user: { select: { fullName: true } } } },
  booking: { select: { bookingNumber: true } },
  transaction: { select: { transactionNumber: true } },
  payout: { select: { payoutNumber: true } },
} satisfies Prisma.CommissionInclude;

export type CommissionRow = Prisma.CommissionGetPayload<{ include: typeof commissionInclude }>;

export function toCommissionDto(c: CommissionRow): CommissionDto {
  return {
    id: c.id,
    commissionNumber: c.commissionNumber,
    kind: c.kind,
    status: c.status,
    broker: { id: c.broker.id, brokerCode: c.broker.brokerCode, fullName: c.broker.user.fullName },
    bookingId: c.bookingId,
    bookingNumber: c.booking?.bookingNumber ?? null,
    transactionNumber: c.transaction?.transactionNumber ?? null,
    levelSnapshot: c.levelSnapshot,
    rateSnapshot: c.rateSnapshot.toFixed(3),
    basis: c.basis,
    uplineGeneration: c.uplineGeneration,
    eligibleAmount: c.eligibleAmount.toFixed(2),
    amount: c.amount.toFixed(2),
    remarks: c.remarks,
    payoutNumber: c.payout?.payoutNumber ?? null,
    createdAt: c.createdAt.toISOString(),
    decidedAt: iso(c.decidedAt),
    paidAt: iso(c.paidAt),
  };
}
