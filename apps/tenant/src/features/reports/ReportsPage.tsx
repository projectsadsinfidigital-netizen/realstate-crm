import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BarChart3, ClipboardList, FileSpreadsheet, Handshake, LandPlot, PiggyBank, Receipt, Scale, Wallet } from 'lucide-react';
import { humanize, type Paginated, type ProjectDto, type ReportsDto } from '@rems/shared-types';
import { DateRange, EmptyState, ErrorState, LoadingSkeleton, PageHeader } from '@rems/ui/components/common';
import { StatCard } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { cn, formatDate } from '@rems/ui/lib/utils';
import { compactINR, formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';

// ------------------------------------------------------------------ helpers

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Client-side CSV (with BOM so Excel reads ₹ and Indian names correctly). Neutralises formula injection. */
function downloadCsv(name: string, header: string[], rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    const s = v === null ? '' : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const text = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + text], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

function Section({ title, description, onExport, children }: { title: string; description?: string; onExport?: () => void; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{title}</CardTitle>
          {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
        </div>
        {onExport && (
          <Button size="sm" variant="outline" onClick={onExport}>
            <FileSpreadsheet /> Export
          </Button>
        )}
      </CardHeader>
      {children}
    </Card>
  );
}

/** Monthly bars – one series, labelled values on hover. */
function MonthBars({ data, label }: { data: { month: string; value: number; note?: string }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.some((d) => d.value > 0)) return <p className="px-5 pb-6 text-sm text-slate-500">No {label.toLowerCase()} in this period.</p>;
  return (
    <CardContent>
      <div className="flex h-44 items-end gap-1.5 border-b border-slate-200" role="img" aria-label={`${label} by month`}>
        {data.map((d) => (
          <div key={d.month} className="group relative flex h-full flex-1 flex-col justify-end">
            {d.value > 0 && (
              <div className="min-h-[3px] rounded-t-[4px] bg-blue-600 transition group-hover:bg-blue-700" style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }} />
            )}
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow group-hover:block">
              {monthLabel(d.month)} · {formatINR(String(d.value), { decimals: false })}
              {d.note ? ` · ${d.note}` : ''}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5 text-[0.68rem] text-slate-500">
        {data.map((d, i) => (
          <div key={d.month} className="flex-1 text-center">
            {data.length <= 13 || i % Math.ceil(data.length / 12) === 0 ? monthLabel(d.month) : ''}
          </div>
        ))}
      </div>
    </CardContent>
  );
}

const money = (v: string) => formatINR(v, { decimals: false });
const R = ({ children, className }: { children: ReactNode; className?: string }) => <Td className={cn('text-right tabular whitespace-nowrap', className)}>{children}</Td>;
const RH = ({ children }: { children: ReactNode }) => <Th className="text-right">{children}</Th>;

// ------------------------------------------------------------------ page

type Tab = 'overview' | 'sales' | 'collections' | 'dues' | 'inventory' | 'brokers' | 'expenses' | 'cash';

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [projectId, setProjectId] = useState(params.get('projectId') ?? '');
  const tab = (params.get('tab') as Tab) || 'overview';
  const projects = useQuery({ queryKey: ['projects', 'all'], queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100') });
  const q = useQuery({
    queryKey: ['reports', from, to, projectId],
    queryFn: () => api.get<ReportsDto>(`/reports/summary${qs({ from, to, projectId })}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  const stamp = r ? `${r.range.from}_to_${r.range.to}` : '';
  const projectLabel = projects.data?.data.find((p) => p.id === projectId)?.projectName ?? 'All projects';

  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'overview', label: 'Overview', show: true },
    { key: 'sales', label: 'Sales', show: !!r?.sales },
    { key: 'collections', label: 'Collections', show: !!r?.collections },
    { key: 'dues', label: 'Dues', show: !!r?.dues },
    { key: 'inventory', label: 'Inventory', show: !!r?.inventory },
    { key: 'brokers', label: 'Brokers', show: !!r?.brokers },
    { key: 'expenses', label: 'Expenses', show: !!r?.expenses },
    { key: 'cash', label: 'Project cash', show: !!r?.projectCash },
  ];
  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    if (t === 'overview') next.delete('tab');
    else next.set('tab', t);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Reports"
        description={r ? `${formatDate(r.range.from)} – ${formatDate(r.range.to)} · ${projectLabel}. Only verified payments count; voided expenses are left out.` : 'Sales, collections, dues, inventory, brokers and expenses.'}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <Select className="w-56" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
          <option value="">All projects</option>
          {projects.data?.data.map((p) => (
            <option key={p.id} value={p.id}>
              {p.projectName}
            </option>
          ))}
        </Select>
        {!from && !to && <span className="text-sm text-slate-600">Showing the last 12 months</span>}
      </div>
      <div className="mb-5 flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1 sm:inline-flex" role="tablist">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                'rounded-md px-3.5 py-1.5 text-sm font-medium transition',
                tab === t.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
              )}
            >
              {t.label}
            </button>
          ))}
      </div>

      {q.isLoading ? (
        <LoadingSkeleton rows={8} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className={cn('space-y-6 transition-opacity', q.isFetching && 'opacity-60')}>
          {tab === 'overview' && <Overview r={r!} />}
          {tab === 'sales' && r!.sales && (
            <>
              <Section title="Bookings by month" description="Value of bookings made (agreed price), cancelled bookings excluded.">
                <MonthBars label="Bookings" data={r!.sales.byMonth.map((m) => ({ month: m.month, value: Number(m.value), note: `${m.bookings} booking${m.bookings === 1 ? '' : 's'}` }))} />
              </Section>
              <Section
                title="Sales by project"
                onExport={() => downloadCsv(`Sales_by_project_${stamp}.csv`, ['Project', 'Bookings', 'Value'], r!.sales!.byProject.map((p) => [p.projectName, p.bookings, p.value]))}
              >
                <SimpleTable
                  empty="No bookings in this period."
                  head={['Project', 'Bookings', 'Value']}
                  rows={r!.sales.byProject.map((p) => [p.projectName, p.bookings, money(p.value)])}
                />
              </Section>
            </>
          )}
          {tab === 'collections' && r!.collections && (
            <>
              <Section title="Collections by month" description="Verified payments received. Refunds are shown on hover and subtracted in the totals.">
                <MonthBars
                  label="Collections"
                  data={r!.collections.byMonth.map((m) => ({ month: m.month, value: Number(m.collected), note: Number(m.refunded) ? `refunded ${money(m.refunded)}` : undefined }))}
                />
              </Section>
              <div className="grid gap-6 lg:grid-cols-2">
                <Section
                  title="By payment method"
                  onExport={() => downloadCsv(`Collections_by_method_${stamp}.csv`, ['Method', 'Amount'], r!.collections!.byMethod.map((m) => [humanize(m.method), m.amount]))}
                >
                  <SimpleTable empty="No payments." head={['Method', 'Amount']} rows={r!.collections.byMethod.map((m) => [humanize(m.method), money(m.amount)])} />
                </Section>
                <Section
                  title="By project (net of refunds)"
                  onExport={() => downloadCsv(`Collections_by_project_${stamp}.csv`, ['Project', 'Net collected'], r!.collections!.byProject.map((p) => [p.projectName, p.collected]))}
                >
                  <SimpleTable empty="No payments." head={['Project', 'Net collected']} rows={r!.collections.byProject.map((p) => [p.projectName, money(p.collected)])} />
                </Section>
              </div>
            </>
          )}
          {tab === 'dues' && r!.dues && (
            <Section
              title="Outstanding EMIs by age"
              description="As of today (not limited by the date range). Paid money is applied to the oldest EMI first."
              onExport={() => downloadCsv(`Dues_ageing_${new Date().toISOString().slice(0, 10)}.csv`, ['Age', 'EMIs', 'Amount'], r!.dues!.aging.map((a) => [a.bucket, a.count, a.amount]))}
            >
              <SimpleTable
                head={['Age', 'EMIs', 'Amount']}
                rows={[...r!.dues.aging.map((a) => [a.bucket, a.count, money(a.amount)]), [<b key="t">Total outstanding</b>, '', <b key="v">{money(r!.dues.outstanding)}</b>]]}
              />
            </Section>
          )}
          {tab === 'inventory' && r!.inventory && (
            <Section
              title="Inventory by project"
              description="Current status of every plot and unit (not limited by the date range)."
              onExport={() =>
                downloadCsv(
                  `Inventory_${new Date().toISOString().slice(0, 10)}.csv`,
                  ['Project', 'Total', 'Available', 'Reserved', 'Booked', 'Sold', 'Blocked', 'Available value'],
                  r!.inventory!.map((p) => [p.projectName, p.total, p.available, p.reserved, p.booked, p.sold, p.blocked, p.availableValue]),
                )
              }
            >
              <SimpleTable
                empty="No properties yet."
                head={['Project', 'Total', 'Available', 'Reserved', 'Booked', 'Sold', 'Blocked', 'Available value']}
                rows={r!.inventory.map((p) => [p.projectName, p.total, p.available, p.reserved, p.booked, p.sold, p.blocked, money(p.availableValue)])}
              />
            </Section>
          )}
          {tab === 'brokers' && r!.brokers && (
            <Section
              title="Broker performance"
              description="Bookings made through each broker in the period, and commission created in the period (approved or later; reversals subtracted)."
              onExport={() =>
                downloadCsv(
                  `Brokers_${stamp}.csv`,
                  ['Broker', 'Bookings', 'Sales value', 'Commission approved', 'Commission paid'],
                  r!.brokers!.map((b) => [b.name, b.bookings, b.salesValue, b.commissionEarned, b.commissionPaid]),
                )
              }
            >
              <SimpleTable
                empty="No broker activity in this period."
                head={['Broker', 'Bookings', 'Sales value', 'Commission approved', 'Commission paid']}
                rows={r!.brokers.map((b) => [b.name, b.bookings, money(b.salesValue), money(b.commissionEarned), money(b.commissionPaid)])}
              />
            </Section>
          )}
          {tab === 'expenses' && r!.expenses && (
            <>
              <Section title="Expenses by month">
                <MonthBars label="Expenses" data={r!.expenses.byMonth.map((m) => ({ month: m.month, value: Number(m.amount) }))} />
              </Section>
              <div className="grid gap-6 lg:grid-cols-2">
                <Section
                  title="By category"
                  onExport={() => downloadCsv(`Expenses_by_category_${stamp}.csv`, ['Category', 'Amount'], r!.expenses!.byCategory.map((c) => [humanize(c.category), c.amount]))}
                >
                  <SimpleTable empty="No expenses." head={['Category', 'Amount']} rows={r!.expenses.byCategory.map((c) => [humanize(c.category), money(c.amount)])} />
                </Section>
                <Section
                  title="By project"
                  onExport={() => downloadCsv(`Expenses_by_project_${stamp}.csv`, ['Project', 'Amount'], r!.expenses!.byProject.map((p) => [p.projectName, p.amount]))}
                >
                  <SimpleTable empty="No expenses." head={['Project', 'Amount']} rows={r!.expenses.byProject.map((p) => [p.projectName, money(p.amount)])} />
                </Section>
              </div>
            </>
          )}
          {tab === 'cash' && r!.projectCash && (
            <Section
              title="Project cash: money in vs money out"
              description="Net collections (payments − refunds) against recorded expenses in the period. This is cash movement, not profit."
              onExport={() =>
                downloadCsv(`Project_cash_${stamp}.csv`, ['Project', 'Collected (net)', 'Expenses', 'Net'], r!.projectCash!.map((p) => [p.projectName, p.collected, p.expenses, p.net]))
              }
            >
              <SimpleTable
                empty="No money movement in this period."
                head={['Project', 'Collected (net)', 'Expenses', 'Net']}
                rows={r!.projectCash.map((p) => [
                  p.projectName,
                  money(p.collected),
                  money(p.expenses),
                  <span key="n" className={Number(p.net) < 0 ? 'text-red-700' : 'text-emerald-700'}>
                    {money(p.net)}
                  </span>,
                ])}
              />
            </Section>
          )}
        </div>
      )}
    </>
  );
}

function Overview({ r }: { r: ReportsDto }) {
  if (!r.sales && !r.collections) return <EmptyState icon={BarChart3} title="Nothing to show" />;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {r.sales && <StatCard label="Bookings" value={r.sales.bookings} sub={`${compactINR(r.sales.value)} · ${r.sales.cancelled} cancelled`} icon={ClipboardList} tone="blue" />}
        {r.collections && <StatCard label="Collected (net)" value={compactINR(r.collections.net)} sub={`${compactINR(r.collections.refunded)} refunded`} icon={Wallet} tone="green" />}
        {r.dues && <StatCard label="Outstanding EMIs" value={compactINR(r.dues.outstanding)} sub={`${compactINR(r.dues.overdue)} overdue`} icon={Scale} tone="amber" />}
        {r.expenses && <StatCard label="Expenses" value={compactINR(r.expenses.total)} sub={`${r.expenses.byCategory.length} categories`} icon={Receipt} tone="rose" />}
        {!r.expenses && r.inventory && (
          <StatCard label="Available units" value={r.inventory.reduce((n, p) => n + p.available, 0)} sub={compactINR(r.inventory.reduce((n, p) => n + Number(p.availableValue), 0))} icon={LandPlot} tone="slate" />
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {r.sales && (
          <Section title="Bookings value by month">
            <MonthBars label="Bookings" data={r.sales.byMonth.map((m) => ({ month: m.month, value: Number(m.value), note: `${m.bookings} booking${m.bookings === 1 ? '' : 's'}` }))} />
          </Section>
        )}
        {r.collections && (
          <Section title="Collections by month">
            <MonthBars label="Collections" data={r.collections.byMonth.map((m) => ({ month: m.month, value: Number(m.collected) }))} />
          </Section>
        )}
      </div>
      {r.brokers && r.brokers.length > 0 && (
        <Section title="Top brokers">
          <SimpleTable head={['Broker', 'Bookings', 'Sales value']} rows={r.brokers.slice(0, 5).map((b) => [b.name, b.bookings, money(b.salesValue)])} />
        </Section>
      )}
      {r.projectCash && r.projectCash.length > 0 && (
        <Section title="Project cash" description="Net collections vs expenses in the period.">
          <SimpleTable
            head={['Project', 'In', 'Out', 'Net']}
            rows={r.projectCash.map((p) => [p.projectName, money(p.collected), money(p.expenses), money(p.net)])}
          />
        </Section>
      )}
      {!r.collections && (
        <p className="flex items-center gap-2 text-sm text-slate-600">
          <PiggyBank className="size-4" /> Money reports (collections, dues, expenses) need the “View financial reports” permission.
        </p>
      )}
      {r.brokers && r.brokers.length === 0 && r.sales?.bookings === 0 && (
        <p className="flex items-center gap-2 text-sm text-slate-600">
          <Handshake className="size-4" /> No bookings in this period yet.
        </p>
      )}
    </>
  );
}

/** First column left-aligned, the rest right-aligned numbers. */
function SimpleTable({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <p className="px-5 pb-6 text-sm text-slate-500">{empty ?? 'No data.'}</p>;
  return (
    <Table>
      <thead>
        <tr>
          {head.map((h, i) => (i === 0 ? <Th key={h}>{h}</Th> : <RH key={h}>{h}</RH>))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="hover:bg-muted/40">
            {row.map((c, j) => (j === 0 ? <Td key={j}>{c}</Td> : <R key={j}>{c}</R>))}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
