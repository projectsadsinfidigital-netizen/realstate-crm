/**
 * Customer & broker reports (admin): date-wise, filterable, with complete details exported to Excel.
 * "In period" figures follow the date range; balances (received, outstanding, overdue) are as of today.
 * The table shows the essentials; a row expands to the full details.
 */
import { Fragment, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarCheck, ChevronDown, Download, Handshake, IndianRupee, Loader2, Scale, UsersRound, Wallet } from 'lucide-react';
import { humanize, type BrokerDto, type BrokerReportDto, type BrokerReportRow, type CustomerReportDto, type CustomerReportRow, type Paginated, type ProjectDto } from '@rems/shared-types';
import { DateRange, EmptyState, ErrorState, LoadingSkeleton, PageHeader, SearchBar } from '@rems/ui/components/common';
import { StatCard, useToast } from '@rems/ui/components/common/feedback';
import { TabBar, TabPanel, type TabItem } from '@rems/ui/components/common/Tabs';
import { Button } from '@rems/ui/components/ui/button';
import { Badge, Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { cn, formatDate } from '@rems/ui/lib/utils';
import { formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';

type Tab = 'customers' | 'brokers';
const TABS: TabItem<Tab>[] = [
  { key: 'customers', label: 'Customers', icon: UsersRound },
  { key: 'brokers', label: 'Brokers', icon: Handshake },
];
const inr = (v: string | null) => (v === null ? '—' : formatINR(v, { decimals: false }));
const Dash = () => <span className="text-muted-foreground">—</span>;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

function Avatar({ name, tone }: { name: string; tone: 'blue' | 'violet' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
        tone === 'blue' ? 'bg-blue-500/15 text-blue-600 dark:text-blue-300' : 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
      )}
    >
      {initials(name)}
    </span>
  );
}

/** Received vs payable as a thin bar with the percentage. */
function Progress({ paid, total }: { paid: string; total: string }) {
  const t = Number(total);
  const pct = t > 0 ? Math.min(100, Math.round((Number(paid) / t) * 100)) : 0;
  return (
    <div className="min-w-32">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium tabular-nums">{inr(paid)}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{pct}%</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-emerald-500' : 'bg-blue-500')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Label/value pair for the expanded details panel. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

function ExpandButton({ open, onClick, label }: { open: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} aria-label={label} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
      <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
    </button>
  );
}

export function PeopleReportsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'brokers' ? 'brokers' : 'customers';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [projectId, setProjectId] = useState('');
  const [brokerId, setBrokerId] = useState('');
  const [scope, setScope] = useState<'active' | 'all'>('active');
  const [search, setSearch] = useState('');
  const term = useDebounced(search);
  const [exporting, setExporting] = useState(false);

  const projects = useQuery({ queryKey: ['projects', 'options'], queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100'), enabled: can('projects:read') });
  const brokers = useQuery({ queryKey: ['brokers', 'options'], queryFn: () => api.get<Paginated<BrokerDto>>('/brokers?pageSize=100'), enabled: can('brokers:read') });
  const filters = { from, to, projectId, brokerId, scope, search: term };
  const q = useQuery({
    queryKey: ['reports', tab, filters],
    queryFn: () => api.get<CustomerReportDto | BrokerReportDto>(`/reports/${tab}${qs(filters)}`),
    placeholderData: keepPreviousData,
  });
  const data = q.data && (tab === 'customers' ? 'customers' in q.data.totals : 'brokers' in q.data.totals) ? q.data : undefined;

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    if (t === 'customers') next.delete('tab');
    else next.set('tab', t);
    setParams(next, { replace: true });
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      await api.download(`/reports/${tab}${qs({ ...filters, format: 'csv' })}`, `${tab}-report-${data ? `${data.from}_to_${data.to}` : new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      toast.error(err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Customer & broker reports"
        description={data ? `${formatDate(data.from)} – ${formatDate(data.to)} · verified payments only` : 'Date-wise details of every customer and broker, ready for Excel.'}
        actions={
          <Button variant="outline" disabled={exporting || !data?.rows.length} onClick={exportCsv} title="Download every row with complete details">
            {exporting ? <Loader2 className="animate-spin" /> : <Download />} Export (Excel)
          </Button>
        }
      />
      <TabBar tabs={TABS} value={tab} onChange={setTab} variant="pill" ariaLabel="Report" className="mb-4" />

      <Card className="mb-5 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-64 flex-1">
            <SearchBar value={search} onChange={setSearch} placeholder={tab === 'customers' ? 'Search name, code, mobile, email' : 'Search name, code, phone, email'} />
          </div>
          <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {projects.data && (
            <Select className="w-48" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
              <option value="">All projects</option>
              {projects.data.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName}
                </option>
              ))}
            </Select>
          )}
          {brokers.data && (
            <Select className="w-52" value={brokerId} onChange={(e) => setBrokerId(e.target.value)} aria-label="Broker">
              <option value="">All brokers</option>
              {brokers.data.data.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.fullName} ({b.brokerCode})
                </option>
              ))}
            </Select>
          )}
          <Select className="w-56" value={scope} onChange={(e) => setScope(e.target.value as 'active' | 'all')} aria-label="Who to include">
            <option value="active">Only with activity in period</option>
            <option value="all">Everyone</option>
          </Select>
          <span className="ml-auto text-xs text-muted-foreground">
            {!from && !to && 'Last 12 months · '}"In period" follows the dates; balances are as of today
          </span>
        </div>
      </Card>

      {q.isError && !data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !data ? (
        <LoadingSkeleton rows={8} />
      ) : (
        <TabPanel tabKey={tab} order={TABS.map((t) => t.key)} className={cn('space-y-5 transition-opacity', q.isFetching && 'opacity-60')}>
          {tab === 'customers' ? <Customers r={data as CustomerReportDto} /> : <Brokers r={data as BrokerReportDto} />}
        </TabPanel>
      )}
    </>
  );
}

// ------------------------------------------------------------------ customers

function paymentBadge(c: CustomerReportRow) {
  if (c.bookings === 0) return <Badge tone="neutral">{c.cancelledBookings ? 'Cancelled' : 'No booking'}</Badge>;
  if (Number(c.overdue) > 0) return <Badge tone="red">Overdue</Badge>;
  if (Number(c.outstanding) <= 0) return <Badge tone="green">Fully paid</Badge>;
  return <Badge tone="blue">On track</Badge>;
}

function Customers({ r }: { r: CustomerReportDto }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Customers" value={r.totals.customers} icon={UsersRound} />
        <StatCard label="Bookings in period" value={r.totals.bookingsInPeriod} icon={CalendarCheck} tone="violet" />
        <StatCard label="Received in period" value={inr(r.totals.receivedInPeriod)} icon={Wallet} tone="green" />
        <StatCard label="Outstanding" value={inr(r.totals.outstanding)} icon={Scale} tone="amber" />
        <StatCard label="Overdue" value={inr(r.totals.overdue)} icon={AlertTriangle} tone="rose" />
      </div>
      <Card className="overflow-hidden">
        {r.rows.length === 0 ? (
          <EmptyState title="No customers for these filters" description='Try a wider date range or choose "Everyone".' />
        ) : (
          <Table className="[&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th>Broker</Th>
                <Th>Property</Th>
                <Th className="text-right">Agreed value</Th>
                <Th>Received</Th>
                <Th className="text-right">Outstanding</Th>
                <Th>Next due</Th>
                <Th>Status</Th>
                <Th className="w-10">
                  <span className="sr-only">Details</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((c) => {
                const isOpen = open === c.id;
                return (
                  <Fragment key={c.id}>
                    <tr className={cn('cursor-pointer', isOpen && 'bg-muted/40')} onClick={() => setOpen(isOpen ? null : c.id)}>
                      <Td>
                        <div className="flex items-center gap-3">
                          <Avatar name={c.fullName} tone="blue" />
                          <div className="min-w-0">
                            <Link to={`/customers/${c.id}`} onClick={(e) => e.stopPropagation()} className="block max-w-52 truncate font-medium text-primary hover:underline">
                              {c.fullName}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              {c.customerCode} · {c.mobile}
                            </p>
                          </div>
                        </div>
                      </Td>
                      <Td className="text-sm">{c.bookings + c.cancelledBookings === 0 ? <Dash /> : c.brokers.join(', ')}</Td>
                      <Td>
                        {c.units.length === 0 ? (
                          <Dash />
                        ) : (
                          <>
                            <p className="font-medium">{c.units.slice(0, 2).join(', ')}{c.units.length > 2 && ` +${c.units.length - 2}`}</p>
                            <p className="max-w-44 truncate text-xs text-muted-foreground">{c.projects.join(', ')}</p>
                          </>
                        )}
                      </Td>
                      <Td className="text-right tabular-nums">{c.bookings ? inr(c.agreedValue) : <Dash />}</Td>
                      <Td>{c.bookings ? <Progress paid={c.totalReceived} total={c.payable} /> : <Dash />}</Td>
                      <Td className="text-right tabular-nums">
                        {c.bookings ? (
                          <>
                            <span className="font-medium">{inr(c.outstanding)}</span>
                            {Number(c.overdue) > 0 && <p className="text-xs text-rose-600 dark:text-rose-400">{inr(c.overdue)} overdue</p>}
                          </>
                        ) : (
                          <Dash />
                        )}
                      </Td>
                      <Td className="text-sm">
                        {c.nextDueDate ? (
                          <>
                            {formatDate(c.nextDueDate)}
                            <p className="text-xs text-muted-foreground tabular-nums">{inr(c.nextDueAmount)}</p>
                          </>
                        ) : (
                          <Dash />
                        )}
                      </Td>
                      <Td>{paymentBadge(c)}</Td>
                      <Td onClick={(e) => e.stopPropagation()}>
                        <ExpandButton open={isOpen} onClick={() => setOpen(isOpen ? null : c.id)} label={`Details for ${c.fullName}`} />
                      </Td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-muted/30 hover:bg-muted/30">
                        <td colSpan={9} className="border-b border-border px-6 py-4">
                          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                            <Field label="Email">{c.email ?? <Dash />}</Field>
                            <Field label="Alternate mobile">{c.alternateMobile ?? <Dash />}</Field>
                            <Field label="Address">{[c.address, c.city, c.state, c.pincode].filter(Boolean).join(', ') || <Dash />}</Field>
                            <Field label="Registered · KYC">
                              {formatDate(c.registeredOn)} · {humanize(c.kycStatus)}
                            </Field>
                            <Field label="Bookings">
                              {c.bookings} active{c.cancelledBookings > 0 && `, ${c.cancelledBookings} cancelled`} · {c.bookingsInPeriod} in period
                            </Field>
                            <Field label="All units">{c.units.join(', ') || <Dash />}</Field>
                            <Field label="Received in period">
                              {inr(c.receivedInPeriod)}
                              {Number(c.refundedInPeriod) > 0 && ` (refunded ${inr(c.refundedInPeriod)})`}
                            </Field>
                            <Field label="Last payment">{c.lastPaymentDate ? `${inr(c.lastPaymentAmount)} on ${formatDate(c.lastPaymentDate)}` : <Dash />}</Field>
                          </dl>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ brokers

function CommissionCell({ b }: { b: BrokerReportRow }) {
  const line = (label: string, value: string, className?: string) => (
    <div className="flex justify-between gap-4 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('tabular-nums', className)}>{inr(value)}</span>
    </div>
  );
  return (
    <div className="min-w-44 space-y-0.5">
      {line('Earned', b.commissionEarnedInPeriod, 'font-medium text-foreground')}
      {line('Paid', b.commissionPaidInPeriod)}
      {line('Payable', b.commissionPayable, Number(b.commissionPayable) > 0 ? 'text-amber-600 dark:text-amber-400' : undefined)}
    </div>
  );
}

function Brokers({ r }: { r: BrokerReportDto }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Brokers" value={r.totals.brokers} icon={Handshake} />
        <StatCard label="Bookings in period" value={r.totals.bookingsInPeriod} sub={inr(r.totals.salesInPeriod)} icon={CalendarCheck} tone="violet" />
        <StatCard label="Collected in period" value={inr(r.totals.collectedInPeriod)} icon={Wallet} tone="green" />
        <StatCard label="Commission earned" value={inr(r.totals.commissionEarnedInPeriod)} icon={IndianRupee} tone="amber" />
        <StatCard label="Commission payable" value={inr(r.totals.commissionPayable)} sub="approved, not yet paid" icon={Scale} tone="rose" />
      </div>
      <Card className="overflow-hidden">
        {r.rows.length === 0 ? (
          <EmptyState title="No brokers for these filters" description='Try a wider date range or choose "Everyone".' />
        ) : (
          <Table className="[&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <thead>
              <tr>
                <Th>Broker</Th>
                <Th>Level</Th>
                <Th className="text-right">Customers</Th>
                <Th className="text-right">Sales in period</Th>
                <Th className="text-right">Collected in period</Th>
                <Th className="text-right">Outstanding</Th>
                <Th>Commission (period)</Th>
                <Th className="w-10">
                  <span className="sr-only">Details</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((b) => {
                const isOpen = open === b.id;
                return (
                  <Fragment key={b.id}>
                    <tr className={cn('cursor-pointer', isOpen && 'bg-muted/40')} onClick={() => setOpen(isOpen ? null : b.id)}>
                      <Td>
                        <div className="flex items-center gap-3">
                          <Avatar name={b.fullName} tone="violet" />
                          <div className="min-w-0">
                            <Link to={`/brokers/${b.id}`} onClick={(e) => e.stopPropagation()} className="block max-w-52 truncate font-medium text-primary hover:underline">
                              {b.fullName}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              {b.brokerCode}
                              {b.phone && ` · ${b.phone}`}
                            </p>
                          </div>
                          {b.status !== 'ACTIVE' && <Badge tone="neutral">{humanize(b.status)}</Badge>}
                        </div>
                      </Td>
                      <Td className="text-sm">{b.level}</Td>
                      <Td className="text-right tabular-nums">{b.customers}</Td>
                      <Td className="text-right tabular-nums">
                        <span className="font-medium">{inr(b.salesInPeriod)}</span>
                        <p className="text-xs text-muted-foreground">
                          {b.bookingsInPeriod} booking{b.bookingsInPeriod === 1 ? '' : 's'}
                          {b.cancelledInPeriod > 0 && <span className="text-rose-600 dark:text-rose-400"> · {b.cancelledInPeriod} cancelled</span>}
                        </p>
                      </Td>
                      <Td className="text-right tabular-nums">{inr(b.collectedInPeriod)}</Td>
                      <Td className="text-right tabular-nums">{inr(b.outstanding)}</Td>
                      <Td>
                        <CommissionCell b={b} />
                      </Td>
                      <Td onClick={(e) => e.stopPropagation()}>
                        <ExpandButton open={isOpen} onClick={() => setOpen(isOpen ? null : b.id)} label={`Details for ${b.fullName}`} />
                      </Td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-muted/30 hover:bg-muted/30">
                        <td colSpan={8} className="border-b border-border px-6 py-4">
                          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                            <Field label="Email">{b.email}</Field>
                            <Field label="Joined">{formatDate(b.joiningDate)}</Field>
                            <Field label="Upline">{b.upline ?? 'None'}</Field>
                            <Field label="Assigned projects">{b.projects.join(', ') || <Dash />}</Field>
                            <Field label="All-time sales">
                              {inr(b.totalSales)} · {b.totalBookings} booking{b.totalBookings === 1 ? '' : 's'}
                            </Field>
                            <Field label="Commission paid (all time)">{inr(b.commissionPaidTotal)}</Field>
                            <Field label="Commission pending approval">{inr(b.commissionPendingApproval)}</Field>
                            <Field label="Customers">{b.customerNames.join(', ') || <Dash />}</Field>
                          </dl>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
