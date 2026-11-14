import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api, REPORTS, type ReportColumn, type ReportId } from '@/api';
import { useApi } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { cn, formatDate } from '@/lib/format';
import { downloadReportPdf } from '@/lib/pdf';
import { downloadReportXlsx } from '@/lib/excel';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';

const STATUS_OPTIONS: Partial<Record<ReportId, string[]>> = {
  'plot-inventory': ['AVAILABLE', 'BOOKED', 'SOLD', 'BLOCKED'],
  'customer-registrations': ['PENDING', 'VERIFIED', 'REJECTED'],
  'monthly-transactions': ['PENDING', 'VERIFIED', 'REJECTED'],
};

function renderCell(v: unknown, c: ReportColumn) {
  if (v === undefined || v === null || v === '') return <span className="text-ink-3">—</span>;
  switch (c.type) {
    case 'money':
      return <span className={Number(v) < 0 ? 'text-red-700' : ''}>{formatINR(Number(v))}</span>;
    case 'number':
      return Number(v).toLocaleString('en-IN');
    case 'date':
      return formatDate(String(v));
    case 'status':
      return <StatusBadge status={String(v)} />;
    default:
      return String(v);
  }
}

export default function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const id = (params.get('r') as ReportId) ?? 'project-sales';
  const toast = useToast();
  const [f, setF] = useState({ from: '', to: '', projectId: '', brokerId: '', status: '' });
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null);
  const { data: projects } = useApi(() => api.projects.listProjects({ includeArchived: true }), []);
  const { data: brokers } = useApi(() => api.brokers.brokerOptions({ sponsorsOnly: true }), []);
  const { data: settings } = useApi(() => api.system.getSettings(), []);
  const query = { from: f.from || undefined, to: f.to || undefined, projectId: f.projectId || undefined, brokerId: f.brokerId || undefined, status: f.status || undefined };
  const { data, error, loading, reload } = useApi(() => api.reports.runReport(id, query), [id, f.from, f.to, f.projectId, f.brokerId, f.status]);

  const describeFilters = () =>
    [
      f.from || f.to ? `${f.from ? formatDate(f.from) : 'Start'} to ${f.to ? formatDate(f.to) : 'today'}` : 'All dates',
      f.projectId && projects?.find((p) => p.id === f.projectId)?.name,
      f.brokerId && brokers?.find((b) => b.id === f.brokerId)?.label.split(' · ')[0],
      f.status && humanize(f.status),
    ]
      .filter(Boolean)
      .join(' · ');

  const exportAs = async (kind: 'pdf' | 'xlsx') => {
    if (!data) return;
    setBusy(kind);
    try {
      if (kind === 'pdf') downloadReportPdf(data, describeFilters(), settings ?? { companyName: 'EstatePro' });
      else await downloadReportXlsx(data, describeFilters());
      toast.success(`${data.title} exported`, kind === 'pdf' ? 'PDF downloaded' : 'Excel workbook downloaded');
    } catch (e) {
      toast.error('Export failed', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const groups = [...new Set(REPORTS.map((r) => r.group))];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <>
      <PageHeader title="Reports & Analytics" subtitle="Filter, preview and export operational and financial reports." crumbs={[{ label: 'Insights' }, { label: 'Reports' }]} />
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <Card className="h-fit">
          <nav aria-label="Reports" className="p-2">
            {groups.map((g) => (
              <div key={g} className="mb-2">
                <p className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">{g}</p>
                {REPORTS.filter((r) => r.group === g).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    aria-current={id === r.id}
                    onClick={() => {
                      setParams({ r: r.id }, { replace: true });
                      setF((x) => ({ ...x, status: '' }));
                    }}
                    className={cn('block w-full rounded-lg px-3 py-2 text-left text-sm', id === r.id ? 'bg-navy-50 font-medium text-navy-800' : 'text-ink-2 hover:bg-slate-50')}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </Card>
        <Card className="min-w-0">
          <CardHeader
            title={data?.title ?? REPORTS.find((r) => r.id === id)?.name}
            subtitle={data?.description}
            actions={
              <>
                <Button size="sm" variant="secondary" icon={<FileText className="size-4" />} loading={busy === 'pdf'} disabled={!data?.rows.length} onClick={() => exportAs('pdf')}>
                  Export PDF
                </Button>
                <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="size-4" />} loading={busy === 'xlsx'} disabled={!data?.rows.length} onClick={() => exportAs('xlsx')}>
                  Export Excel
                </Button>
              </>
            }
          />
          <div className="flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
            <label className="text-xs text-ink-3">
              <span className="mb-1 block">Start date</span>
              <input type="date" className="input h-9 w-36" value={f.from} onChange={set('from')} />
            </label>
            <label className="text-xs text-ink-3">
              <span className="mb-1 block">End date</span>
              <input type="date" className="input h-9 w-36" value={f.to} onChange={set('to')} />
            </label>
            <label className="text-xs text-ink-3">
              <span className="mb-1 block">Project</span>
              <select className="input h-9 w-44" value={f.projectId} onChange={set('projectId')}>
                <option value="">All projects</option>
                {projects?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-ink-3">
              <span className="mb-1 block">Broker</span>
              <select className="input h-9 w-48" value={f.brokerId} onChange={set('brokerId')}>
                <option value="">All brokers</option>
                {brokers?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            {STATUS_OPTIONS[id] && (
              <label className="text-xs text-ink-3">
                <span className="mb-1 block">Status</span>
                <select className="input h-9 w-36" value={f.status} onChange={set('status')}>
                  <option value="">All</option>
                  {STATUS_OPTIONS[id]!.map((s) => (
                    <option key={s} value={s}>
                      {humanize(s)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(f.from || f.to || f.projectId || f.brokerId || f.status) && (
              <Button size="sm" variant="ghost" onClick={() => setF({ from: '', to: '', projectId: '', brokerId: '', status: '' })}>
                Reset
              </Button>
            )}
          </div>
          {error ? (
            <div className="p-4">
              <ErrorState error={error} onRetry={reload} />
            </div>
          ) : (
            <DataTable
              rows={data?.rows.map((r, i) => ({ ...r, __k: String(i) }))}
              loading={loading}
              rowKey={(r) => r.__k}
              empty={<EmptyState title="No data for these filters" />}
              columns={(data?.columns ?? []).map((c) => ({
                key: c.key,
                header: c.label,
                align: c.type === 'money' || c.type === 'number' ? ('right' as const) : undefined,
                cell: (r: Record<string, unknown>) => renderCell(r[c.key], c),
              }))}
              footer={
                data && data.rows.length > 0 && data.totals && Object.keys(data.totals).length > 0 ? (
                  <tfoot>
                    <tr className="bg-slate-50 font-semibold">
                      {data.columns.map((c, i) => (
                        <td key={c.key} className={cn('td', (c.type === 'money' || c.type === 'number') && 'text-right tabular-nums')}>
                          {i === 0 ? `Total (${data.rows.length})` : data.totals![c.key] !== undefined ? renderCell(data.totals![c.key], c) : ''}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                ) : undefined
              }
            />
          )}
        </Card>
      </div>
    </>
  );
}
