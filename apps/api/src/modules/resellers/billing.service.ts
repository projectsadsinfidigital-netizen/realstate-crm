/**
 * Reseller licence billing – thin TypeScript layer over the SQL functions in
 * prisma/migrations/20261121000000_reseller_billing (the database decides every amount).
 */
import type { Request } from 'express';
import type { RecordResellerPaymentInput, ResellerInvoiceDto } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, badRequest } from '../../shared/errors.js';
import { clearAuthCache } from '../../shared/auth-cache.js';

type InvoiceRow = Prisma.ResellerInvoiceGetPayload<{ include: { items: true; payments: true; reseller: { select: { name: true } } } }>;
type InvoiceBase = Prisma.ResellerInvoiceGetPayload<object> & Partial<Pick<InvoiceRow, 'items' | 'payments' | 'reseller'>>;

export function toInvoiceDto(i: InvoiceBase, detail = false): ResellerInvoiceDto {
  const dto: ResellerInvoiceDto = {
    id: i.id,
    resellerId: i.resellerId,
    ...(i.reseller ? { resellerName: i.reseller.name } : {}),
    invoiceNumber: i.invoiceNumber,
    planName: i.planName,
    billingCycle: i.billingCycle,
    periodStart: i.periodStart.toISOString(),
    periodEnd: i.periodEnd.toISOString(),
    includedCompanies: i.includedCompanies,
    billableCompanies: i.billableCompanies,
    extraCompanies: i.extraCompanies,
    baseAmount: i.baseAmount.toFixed(2),
    extraAmount: i.extraAmount.toFixed(2),
    usageAmount: i.usageAmount.toFixed(2),
    subtotal: i.subtotal.toFixed(2),
    gstRate: i.gstRate.toFixed(2),
    taxAmount: i.taxAmount.toFixed(2),
    totalAmount: i.totalAmount.toFixed(2),
    amountPaid: i.amountPaid.toFixed(2),
    amountDue: i.status === 'VOID' ? '0.00' : i.totalAmount.minus(i.amountPaid).toFixed(2),
    currency: i.currency,
    status: i.status,
    issuedAt: i.issuedAt.toISOString(),
    dueDate: i.dueDate.toISOString(),
    paidAt: i.paidAt?.toISOString() ?? null,
    voidedAt: i.voidedAt?.toISOString() ?? null,
    voidReason: i.voidReason,
  };
  if (detail) {
    dto.seller = i.sellerSnapshot;
    dto.buyer = i.buyerSnapshot;
    dto.items = (i.items ?? [])
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((it) => ({ kind: it.kind, description: it.description, quantity: it.quantity.toFixed(2), unitPrice: it.unitPrice.toFixed(2), amount: it.amount.toFixed(2) }));
    dto.payments = (i.payments ?? []).map((p) => ({
      id: p.id,
      amount: p.amount.toFixed(2),
      method: p.method,
      reference: p.reference,
      paidOn: p.paidOn.toISOString().slice(0, 10),
      createdAt: p.createdAt.toISOString(),
    }));
  }
  return dto;
}

export const invoiceDetailInclude = { items: true, payments: { orderBy: { createdAt: 'asc' } }, reseller: { select: { name: true } } } as const;

export interface BillingRunResult {
  skipped?: boolean;
  trialsConverted?: number;
  invoicesIssued?: number;
  remindersSent?: number;
  markedOverdue?: number;
  suspended?: number;
}

/** Daily reseller billing (also run by pg_cron). Idempotent. */
export async function runResellerBilling(now = new Date(), resellerId: string | null = null): Promise<BillingRunResult> {
  const [row] = await db.system(
    (tx) => tx.$queryRaw<{ result: BillingRunResult }[]>`
      SELECT app_private.reseller_billing_run(${now}::timestamptz, ${resellerId}::uuid) AS result`,
    { timeoutMs: 120_000 },
  );
  const result = row?.result ?? {};
  if (result.suspended || result.trialsConverted) clearAuthCache();
  return result;
}

/** Super Admin / Finance: records a manual UPI or bank payment (the actor is the signed-in user). */
export async function recordPayment(invoiceId: string, input: RecordResellerPaymentInput, idempotencyKey: string | undefined) {
  if (!idempotencyKey || !/^[A-Za-z0-9._:-]{8,100}$/.test(idempotencyKey)) {
    throw badRequest('Send a unique Idempotency-Key header (8–100 letters, digits, ".", "_", ":" or "-") with every payment.');
  }
  const [row] = await db.platform(
    (tx) => tx.$queryRaw<{ result: Record<string, unknown> }[]>`
      SELECT app_private.reseller_record_payment(
        ${invoiceId}::uuid, ${input.amount}::numeric, ${input.method}::"PaymentMethod", ${input.reference},
        ${input.paidOn}::date, ${idempotencyKey}, ${input.notes}) AS result`,
  );
  clearAuthCache();
  return row!.result;
}

export async function voidInvoice(invoiceId: string, reason: string) {
  const [row] = await db.platform(
    (tx) => tx.$queryRaw<{ result: Record<string, unknown> }[]>`
      SELECT app_private.reseller_void_invoice(${invoiceId}::uuid, ${reason}) AS result`,
  );
  clearAuthCache();
  return row!.result;
}

/** Reactivates a reseller (Super Admin) – lapsed periods restart today and are invoiced. */
export async function reactivateReseller(tx: Tx, resellerId: string) {
  const [row] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT app_private.reseller_reactivate(${resellerId}::uuid) AS ok`;
  return row?.ok ?? false;
}

/** Records WhatsApp / SMS messages sent for a company (server side, after a successful send). */
export async function recordMessageUsage(companyId: string, channel: 'WHATSAPP' | 'SMS', quantity: number, reference?: string) {
  const [row] = await db.system(
    (tx) => tx.$queryRaw<{ id: string }[]>`
      SELECT app_private.record_message_usage(${companyId}::uuid, ${channel}::"MessageChannel", ${quantity}::int, ${reference ?? null}) AS id`,
  );
  return row!.id;
}

/** The request's Idempotency-Key header (payments). */
export const idempotencyKeyOf = (req: Request) => req.get('idempotency-key')?.trim();

export const notFoundInvoice = () => new AppError(404, 'NOT_FOUND', 'Invoice not found.');
