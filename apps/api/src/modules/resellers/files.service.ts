/**
 * Reseller files: logo (public), KYC documents (private), company documents (private) and
 * licence-invoice PDFs (private, generated once – an issued invoice never changes).
 *
 * Order for uploads: check content → store under a server-generated key → insert the row (RLS
 * decides whether the caller may) → if the insert fails, the stored object is removed again.
 */
import type { Request } from 'express';
import type { PartnerDocumentType } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { buckets, checkUpload, objectKey, SIGNED_URL_SECONDS, type BucketName } from '../../shared/buckets.js';
import { buildPdf, type PdfLine, type PdfRect, type PdfText } from '../../shared/simple-pdf.js';
import { resellerOf } from './reseller-auth.js';
import { writeResellerAudit } from './reseller-common.js';

type UploadedFile = { buffer: Buffer; originalname: string; size: number };

async function storeThen<T>(bucket: BucketName, key: string, mime: string, body: Buffer, record: () => Promise<T>): Promise<T> {
  await buckets.put(bucket, key, body, mime);
  try {
    return await record();
  } catch (err) {
    await buckets.remove(bucket, key);
    throw err;
  }
}

async function link(bucket: BucketName, key: string, name: string, mime: string) {
  return { url: await buckets.signedUrl(bucket, key, name, mime, SIGNED_URL_SECONDS), expiresInSeconds: SIGNED_URL_SECONDS, fileName: name, mimeType: mime };
}

// ------------------------------------------------------------------ logo
export async function uploadLogo(req: Request, file: UploadedFile) {
  const r = resellerOf(req);
  const f = checkUpload('reseller-logos', file);
  const key = objectKey(r.resellerId, [], f.ext);
  const previous = await db.reseller(r.resellerUserId, (tx) => tx.resellerBranding.findUnique({ where: { resellerId: r.resellerId }, select: { logoObjectKey: true } }));
  await storeThen('reseller-logos', key, f.mimeType, f.buffer, () =>
    db.reseller(r.resellerUserId, async (tx) => {
      await tx.resellerBranding.upsert({
        where: { resellerId: r.resellerId },
        create: { resellerId: r.resellerId, logoObjectKey: key, updatedById: r.resellerUserId },
        update: { logoObjectKey: key, updatedById: r.resellerUserId },
      });
      await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_LOGO_UPLOADED', entityType: 'ResellerBranding', entityId: r.resellerId, metadata: { sizeBytes: f.sizeBytes, type: f.mimeType } });
    }),
  );
  if (previous?.logoObjectKey) await buckets.remove('reseller-logos', previous.logoObjectKey);
  return { logoUrl: buckets.publicUrl('reseller-logos', key) };
}

export async function removeLogo(req: Request) {
  const r = resellerOf(req);
  const previous = await db.reseller(r.resellerUserId, async (tx) => {
    const b = await tx.resellerBranding.findUnique({ where: { resellerId: r.resellerId }, select: { logoObjectKey: true } });
    if (b?.logoObjectKey) {
      await tx.resellerBranding.update({ where: { resellerId: r.resellerId }, data: { logoObjectKey: null, updatedById: r.resellerUserId } });
      await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_LOGO_REMOVED', entityType: 'ResellerBranding', entityId: r.resellerId });
    }
    return b?.logoObjectKey ?? null;
  });
  if (previous) await buckets.remove('reseller-logos', previous);
}

// ------------------------------------------------------------------ KYC (reseller documents)
type ResellerDocRow = Prisma.ResellerDocumentGetPayload<object>;
type AgencyDocRow = Prisma.AgencyDocumentGetPayload<object>;

export const docDto = (d: ResellerDocRow | AgencyDocRow) => ({
  id: d.id,
  docType: d.docType,
  title: d.title,
  originalName: d.originalName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  status: d.status,
  reviewNote: d.reviewNote,
  reviewedAt: d.reviewedAt?.toISOString() ?? null,
  archivedAt: d.archivedAt?.toISOString() ?? null,
  createdAt: d.createdAt.toISOString(),
  ...('companyId' in d ? { companyId: d.companyId } : {}),
});

export async function listKyc(req: Request) {
  const r = resellerOf(req);
  const rows = await db.reseller(r.resellerUserId, (tx) => tx.resellerDocument.findMany({ where: { archivedAt: null }, orderBy: { createdAt: 'desc' } }));
  return rows.map(docDto);
}

export async function uploadKyc(req: Request, file: UploadedFile, meta: { docType: PartnerDocumentType; title: string }) {
  const r = resellerOf(req);
  const f = checkUpload('reseller-assets', file);
  const key = objectKey(r.resellerId, ['kyc'], f.ext);
  const row = await storeThen('reseller-assets', key, f.mimeType, f.buffer, () =>
    db.reseller(r.resellerUserId, async (tx) => {
      const d = await tx.resellerDocument.create({
        data: {
          resellerId: r.resellerId, docType: meta.docType, title: meta.title, bucket: 'reseller-assets', objectKey: key,
          originalName: f.originalName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, checksumSha256: f.checksum, uploadedById: r.resellerUserId,
        },
      });
      await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_KYC_UPLOADED', entityType: 'ResellerDocument', entityId: d.id, metadata: { docType: meta.docType } });
      return d;
    }),
  );
  return docDto(row);
}

export async function kycDownload(req: Request, id: string) {
  const r = resellerOf(req);
  const d = await db.reseller(r.resellerUserId, (tx) => tx.resellerDocument.findUnique({ where: { id } }));
  if (!d) throw notFound('Document');
  return link('reseller-assets', d.objectKey, d.originalName, d.mimeType);
}

export async function archiveKyc(req: Request, id: string) {
  const r = resellerOf(req);
  await db.reseller(r.resellerUserId, async (tx) => {
    const n = await tx.resellerDocument.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
    if (!n.count) throw notFound('Document');
    await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_KYC_ARCHIVED', entityType: 'ResellerDocument', entityId: id });
  });
}

/** Super Admin review (approve / reject with a note). */
export async function reviewKyc(req: Request, id: string, status: 'APPROVED' | 'REJECTED', note: string | null) {
  return db.platform(async (tx) => {
    const d = await tx.resellerDocument.findUnique({ where: { id } });
    if (!d) throw notFound('Document');
    const row = await tx.resellerDocument.update({ where: { id }, data: { status, reviewNote: note, reviewedById: req.actor!.userId, reviewedAt: new Date() } });
    await writeResellerAudit(tx, req, { resellerId: d.resellerId, action: `RESELLER_KYC_${status}`, entityType: 'ResellerDocument', entityId: id, metadata: { note } });
    return docDto(row);
  });
}

export async function platformKycList(resellerId: string) {
  const rows = await db.platform(async (tx) => {
    if (!(await tx.reseller.count({ where: { id: resellerId } }))) throw notFound('Reseller');
    return tx.resellerDocument.findMany({ where: { resellerId }, orderBy: { createdAt: 'desc' } });
  });
  return rows.map(docDto);
}

export async function platformKycDownload(id: string) {
  const d = await db.platform((tx) => tx.resellerDocument.findUnique({ where: { id } }));
  if (!d) throw notFound('Document');
  return link('reseller-assets', d.objectKey, d.originalName, d.mimeType);
}

// ------------------------------------------------------------------ company documents
type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** Lists / stores / links company documents. `run` decides the access mode (reseller portal or company). */
export async function listAgencyDocs(run: Run, companyId: string) {
  const rows = await run((tx) => tx.agencyDocument.findMany({ where: { companyId, archivedAt: null }, orderBy: { createdAt: 'desc' } }));
  return rows.map(docDto);
}

export async function uploadAgencyDoc(
  req: Request,
  run: Run,
  companyId: string,
  file: UploadedFile,
  meta: { docType: PartnerDocumentType; title: string },
  uploader: { resellerId: string | null; userId: string | null; resellerUserId: string | null },
) {
  const f = checkUpload('agency-documents', file);
  const key = objectKey(companyId, [], f.ext);
  const row = await storeThen('agency-documents', key, f.mimeType, f.buffer, () =>
    run(async (tx) => {
      if (!(await tx.company.count({ where: { id: companyId } }))) throw notFound('Company');
      const d = await tx.agencyDocument.create({
        data: {
          companyId, resellerId: uploader.resellerId, docType: meta.docType, title: meta.title, bucket: 'agency-documents', objectKey: key,
          originalName: f.originalName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, checksumSha256: f.checksum,
          uploadedByUserId: uploader.userId, uploadedByResellerUserId: uploader.resellerUserId,
        },
      });
      if (uploader.resellerId) {
        await writeResellerAudit(tx, req, { resellerId: uploader.resellerId, companyId, action: 'AGENCY_DOCUMENT_UPLOADED', entityType: 'AgencyDocument', entityId: d.id, metadata: { docType: meta.docType } });
      }
      return d;
    }),
  );
  return docDto(row);
}

export async function agencyDocDownload(run: Run, companyId: string, id: string) {
  const d = await run((tx) => tx.agencyDocument.findFirst({ where: { id, companyId } }));
  if (!d) throw notFound('Document');
  return link('agency-documents', d.objectKey, d.originalName, d.mimeType);
}

// ------------------------------------------------------------------ invoice PDF
const money = (d: Prisma.Decimal | { toFixed(n: number): string }) =>
  Number(d.toFixed(2)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

type InvoiceForPdf = Prisma.ResellerInvoiceGetPayload<{ include: { items: true } }>;

export function renderInvoicePdf(inv: InvoiceForPdf): Buffer {
  const seller = (inv.sellerSnapshot ?? {}) as Record<string, string | null>;
  const buyer = (inv.buyerSnapshot ?? {}) as Record<string, string | null>;
  const texts: PdfText[] = [];
  const lines: PdfLine[] = [];
  const rects: PdfRect[] = [{ x: 40, y: 40, w: 515, h: 4, fill: [37, 99, 235] }];
  const t = (x: number, y: number, text: string, o: Partial<PdfText> = {}) => texts.push({ x, y, text, ...o });

  t(40, 75, 'TAX INVOICE', { size: 18, bold: true });
  t(555, 70, inv.invoiceNumber, { size: 11, bold: true, align: 'right' });
  t(555, 86, `Issued ${date(inv.issuedAt)}  ·  Due ${date(inv.dueDate)}`.replace('·', '-'), { size: 9, align: 'right', color: [90, 98, 112] });

  t(40, 115, 'From', { size: 8, bold: true, color: [90, 98, 112] });
  t(40, 129, seller.name || 'Platform', { size: 10, bold: true });
  if (seller.gstin) t(40, 143, `GSTIN ${seller.gstin}`, { size: 9 });
  (seller.address ?? '').split(/\n|,\s*/).filter(Boolean).slice(0, 3).forEach((l, i) => t(40, 157 + i * 12, l, { size: 9 }));

  t(320, 115, 'Bill to', { size: 8, bold: true, color: [90, 98, 112] });
  t(320, 129, buyer.legalName || buyer.name || '', { size: 10, bold: true });
  let by = 143;
  const buyerLines = [
    buyer.gstin ? `GSTIN ${buyer.gstin}` : null,
    buyer.address,
    [buyer.city, buyer.state, buyer.pincode].filter(Boolean).join(', '),
    buyer.email,
  ];
  for (const l of buyerLines) {
    if (!l) continue;
    t(320, by, l, { size: 9 });
    by += 12;
  }

  t(40, 215, `Licence period ${date(inv.periodStart)} - ${date(new Date(inv.periodEnd.getTime() - 1))}  (${inv.billingCycle === 'ANNUAL' ? 'annual' : 'monthly'})`, { size: 9 });
  t(40, 229, `Companies billed: ${inv.billableCompanies} (included ${inv.includedCompanies}, extra ${inv.extraCompanies})`, { size: 9 });

  // Items
  let y = 260;
  rects.push({ x: 40, y: y - 13, w: 515, h: 20, fill: [241, 245, 249] });
  t(48, y, 'Description', { size: 9, bold: true });
  t(390, y, 'Qty', { size: 9, bold: true, align: 'right' });
  t(470, y, 'Rate', { size: 9, bold: true, align: 'right' });
  t(547, y, 'Amount', { size: 9, bold: true, align: 'right' });
  y += 22;
  for (const it of [...inv.items].sort((a, b) => a.sortOrder - b.sortOrder)) {
    t(48, y, it.description.slice(0, 70), { size: 9 });
    t(390, y, it.quantity.toFixed(0), { size: 9, align: 'right' });
    t(470, y, money(it.unitPrice), { size: 9, align: 'right' });
    t(547, y, money(it.amount), { size: 9, align: 'right' });
    lines.push({ x1: 40, y1: y + 7, x2: 555, y2: y + 7, color: [226, 232, 240] });
    y += 20;
  }

  // Totals
  y += 8;
  const total = (label: string, value: string, bold = false) => {
    t(470, y, label, { size: 9, bold, align: 'right' });
    t(547, y, value, { size: 9, bold, align: 'right' });
    y += 15;
  };
  total('Subtotal', money(inv.subtotal));
  total(`GST ${inv.gstRate.toFixed(2).replace(/\.00$/, '')}%`, money(inv.taxAmount));
  lines.push({ x1: 360, y1: y - 6, x2: 555, y2: y - 6, color: [148, 163, 184] });
  y += 4;
  total(`Total (${inv.currency})`, `Rs. ${money(inv.totalAmount)}`, true);

  t(40, 790, 'Pay by UPI or bank transfer and quote the invoice number. Computer-generated invoice; no signature required.', { size: 8, color: [90, 98, 112] });
  return buildPdf({ texts, lines, rects, title: inv.invoiceNumber });
}

/**
 * Signed link to the invoice PDF, generating and storing it on first use. `read` loads the
 * invoice in the caller's access mode (reseller portal or platform) – that is the permission check.
 */
export async function invoicePdfLink(read: (tx: Tx) => Promise<InvoiceForPdf | null>, run: Run) {
  const inv = await run(read);
  if (!inv) throw notFound('Invoice');
  const name = `${inv.invoiceNumber.replace(/\//g, '-')}.pdf`;
  let key = inv.pdfObjectKey;
  if (!key) {
    key = `${inv.resellerId}/invoices/${inv.id}.pdf`;
    const pdf = renderInvoicePdf(inv);
    await buckets.put('reseller-invoices', key, pdf, 'application/pdf').catch((err: NodeJS.ErrnoException | AppError) => {
      // Generated in parallel by another request: the stored file is identical.
      const exists = (err as NodeJS.ErrnoException).code === 'EEXIST' || (err instanceof AppError && err.code === 'OBJECT_EXISTS');
      if (!exists) throw err;
    });
    await db.system((tx) => tx.resellerInvoice.updateMany({ where: { id: inv.id, pdfObjectKey: null }, data: { pdfObjectKey: key } }));
  }
  return link('reseller-invoices', key, name, 'application/pdf');
}
