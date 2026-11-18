import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BarChart3, Building2, FileSpreadsheet, Globe, IndianRupee, Loader2, Lock, TrendingUp, Unlock, Users } from 'lucide-react';
import { reserveSubdomainSchema, type PlatformReportsDto, type ReservedSubdomainDto, type SubdomainRowDto } from '@rems/shared-types';
import { DateRange, EmptyState, ErrorState, LoadingSkeleton, PageHeader, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, StatCard } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { cn, formatDate } from '@rems/ui/lib/utils';
import { compactINR, formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';

const root = (import.meta.env.VITE_PLATFORM_ROOT_DOMAIN || 'localhost').toLowerCase();

// ------------------------------------------------------------------ subdomains

export function SubdomainsPage() {
  const [search, setSearch] = useState('');
  const [reserving, setReserving] = useState(false);
  const [releasing, setReleasing] = useState<ReservedSubdomainDto | null>(null);
  const q = useQuery({ queryKey: ['subdomains'], queryFn: () => api.get<{ companies: SubdomainRowDto[]; reserved: ReservedSubdomainDto[] }>('/platform/subdomains') });
  const release = useCrudMutation((v: { label: string; reason: string }) => api.post(`/platform/subdomains/reserved/${v.label}/release`, { reason: v.reason }), {
    success: 'Address released – it can be used again.',
    invalidate: [['subdomains']],
    onSuccess: () => setReleasing(null),
  });
  const term = search.trim().toLowerCase();
  const companies = (q.data?.companies ?? []).filter((c) => !term || c.slug.includes(term) || c.companyName.toLowerCase().includes(term) || c.previous.some((p) => p.includes(term)));
  const custom = (q.data?.reserved ?? []).filter((r) => !r.builtIn);
  const builtIn = (q.data?.reserved ?? []).filter((r) => r.builtIn);

  return (
    <>
      <PageHeader
        title="Subdomains"
        description={`Every company works at <address>.${root}. Change a company's address from its page; reserve names no company may take here.`}
        actions={
          <Button onClick={() => setReserving(true)}>
            <Lock /> Reserve an address
          </Button>
        }
      />
      {q.isLoading ? (
        <LoadingSkeleton rows={6} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <Card className="min-w-0">
            <div className="border-b border-border p-4">
              <SearchBar value={search} onChange={setSearch} placeholder="Search company or address" />
            </div>
            {companies.length === 0 ? (
              <EmptyState icon={Globe} title="No companies found" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Company</Th>
                    <Th>Address</Th>
                    <Th>Status</Th>
                    <Th>Previous addresses</Th>
                  </tr>
                </thead>
                <tbody>
                  {companies.map((c) => (
                    <tr key={c.companyId} className="hover:bg-muted/40">
                      <Td>
                        <Link to={`/companies/${c.companyId}`} className="font-medium text-primary hover:underline">
                          {c.companyName}
                        </Link>
                      </Td>
                      <Td className="font-mono text-xs">
                        {c.slug}
                        <span className="text-slate-400">.{root}</span>
                        {c.customDomains.map((d) => (
                          <div key={d.hostname} className="mt-0.5 text-slate-600">
                            {d.hostname} {d.verified ? '' : '(not verified)'}
                          </div>
                        ))}
                      </Td>
                      <Td>
                        <StatusBadge status={c.status} />
                      </Td>
                      <Td className="font-mono text-xs text-slate-600">{c.previous.join(', ') || '—'}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Reserved addresses</CardTitle>
                <p className="mt-1 text-sm text-slate-600">Nobody can register these. Previous addresses of companies are added automatically.</p>
              </CardHeader>
              {custom.length === 0 ? (
                <p className="px-5 pb-5 text-sm text-slate-500">Nothing reserved yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {custom.map((r) => (
                    <li key={r.label} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-mono font-medium text-slate-900">{r.label}</p>
                        <p className="text-xs text-slate-600">
                          {r.reason}
                          {r.createdAt ? ` · ${formatDate(r.createdAt)}` : ''}
                          {r.reservedBy ? ` · ${r.reservedBy}` : ''}
                        </p>
                      </div>
                      <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setReleasing(r)}>
                        <Unlock /> Release
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Platform names</CardTitle>
                <p className="mt-1 text-sm text-slate-600">Always reserved; built into the platform.</p>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">
                {builtIn.map((r) => (
                  <span key={r.label} className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                    {r.label}
                  </span>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
      {reserving && <ReserveDialog onClose={() => setReserving(false)} />}
      <ConfirmDialog
        open={!!releasing}
        title={`Release ${releasing?.label}?`}
        message="Any new company will be able to register this address."
        confirmLabel="Release"
        requireReason
        pending={release.isPending}
        onConfirm={(reason) => releasing && release.mutate({ label: releasing.label, reason })}
        onClose={() => setReleasing(null)}
      />
    </>
  );
}

function ReserveDialog({ onClose }: { onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [reason, setReason] = useState('');
  const parsed = reserveSubdomainSchema.safeParse({ label, reason });
  const m = useCrudMutation(() => api.post('/platform/subdomains/reserved', { label, reason }), {
    success: 'Address reserved.',
    invalidate: [['subdomains']],
    onSuccess: onClose,
  });
  const labelError = label && !parsed.success ? parsed.error.issues.find((i) => i.path[0] === 'label')?.message : undefined;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Reserve an address"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={!parsed.success || m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Reserve
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <FormField label="Address" required error={labelError} hint={label ? `${label.trim().toLowerCase()}.${root}` : undefined}>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} className="font-mono" placeholder="e.g. partners" autoFocus />
        </FormField>
        <FormField label="Reason" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Kept for our partner portal" />
        </FormField>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ reports

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const text = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + text], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

function Bars({ data, format }: { data: { month: string; value: number; note?: string }[]; format: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.some((d) => d.value > 0)) return <p className="px-5 pb-6 text-sm text-slate-500">Nothing in this period.</p>;
  return (
    <CardContent>
      <div className="flex h-40 items-end gap-1.5 border-b border-slate-200">
        {data.map((d) => (
          <div key={d.month} className="group relative flex h-full flex-1 flex-col justify-end">
            {d.value > 0 && <div className="min-h-[3px] rounded-t-[4px] bg-blue-600 group-hover:bg-blue-700" style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }} />}
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow group-hover:block">
              {monthLabel(d.month)} · {format(d.value)}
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

export function PlatformReportsPage() {
  const { can } = useAuth();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useQuery({
    queryKey: ['platform-reports', from, to],
    queryFn: () => api.get<PlatformReportsDto>(`/platform/reports${qs({ from, to })}`),
    placeholderData: keepPreviousData,
  });
  const r = q.data;
  const stamp = r ? `${r.range.from}_to_${r.range.to}` : '';
  const rupees = (n: number) => formatINR(String(n), { decimals: false });

  return (
    <>
      <PageHeader
        title="Reports"
        description={
          r
            ? `${formatDate(r.range.from)} – ${formatDate(r.range.to)}. Revenue counts successful subscription payments only.`
            : 'Revenue, growth and plans across all companies.'
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        {!from && !to && <span className="text-sm text-slate-600">Showing the last 12 months</span>}
      </div>
      {q.isLoading ? (
        <LoadingSkeleton rows={8} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className={cn('space-y-6 transition-opacity', q.isFetching && 'opacity-60')}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Collected (incl. GST)" value={compactINR(r!.totals.collected)} sub={`${r!.totals.payments} payment${r!.totals.payments === 1 ? '' : 's'} · ${r!.totals.failedPayments} failed`} icon={IndianRupee} tone="green" />
            <StatCard label="Revenue (before GST)" value={compactINR(r!.totals.revenue)} sub={`GST ${compactINR(r!.totals.tax)}`} icon={TrendingUp} tone="blue" />
            <StatCard label="MRR now" value={compactINR(r!.totals.mrr)} sub="Active & past-due subscriptions" icon={BarChart3} tone="slate" />
            <StatCard label="New companies" value={r!.totals.newCompanies} sub="Registered in this period" icon={Building2} tone="amber" />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Section
              title="Revenue by month"
              description="Payments received, including GST."
              onExport={() =>
                downloadCsv(`Platform_revenue_${stamp}.csv`, ['Month', 'Payments', 'Amount', 'GST', 'Total'], r!.revenueByMonth.map((m) => [m.month, m.payments, m.amount, m.tax, m.total]))
              }
            >
              <Bars data={r!.revenueByMonth.map((m) => ({ month: m.month, value: Number(m.total), note: `${m.payments} payment${m.payments === 1 ? '' : 's'}` }))} format={rupees} />
            </Section>
            <Section
              title="New companies by month"
              onExport={() =>
                downloadCsv(`Platform_growth_${stamp}.csv`, ['Month', 'New companies', 'Expired', 'Cancelled'], r!.growthByMonth.map((m) => [m.month, m.newCompanies, m.expired, m.cancelled]))
              }
            >
              <Bars
                data={r!.growthByMonth.map((m) => ({ month: m.month, value: m.newCompanies, note: `${m.expired} expired · ${m.cancelled} cancelled` }))}
                format={(n) => `${n} new`}
              />
            </Section>
          </div>
          <Section
            title="Companies by plan"
            description="Current subscription of every company (deleted companies excluded)."
            onExport={() =>
              downloadCsv(`Platform_plans_${new Date().toISOString().slice(0, 10)}.csv`, ['Plan', 'Trial', 'Active', 'Past due', 'Expired', 'Other', 'MRR'], r!.byPlan.map((p) => [p.planName, p.trial, p.active, p.pastDue, p.expired, p.other, p.mrr]))
            }
          >
            {r!.byPlan.length === 0 ? (
              <p className="px-5 pb-6 text-sm text-slate-500">No subscriptions yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Plan</Th>
                    <Th className="text-right">Trial</Th>
                    <Th className="text-right">Active</Th>
                    <Th className="text-right">Past due</Th>
                    <Th className="text-right">Expired</Th>
                    <Th className="text-right">Other</Th>
                    <Th className="text-right">MRR</Th>
                  </tr>
                </thead>
                <tbody>
                  {r!.byPlan.map((p) => (
                    <tr key={p.planCode}>
                      <Td className="font-medium">{p.planName}</Td>
                      <Td className="text-right tabular">{p.trial}</Td>
                      <Td className="text-right tabular">{p.active}</Td>
                      <Td className="text-right tabular">{p.pastDue}</Td>
                      <Td className="text-right tabular">{p.expired}</Td>
                      <Td className="text-right tabular">{p.other}</Td>
                      <Td className="text-right tabular whitespace-nowrap">{formatINR(p.mrr, { decimals: false })}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Section>
          <Section
            title="Top companies by revenue"
            onExport={() => downloadCsv(`Platform_top_companies_${stamp}.csv`, ['Company', 'Address', 'Payments', 'Revenue'], r!.topCompanies.map((c) => [c.companyName, c.slug, c.payments, c.revenue]))}
          >
            {r!.topCompanies.length === 0 ? (
              <p className="flex items-center gap-2 px-5 pb-6 text-sm text-slate-500">
                <Users className="size-4" /> No payments in this period.
              </p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Company</Th>
                    <Th className="text-right">Payments</Th>
                    <Th className="text-right">Revenue (incl. GST)</Th>
                  </tr>
                </thead>
                <tbody>
                  {r!.topCompanies.map((c) => (
                    <tr key={c.companyId} className="hover:bg-muted/40">
                      <Td>
                        {can('platform:companies:read') ? (
                          <Link to={`/companies/${c.companyId}`} className="font-medium text-primary hover:underline">
                            {c.companyName}
                          </Link>
                        ) : (
                          c.companyName
                        )}
                        <span className="ml-2 font-mono text-xs text-slate-500">{c.slug}</span>
                      </Td>
                      <Td className="text-right tabular">{c.payments}</Td>
                      <Td className="text-right tabular whitespace-nowrap">{formatINR(c.revenue, { decimals: false })}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Section>
        </div>
      )}
    </>
  );
}
