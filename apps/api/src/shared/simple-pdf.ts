/**
 * Minimal single-page A4 PDF writer (text, lines, filled boxes) using the built-in Helvetica
 * fonts – enough for a clean tax invoice without a PDF dependency. Text is Latin-1 only, so
 * "₹" is written as "Rs." and other characters outside Latin-1 become "?".
 */
export interface PdfText {
  x: number;
  y: number; // from the TOP of the page (converted below)
  text: string;
  size?: number;
  bold?: boolean;
  align?: 'left' | 'right';
  color?: [number, number, number];
}
export interface PdfLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width?: number;
  color?: [number, number, number];
}
export interface PdfRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: [number, number, number];
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;

/** Approximate Helvetica width (good enough for right-aligning numbers). */
function textWidth(s: string, size: number, bold: boolean) {
  let w = 0;
  for (const ch of s) {
    if ('il.,:;|!\'`'.includes(ch)) w += 0.28;
    else if ('ftrjI() -/'.includes(ch)) w += 0.33;
    else if ('mwMW'.includes(ch)) w += 0.83;
    else if (ch >= '0' && ch <= '9') w += 0.556;
    else if (ch >= 'A' && ch <= 'Z') w += 0.67;
    else w += 0.52;
  }
  return w * size * (bold ? 1.05 : 1);
}

function latin1(s: string) {
  return s
    .replace(/₹\s?/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
}
const esc = (s: string) => latin1(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const rgb = (c: [number, number, number]) => c.map((v) => (v / 255).toFixed(3)).join(' ');

export function buildPdf(content: { texts: PdfText[]; lines?: PdfLine[]; rects?: PdfRect[]; title?: string }): Buffer {
  const ops: string[] = [];
  for (const r of content.rects ?? []) {
    ops.push(`${rgb(r.fill)} rg ${r.x.toFixed(2)} ${(PAGE_H - r.y - r.h).toFixed(2)} ${r.w.toFixed(2)} ${r.h.toFixed(2)} re f`);
  }
  for (const l of content.lines ?? []) {
    ops.push(`${rgb(l.color ?? [180, 180, 180])} RG ${(l.width ?? 0.6).toFixed(2)} w ${l.x1.toFixed(2)} ${(PAGE_H - l.y1).toFixed(2)} m ${l.x2.toFixed(2)} ${(PAGE_H - l.y2).toFixed(2)} l S`);
  }
  for (const t of content.texts) {
    const size = t.size ?? 10;
    const x = t.align === 'right' ? t.x - textWidth(latin1(t.text), size, !!t.bold) : t.x;
    ops.push(`BT ${rgb(t.color ?? [20, 24, 33])} rg /${t.bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${(PAGE_H - t.y).toFixed(2)} Td (${esc(t.text)}) Tj ET`);
  }
  const stream = ops.join('\n');

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    `<< /Title (${esc(content.title ?? 'Document')}) /Producer (REMS) >>`,
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
