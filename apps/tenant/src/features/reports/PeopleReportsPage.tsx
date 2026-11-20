/**
 * Customer & broker reports (admin): date-wise, filterable, with complete details exported to Excel.
 * "In period" figures follow the date range; balances (received, outstanding, overdue) are as of today.
 */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarCheck, Download, Handshake, IndianRupee, Loader2, Scale, UsersRound, Wallet } from 'lucide-react';
import { humanize, type BrokerDto, type BrokerReportDto, type CustomerReportDto, type Paginated, type ProjectDto } from '@rems/shared-types';
import { DateRange, EmptyState, ErrorState, LoadingSkeleton, PageHeader, SearchBar } from '@rems/ui/components/common';
import { StatCard, useToast } from '@rems/ui/components/common/feedback';
import { TabBar, TabPanel, type TabItem } from '@rems/ui/components/common/Tabs';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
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
const muted = (v: string | null | undefined) => v || <span className="text-muted-foreground">—</span>;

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
        description={
          data
            ? `${formatDate(data.from)} – ${formatDate(data.to)}. "In period" columns follow these dates; received, outstanding and overdue are as of today. Only verified payments count.`
            : 'Date-wise details of every customer and broker, ready for Excel.'
        }
        actions={
          <Button variant="outline" disabled={exporting || !data?.rows.length} onClick={exportCsv} title="Download every row with complete details">
            {exporting ? <Loader2 className="animate-spin" /> : <Download />} Export (Excel)
          </Button>
        }
      />
      <TabBar tabs={TABS} value={tab} onChange={setTab} variant="pill" ariaLabel="Report" className="mb-4" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        {projects.data && (
          <Select className="w-52" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
            <option value="">All projects</option>
            {projects.data.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName}
              </option>
            ))}
          </Select>
        )}
        {brokers.data && (
          <Select className="w-56" value={brokerId} onChange={(e) => setBrokerId(e.target.value)} aria-label="Broker">
            <option value="">All brokers</option>
            {brokers.data.data.map((b) => (
              <option key={b.id} value={b.id}>
                {b.fullName} ({b.brokerCode})
              </option>
            ))}
          </Select>
        )}
        <Select className="w-60" value={scope} onChange={(e) => setScope(e.target.value as 'active' | 'all')} aria-label="Who to include">
          <option value="active">Only with activity in period</option>
          <option value="all">Everyone</option>
        </Select>
        <SearchBar value={search} onChange={setSearch} placeholder={tab === 'customers' ? 'Name, code, mobile, email' : 'Name, code, phone, email'} />
        {!from && !to && <span className="text-sm text-muted-foreground">Last 12 months</span>}
      </div>

      {q.isLoading || !data ? (
        q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <LoadingSkeleton rows={8} />
      ) : (
        <TabPanel tabKey={tab} order={TABS.map((t) => t.key)} className={cn('space-y-4 transition-opacity', q.isFetching && 'opacity-60')}>
          {tab === 'customers' ? <Customers r={data as CustomerReportDto} /> : <Brokers r={data as BrokerReportDto} />}
        </TabPanel>
      )}
    </>
  );
}

function Customers({ r }: { r: CustomerReportDto }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Customers" value={r.totals.customers} icon={UsersRound} />
        <StatCard label="Bookings in period" value={r.totals.bookingsInPeriod} icon={CalendarCheck} tone="violet" />
        <StatCard label="Received in period" value={inr(r.totals.receivedInPeriod)} icon={Wallet} tone="green" />
        <StatCard label="Outstanding" value={inr(r.totals.outstanding)} icon={Scale} tone="amber" />
        <StatCard label="Overdue" value={inr(r.totals.overdue)} icon={AlertTriangle} tone="rose" />
      </div>
      <Card className="overflow-x-auto">
        {r.rows.length === 0 ? (
          <EmptyState title="No customers for these filters" description='Try a wider date range or choose "Everyone".' />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th>Contact</Th>
                <Th>Broker</Th>
                <Th>Project / units</Th>
                <Th className="text-right">Bookings</Th>
                <Th className="text-right">Agreed value</Th>
                <Th className="text-right">Received in period</Th>
                <Th className="text-right">Total received</Th>
                <Th className="text-right">Outstanding</Th>
                <Th>Next due</Th>
                <Th>Last payment</Th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((c) => (
                <tr key={c.id} className="align-top hover:bg-muted/40">
                  <Td>
                    <Link to={`/customers/${c.id}`} className="font-medium text-primary hover:underline">
                      {c.fullName}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {c.customerCode} · since {formatDate(c.registeredOn)} · KYC {humanize(c.kycStatus).toLowerCase()}
                    </p>
                  </Td>
                  <Td className="text-sm">
                    <p>{c.mobile}</p>
                    <p className="text-xs text-muted-foreground">{[c.email, c.city].filter(Boolean).join(' · ') || '—'}</p>
                  </Td>
                  <Td className="text-sm">{c.brokers.length ? c.brokers.join(', ') : muted(null)}</Td>
                  <Td className="text-sm">
                    <p>{c.projects.join(', ') || '—'}</p>
                    <p className="text-xs text-muted-foreground">{c.units.join(', ')}</p>
                  </Td>
                  <Td className="text-right text-sm">
                    {c.bookings}
                    {c.bookingsInPeriod > 0 && <p className="text-xs text-muted-foreground">{c.bookingsInPeriod} in period</p>}
                    {c.cancelledBookings > 0 && <p className="text-xs text-rose-600">{c.cancelledBookings} cancelled</p>}
                  </Td>
                  <Td className="text-right">{inr(c.agreedValue)}</Td>
                  <Td className="text-right">{inr(c.receivedInPeriod)}</Td>
                  <Td className="text-right">{inr(c.totalReceived)}</Td>
                  <Td className="text-right">
                    {inr(c.outstanding)}
                    {Number(c.overdue) > 0 && <p className="text-xs text-rose-600">{inr(c.overdue)} overdue</p>}
                  </Td>
                  <Td className="whitespace-nowrap text-sm">
                    {c.nextDueDate ? (
                      <>
                        {formatDate(c.nextDueDate)}
                        <p className="text-xs text-muted-foreground">{inr(c.nextDueAmount)}</p>
                      </>
                    ) : (
                      muted(null)
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-sm">
                    {c.lastPaymentDate ? (
                      <>
                        {formatDate(c.lastPaymentDate)}
                        <p className="text-xs text-muted-foreground">{inr(c.lastPaymentAmount)}</p>
                      </>
                    ) : (
                      muted(null)
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

function Brokers({ r }: { r: BrokerReportDto }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Brokers" value={r.totals.brokers} icon={Handshake} />
        <StatCard label="Bookings in period" value={r.totals.bookingsInPeriod} sub={inr(r.totals.salesInPeriod)} icon={CalendarCheck} tone="violet" />
        <StatCard label="Collected in period" value={inr(r.totals.collectedInPeriod)} icon={Wallet} tone="green" />
        <StatCard label="Commission earned" value={inr(r.totals.commissionEarnedInPeriod)} icon={IndianRupee} tone="amber" />
        <StatCard label="Commission payable" value={inr(r.totals.commissionPayable)} sub="approved, not yet paid" icon={Scale} tone="rose" />
      </div>
      <Card className="overflow-x-auto">
        {r.rows.length === 0 ? (
          <EmptyState title="No brokers for these filters" description='Try a wider date range or choose "Everyone".' />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Broker</Th>
                <Th>Contact</Th>
                <Th>Level / upline</Th>
                <Th>Customers</Th>
                <Th className="text-right">Bookings in period</Th>
                <Th className="text-right">Total bookings</Th>
                <Th className="text-right">Collected in period</Th>
                <Th className="text-right">Outstanding</Th>
                <Th className="text-right">Commission earned</Th>
                <Th className="text-right">Commission paid</Th>
                <Th className="text-right">Payable / pending</Th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((b) => (
                <tr key={b.id} className="align-top hover:bg-muted/40">
                  <Td>
                    <Link to={`/brokers/${b.id}`} className="font-medium text-primary hover:underline">
                      {b.fullName}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {b.brokerCode} · joined {formatDate(b.joiningDate)}
                      {b.status !== 'ACTIVE' && ` · ${humanize(b.status).toLowerCase()}`}
                    </p>
                  </Td>
                  <Td className="text-sm">
                    <p>{muted(b.phone)}</p>
                    <p className="text-xs text-muted-foreground">{b.email}</p>
                  </Td>
                  <Td className="text-sm">
                    <p>{b.level}</p>
                    <p className="text-xs text-muted-foreground">{b.upline ? `Under ${b.upline}` : 'No upline'}</p>
                  </Td>
                  <Td className="max-w-56 text-sm">
                    <p>{b.customers}</p>
                    {b.customerNames.length > 0 && <p className="text-xs text-muted-foreground">{b.customerNames.slice(0, 4).join(', ')}{b.customerNames.length > 4 && ` +${b.customerNames.length - 4} more`}</p>}
                  </Td>
                  <Td className="text-right">
                    {b.bookingsInPeriod}
                    <p className="text-xs text-muted-foreground">{inr(b.salesInPeriod)}</p>
                    {b.cancelledInPeriod > 0 && <p className="text-xs text-rose-600">{b.cancelledInPeriod} cancelled</p>}
                  </Td>
                  <Td className="text-right">
                    {b.totalBookings}
                    <p className="text-xs text-muted-foreground">{inr(b.totalSales)}</p>
                  </Td>
                  <Td className="text-right">{inr(b.collectedInPeriod)}</Td>
                  <Td className="text-right">{inr(b.outstanding)}</Td>
                  <Td className="text-right">{inr(b.commissionEarnedInPeriod)}</Td>
                  <Td className="text-right">
                    {inr(b.commissionPaidInPeriod)}
                    <p className="text-xs text-muted-foreground">{inr(b.commissionPaidTotal)} total</p>
                  </Td>
                  <Td className="text-right">
                    {inr(b.commissionPayable)}
                    {Number(b.commissionPendingApproval) !== 0 && <p className="text-xs text-amber-600">{inr(b.commissionPendingApproval)} pending</p>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
