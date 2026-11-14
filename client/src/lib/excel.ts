import writeXlsxFile from 'write-excel-file/browser';
import { humanize } from '@estatepro/shared';
import type { ReportResult } from '@/api';

/** Exports a report to .xlsx with real numeric cells (₹ values in rupees, 2 dp). */
export async function downloadReportXlsx(r: ReportResult, filters: string) {
  const header = r.columns.map((c) => ({ value: c.label, fontWeight: 'bold' as const, backgroundColor: '#E3EAF4' }));
  const rows = r.rows.map((row) =>
    r.columns.map((c) => {
      const v = row[c.key];
      if (v === undefined || v === null || v === '') return null;
      if (c.type === 'money') return { value: Number(v) / 100, format: '#,##0.00', type: Number };
      if (c.type === 'number') return { value: Number(v), type: Number };
      if (c.type === 'date') return { value: new Date(String(v)), format: 'dd-mmm-yyyy', type: Date };
      if (c.type === 'status') return { value: humanize(String(v)), type: String };
      return { value: String(v), type: String };
    }),
  );
  const totals = r.totals
    ? [
        r.columns.map((c, i) =>
          i === 0
            ? { value: 'Total', fontWeight: 'bold' as const }
            : r.totals![c.key] !== undefined
              ? { value: c.type === 'money' ? r.totals![c.key]! / 100 : r.totals![c.key]!, format: c.type === 'money' ? '#,##0.00' : undefined, fontWeight: 'bold' as const, type: Number }
              : null,
        ),
      ]
    : [];
  const title = [[{ value: `${r.title} – ${filters}`, fontWeight: 'bold' as const }], [null]];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = [...title, header, ...rows, ...totals];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (writeXlsxFile as any)(data, { columns: r.columns.map((c) => ({ width: c.type === 'text' ? 24 : 16 })) }).toFile(`${r.title.replace(/\s+/g, '_')}.xlsx`);
}
