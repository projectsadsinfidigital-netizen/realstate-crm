import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { humanize } from '@estatepro/shared';
import type { ReportResult } from '@/api';
import type { getTransaction } from '@/mock/services/transactions';
import type { commissionStatement } from '@/mock/services/commissions';
import { pctUnitsToString } from './money';
import { formatDate } from './format';

// Built-in PDF fonts have no ₹ glyph, so PDFs use "Rs." with Indian digit grouping.
const num = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (paise: number) => `${paise < 0 ? '-' : ''}Rs. ${num.format(Math.abs(paise) / 100)}`;
const NAVY: [number, number, number] = [18, 48, 90];

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n: number) {
  return n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}
function threeDigits(n: number) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' ');
}
/** Indian numbering system: crore, lakh, thousand. */
export function rupeesInWords(paise: number) {
  let n = Math.floor(Math.abs(paise) / 100);
  const p = Math.abs(paise) % 100;
  if (n === 0 && p === 0) return 'Rupees Zero Only';
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1e3);
  n %= 1e3;
  if (crore) parts.push(`${crore > 99 ? threeDigits(crore) : twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  return `Rupees ${parts.join(' ')}${p ? ` and ${twoDigits(p)} Paise` : ''} Only`;
}

function header(doc: jsPDF, title: string, company: { companyName: string; companyAddress?: string; companyPhone?: string; companyEmail?: string; gstin?: string }) {
  const w = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, w, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(company.companyName, 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text([company.companyAddress, [company.companyPhone, company.companyEmail, company.gstin && `GSTIN ${company.gstin}`].filter(Boolean).join('  |  ')].filter(Boolean) as string[], 14, 17.5);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(title, w - 14, 12, { align: 'right' });
  doc.setTextColor(15, 23, 42);
}

function footer(doc: jsPDF, note: string) {
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const h = doc.internal.pageSize.getHeight();
    const w = doc.internal.pageSize.getWidth();
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(note, 14, h - 8);
    doc.text(`Page ${i} of ${pages}`, w - 14, h - 8, { align: 'right' });
  }
}

export function downloadReceipt(d: ReturnType<typeof getTransaction>) {
  const { transaction: t, customer, plot, project, booking, receipts, settings } = d;
  const doc = new jsPDF();
  header(doc, t.type === 'REFUND' ? 'REFUND VOUCHER' : 'PAYMENT RECEIPT', settings);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  const left = [
    ['Receipt No.', t.receiptNo ?? 'Not issued (unverified)'],
    ['Receipt Date', formatDate(t.verifiedAt ?? t.transactionDate)],
    ['Transaction ID', t.code],
    ['Booking ID', booking.code],
  ];
  const right = [
    ['Received from', customer.fullName],
    ['Customer ID', customer.code],
    ['Mobile', `+91 ${customer.mobile}`],
    ['Project / Plot', `${project.name} / ${plot.plotNumber}`],
  ];
  autoTable(doc, {
    startY: 34,
    body: left.map((l, i) => [l[0]!, l[1]!, right[i]![0]!, right[i]![1]!]),
    theme: 'plain',
    styles: { fontSize: 9.5, cellPadding: 1.4 },
    columnStyles: { 0: { textColor: [100, 116, 139], cellWidth: 30 }, 1: { fontStyle: 'bold', cellWidth: 60 }, 2: { textColor: [100, 116, 139], cellWidth: 30 }, 3: { fontStyle: 'bold' } },
  });
  autoTable(doc, {
    head: [['Description', 'Payment method', 'Reference', 'Amount']],
    body: [[`${humanize(t.type)} – Plot ${plot.plotNumber} (${plot.areaSqFt} sq ft)`, humanize(t.paymentMethod), t.paymentReference, rs(t.amountPaise)]],
    headStyles: { fillColor: NAVY },
    styles: { fontSize: 9.5 },
    columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = (doc as any).lastAutoTable.finalY + 6;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'italic');
  doc.text(`Amount in words: ${rupeesInWords(t.amountPaise)}`, 14, y);
  y += 8;
  autoTable(doc, {
    startY: y,
    head: [['Account summary for this booking', '']],
    body: [
      ['Plot price', rs(booking.plotPricePaise)],
      ['Total received (verified)', rs(receipts.net)],
      ['Outstanding balance', rs(receipts.outstanding)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 250], textColor: [15, 23, 42] },
    styles: { fontSize: 9.5 },
    columnStyles: { 1: { halign: 'right' } },
    tableWidth: 100,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = (doc as any).lastAutoTable.finalY + 10;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Status: ${humanize(t.verificationStatus)}${t.verifiedBy ? ` by ${t.verifiedBy} on ${formatDate(t.verifiedAt)}` : ''}`, 14, y);
  doc.text('Authorised signatory', 196, y + 18, { align: 'right' });
  doc.line(150, y + 13, 196, y + 13);
  footer(doc, 'This is a computer-generated receipt. Cheque payments are subject to realisation.');
  doc.save(`${t.receiptNo ?? t.code}.pdf`);
}

export function downloadCommissionStatement(s: ReturnType<typeof commissionStatement>, period: string) {
  const doc = new jsPDF({ orientation: 'landscape' });
  header(doc, 'COMMISSION STATEMENT', s.settings);
  doc.setFontSize(10);
  doc.text(`${s.broker.fullName} (${s.broker.code}) · Level ${s.broker.level} · Referral ${s.broker.referralCode}`, 14, 34);
  doc.setTextColor(100, 116, 139);
  doc.text(`Period: ${period}`, 14, 40);
  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 45,
    head: [['Commission', 'Date', 'Transaction', 'Plot', 'Customer', 'Type', 'Level', 'Rate', 'Eligible', 'Commission', 'Approval', 'Payment']],
    body: s.rows.map((r) => [
      r.code,
      formatDate(r.createdAt),
      r.txCode ?? '',
      r.plotNumber ?? '',
      r.customerName ?? '',
      humanize(r.category),
      r.beneficiaryLevel,
      `${pctUnitsToString(r.pctUnits)}%`,
      rs(r.eligibleAmountPaise),
      rs(r.amountPaise),
      humanize(r.approvalStatus),
      r.paymentStatus === 'PAID' ? `Paid ${formatDate(r.paidAt)}` : 'Unpaid',
    ]),
    headStyles: { fillColor: NAVY, fontSize: 8 },
    styles: { fontSize: 8 },
    columnStyles: { 8: { halign: 'right' }, 9: { halign: 'right', fontStyle: 'bold' } },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const y = (doc as any).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: y,
    body: [
      ['Commission generated', rs(s.summary.generated)],
      ['Reversals', rs(s.summary.reversals)],
      ['Pending approval', rs(s.summary.pending)],
      ['Approved, unpaid', rs(s.summary.approvedUnpaid)],
      ['Paid', rs(s.summary.paid)],
    ],
    theme: 'grid',
    styles: { fontSize: 9 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    tableWidth: 110,
  });
  footer(doc, 'Commission is calculated only on verified payments using the configuration version in force at calculation time.');
  doc.save(`Commission_Statement_${s.broker.code}.pdf`);
}

function cell(v: unknown, type: string) {
  if (v === undefined || v === null || v === '') return '';
  if (type === 'money') return rs(Number(v));
  if (type === 'date') return formatDate(String(v));
  if (type === 'status') return humanize(String(v));
  if (type === 'number') return Number(v).toLocaleString('en-IN');
  return String(v);
}

export function downloadReportPdf(r: ReportResult, filters: string, company: { companyName: string }) {
  const doc = new jsPDF({ orientation: r.columns.length > 7 ? 'landscape' : 'portrait' });
  header(doc, r.title.toUpperCase(), company);
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`${r.description}  ·  ${filters}  ·  Generated ${formatDate(new Date().toISOString())}`, 14, 33);
  doc.setTextColor(15, 23, 42);
  const totalsRow = r.totals && Object.keys(r.totals).length ? [r.columns.map((c, i) => (i === 0 ? 'Total' : r.totals![c.key] !== undefined ? cell(r.totals![c.key], c.type) : ''))] : [];
  autoTable(doc, {
    startY: 37,
    head: [r.columns.map((c) => c.label)],
    body: r.rows.map((row) => r.columns.map((c) => cell(row[c.key], c.type))),
    foot: totalsRow,
    headStyles: { fillColor: NAVY, fontSize: 8 },
    footStyles: { fillColor: [241, 245, 250], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8 },
    styles: { fontSize: 8 },
    columnStyles: Object.fromEntries(r.columns.map((c, i) => [i, { halign: c.type === 'money' || c.type === 'number' ? 'right' : 'left' }])),
  });
  footer(doc, `${company.companyName} · ${r.title}`);
  doc.save(`${r.title.replace(/\s+/g, '_')}.pdf`);
}
