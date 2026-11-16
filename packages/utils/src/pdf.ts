/**
 * Client-side PDFs (payment receipt, allotment letter, commission statement).
 * All figures come from the server; this file only lays them out.
 */
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { humanize, type BookingDetailDto, type BrokerDto, type CommissionDto, type CommissionSummary, type CustomerStatementDto, type ReceiptDto } from '@rems/shared-types';
import { formatDate } from './dates';

// Built-in PDF fonts have no ₹ glyph, so PDFs use "Rs." with Indian digit grouping.
const num = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (amount: string | number) => {
  const n = Number(amount);
  return `${n < 0 ? '-' : ''}Rs. ${num.format(Math.abs(n))}`;
};
const NAVY: [number, number, number] = [18, 48, 90];
type Company = ReceiptDto['company'];

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const twoDigits = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const threeDigits = (n: number) => {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' ');
};

/** Indian numbering system: crore, lakh, thousand. Input is a decimal rupee string. */
export function rupeesInWords(amount: string) {
  const [whole = '0', frac = '0'] = amount.replace('-', '').split('.');
  let n = Number(whole);
  const p = Number(frac.padEnd(2, '0').slice(0, 2));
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
  return `Rupees ${parts.join(' ') || 'Zero'}${p ? ` and ${twoDigits(p)} Paise` : ''} Only`;
}

function header(doc: jsPDF, title: string, c: Company) {
  const w = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, w, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(c.legalName || c.name, 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const lines = [c.address, [c.phone, c.gstin && `GSTIN ${c.gstin}`].filter(Boolean).join('  |  ')].filter(Boolean) as string[];
  if (lines.length) doc.text(lines, 14, 17.5);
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lastY = (doc: jsPDF) => (doc as any).lastAutoTable.finalY as number;

export function downloadReceipt(r: ReceiptDto) {
  const t = r.transaction;
  const refund = t.type === 'REFUND';
  const doc = new jsPDF();
  header(doc, refund ? 'REFUND VOUCHER' : 'PAYMENT RECEIPT', r.company);
  const left = [
    ['Receipt No.', r.receiptNumber],
    ['Receipt Date', formatDate(r.issuedAt)],
    ['Transaction', t.transactionNumber],
    ['Booking', r.booking.bookingNumber],
  ];
  const right = [
    [refund ? 'Paid to' : 'Received from', r.customer.fullName],
    ['Customer ID', r.customer.customerCode],
    ['Mobile', r.customer.mobile],
    ['Project / Property', `${r.property.projectName} / ${r.property.propertyCode}`],
  ];
  autoTable(doc, {
    startY: 34,
    body: left.map((l, i) => [l[0]!, l[1]!, right[i]![0]!, right[i]![1]!]),
    theme: 'plain',
    styles: { fontSize: 9.5, cellPadding: 1.4 },
    columnStyles: { 0: { textColor: [100, 116, 139], cellWidth: 30 }, 1: { fontStyle: 'bold', cellWidth: 60 }, 2: { textColor: [100, 116, 139], cellWidth: 34 }, 3: { fontStyle: 'bold' } },
  });
  autoTable(doc, {
    head: [['Description', 'Method', 'Reference', 'Payment date', 'Amount']],
    body: [[`${humanize(t.category)} – ${r.property.propertyCode}`, (t.paymentMethod === 'UPI' ? 'UPI' : humanize(t.paymentMethod)), t.transactionReference ?? '—', formatDate(t.paymentDate), rs(t.amount)]],
    headStyles: { fillColor: NAVY },
    styles: { fontSize: 9.5 },
    columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } },
  });
  let y = lastY(doc) + 6;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'italic');
  doc.text(`Amount in words: ${rupeesInWords(t.amount)}`, 14, y);
  y += 8;
  autoTable(doc, {
    startY: y,
    head: [['Account summary for this booking', '']],
    body: [
      ['Agreed price', rs(r.booking.agreedPrice)],
      ['Outstanding after this receipt', rs(r.booking.outstandingAfter)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 250], textColor: [15, 23, 42] },
    styles: { fontSize: 9.5 },
    columnStyles: { 1: { halign: 'right' } },
    tableWidth: 110,
  });
  y = lastY(doc) + 10;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Status: ${humanize(t.status)}${t.verifiedAt ? ` (verified ${formatDate(t.verifiedAt)})` : ''}`, 14, y);
  doc.line(150, y + 13, 196, y + 13);
  doc.text('Authorised signatory', 196, y + 18, { align: 'right' });
  footer(doc, 'This is a computer-generated receipt. Cheque payments are subject to realisation.');
  doc.save(`${r.receiptNumber}.pdf`);
}

export function downloadAllotmentLetter(b: BookingDetailDto) {
  if (!b.allotment) return;
  const doc = new jsPDF();
  header(doc, 'ALLOTMENT LETTER', b.company);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`Allotment No. ${b.allotment.allotmentNumber}`, 14, 36);
  doc.text(`Date: ${formatDate(b.allotment.issuedAt)}`, 196, 36, { align: 'right' });
  doc.text(['To,', b.customer.fullName, b.customer.address ?? '', `Customer ID: ${b.customer.customerCode}`].filter(Boolean), 14, 46);
  doc.setFont('helvetica', 'bold');
  doc.text(`Subject: Allotment of ${humanize(b.property.propertyType).toLowerCase()} ${b.property.propertyCode} in ${b.project.projectName}`, 14, 72);
  doc.setFont('helvetica', 'normal');
  const body = doc.splitTextToSize(
    `Dear ${b.customer.fullName}, we are pleased to confirm the allotment of the property described below against booking ${b.bookingNumber} dated ${formatDate(b.bookingDate)}. This allotment is subject to payment of the balance consideration as per the agreed schedule and the terms of the agreement.`,
    182,
  );
  doc.text(body, 14, 80);
  autoTable(doc, {
    startY: 80 + body.length * 5 + 4,
    body: [
      ['Project', b.project.projectName],
      ['Layout', b.property.layoutName ?? '—'],
      ['Property', `${b.property.propertyCode}${b.property.plotNumber ? ` (Plot ${b.property.plotNumber})` : ''}${b.property.unitNumber ? ` (Unit ${b.property.unitNumber})` : ''}`],
      ['Area', `${Number(b.property.area).toLocaleString('en-IN')} ${b.property.areaUnit.toLowerCase()}`],
      ['Agreed price', rs(b.summary.payable)],
      ['Received to date', rs(b.summary.netCollected)],
      ['Balance', rs(b.summary.outstanding)],
    ],
    theme: 'grid',
    styles: { fontSize: 10 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 50 }, 1: {} },
  });
  if (b.installments.length) {
    autoTable(doc, {
      head: [['#', 'Due date', 'Description', 'Amount']],
      body: b.installments.map((i) => [String(i.installmentNumber), formatDate(i.dueDate), i.description ?? '', rs(i.dueAmount)]),
      headStyles: { fillColor: NAVY },
      styles: { fontSize: 9 },
      columnStyles: { 3: { halign: 'right' } },
    });
  }
  const y = lastY(doc) + 20;
  doc.line(140, y, 196, y);
  doc.text(`For ${b.company.legalName || b.company.name}`, 196, y + 5, { align: 'right' });
  doc.text('Authorised signatory', 196, y + 10, { align: 'right' });
  footer(doc, 'This letter is computer-generated. The sale is completed only on registration of the sale deed.');
  doc.save(`${b.allotment.allotmentNumber}.pdf`);
}

export function downloadCommissionStatement(broker: BrokerDto, rows: CommissionDto[], summary: CommissionSummary, companyName: string) {
  const doc = new jsPDF({ orientation: 'landscape' });
  header(doc, 'COMMISSION STATEMENT', { name: companyName, legalName: null, address: null, gstin: null, phone: null });
  doc.setFontSize(10);
  doc.text(`${broker.fullName} (${broker.brokerCode}) · Level ${broker.level.code} · Referral code ${broker.referralCode}`, 14, 34);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated ${formatDate(new Date().toISOString())}`, 14, 40);
  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 45,
    head: [['Commission', 'Date', 'Booking', 'Payment', 'Type', 'Level', 'Rate', 'Eligible', 'Amount', 'Status', 'Payout']],
    body: rows.map((r) => [
      r.commissionNumber,
      formatDate(r.createdAt),
      r.bookingNumber ?? '',
      r.transactionNumber ?? '',
      humanize(r.kind),
      r.levelSnapshot,
      `${Number(r.rateSnapshot)}%`,
      rs(r.eligibleAmount),
      rs(r.amount),
      humanize(r.status),
      r.payoutNumber ?? '',
    ]),
    headStyles: { fillColor: NAVY, fontSize: 8 },
    styles: { fontSize: 8 },
    columnStyles: { 7: { halign: 'right' }, 8: { halign: 'right', fontStyle: 'bold' } },
  });
  autoTable(doc, {
    startY: lastY(doc) + 6,
    body: [
      ['Pending approval', rs(summary.pending)],
      ['Approved, not in a payout', rs(summary.approved)],
      ['In a payout (payable)', rs(summary.payable)],
      ['Paid', rs(summary.paid)],
      ['Voided', rs(summary.reversed)],
    ],
    theme: 'grid',
    styles: { fontSize: 9 },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    tableWidth: 110,
  });
  footer(doc, 'Commission is calculated only on verified payments, using the rule version in force on the payment date.');
  doc.save(`Commission_Statement_${broker.brokerCode}.pdf`);
}

/** Customer account statement: summary, each booking's installment schedule, then all payments and refunds. */
export function downloadCustomerStatement(s: CustomerStatementDto) {
  const doc = new jsPDF();
  header(doc, 'ACCOUNT STATEMENT', s.company);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(s.customer.fullName, 14, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    [`Customer ID ${s.customer.customerCode}  |  Mobile ${s.customer.mobile}${s.customer.email ? `  |  ${s.customer.email}` : ''}`, s.customer.address ?? ''].filter(Boolean),
    14,
    41,
  );
  doc.text(`Statement date: ${formatDate(s.generatedAt)}`, 196, 36, { align: 'right' });
  doc.setTextColor(15, 23, 42);

  autoTable(doc, {
    startY: 52,
    head: [['Total payable', 'Received (verified)', 'Refunded', 'Outstanding', 'Overdue']],
    body: [[rs(s.totals.payable), rs(s.totals.netCollected), rs(s.totals.refunded), rs(s.totals.outstanding), rs(s.totals.overdue)]],
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 250], textColor: [71, 85, 105], fontSize: 8 },
    styles: { fontSize: 10, fontStyle: 'bold', halign: 'center' },
  });
  if (Number(s.totals.pendingVerification) > 0) {
    doc.setFontSize(8.5);
    doc.setTextColor(180, 83, 9);
    doc.text(`${rs(s.totals.pendingVerification)} received but still being verified – not yet counted above.`, 14, lastY(doc) + 5);
    doc.setTextColor(15, 23, 42);
  }

  for (const b of s.bookings) {
    autoTable(doc, {
      startY: lastY(doc) + 10,
      head: [[`${b.bookingNumber}  ·  ${b.projectName} / ${b.propertyCode}  ·  booked ${formatDate(b.bookingDate)}  ·  ${humanize(b.status)}`]],
      body: [[`Payable ${rs(b.summary.payable)}     Received ${rs(b.summary.netCollected)}     Outstanding ${rs(b.summary.outstanding)}`]],
      headStyles: { fillColor: NAVY, fontSize: 9 },
      styles: { fontSize: 9 },
    });
    if (b.installments.length) {
      autoTable(doc, {
        head: [['#', 'Due date', 'Description', 'Due', 'Paid', 'Balance', 'Status']],
        body: b.installments.map((i) => [
          String(i.installmentNumber),
          formatDate(i.dueDate),
          i.description ?? '',
          rs(i.dueAmount),
          rs(i.amountPaid),
          rs(i.outstanding),
          humanize(i.status),
        ]),
        theme: 'striped',
        headStyles: { fillColor: [241, 245, 250], textColor: [71, 85, 105], fontSize: 8 },
        styles: { fontSize: 8.5 },
        columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
      });
    }
  }

  autoTable(doc, {
    startY: lastY(doc) + 10,
    head: [['Date', 'Transaction', 'Booking', 'Type', 'Method', 'Receipt', 'Status', 'Amount']],
    body: s.transactions.length
      ? s.transactions.map((t) => [
          formatDate(t.paymentDate),
          t.transactionNumber,
          t.bookingNumber,
          `${humanize(t.type)} · ${humanize(t.category)}`,
          (t.paymentMethod === 'UPI' ? 'UPI' : humanize(t.paymentMethod)),
          t.receiptNumber ?? '',
          humanize(t.status),
          `${t.type === 'REFUND' ? '- ' : ''}${rs(t.amount)}`,
        ])
      : [['No payments yet', '', '', '', '', '', '', '']],
    headStyles: { fillColor: NAVY, fontSize: 8 },
    styles: { fontSize: 8.5 },
    columnStyles: { 7: { halign: 'right', fontStyle: 'bold' } },
  });
  footer(doc, 'Only verified payments are counted. Cheque payments are subject to realisation. Computer-generated statement.');
  doc.save(`Statement_${s.customer.customerCode}_${s.generatedAt.slice(0, 10)}.pdf`);
}
