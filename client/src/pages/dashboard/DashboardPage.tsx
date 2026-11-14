import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Award, BadgeCheck, CalendarClock, HandCoins, IndianRupee, Landmark, ReceiptIndianRupee, Wallet } from 'lucide-react';
import { humanize, PLOT_STATUSES } from '@estatepro/shared';
import { api } from '@/api';
import { useApi } from '@/hooks/useApi';
import { formatINR, formatINRCompact, formatNumber } from '@/lib/money';
import { formatDate } from '@/lib/format';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ButtonLink } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Page';
import { ErrorState, PageLoader, EmptyState } from '@/components/ui/States';
import { CrmSummaryCard } from '@/components/crm/CrmSummaryCard';
import { axisProps, CHART, ChartTooltip, compactMoneyTick, Legend, monthLabel, SegmentBar } from '@/components/charts';

export default function DashboardPage() {
  const [filters, setFilters] = useState({ from: '', to: '', projectId: '', txStatus: '' });
  const set = (k: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const { data, error, loading, reload } = useApi(
    () => api.dashboard.adminDashboard({ from: filters.from || undefined, to: filters.to || undefined, projectId: filters.projectId || undefined, txStatus: filters.txStatus || undefined }),
    [filters.from, filters.to, filters.projectId, filters.txStatus],
  );
  const { data: projects } = useApi(() => api.projects.listProjects(), []);
  const nav = useNavigate();

  const filterBar = (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs text-ink-3">
        <span className="mb-1 block">From</span>
        <input type="date" className="input h-9 w-36" value={filters.from} onChange={set('from')} />
      </label>
      <label className="text-xs text-ink-3">
        <span className="mb-1 block">To</span>
        <input type="date" className="input h-9 w-36" value={filters.to} onChange={set('to')} />
      </label>
      <label className="text-xs text-ink-3">
        <span className="mb-1 block">Project</span>
        <select className="input h-9 w-44" value={filters.projectId} onChange={set('projectId')}>
          <option value="">All projects</option>
          {projects?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs text-ink-3">
        <span className="mb-1 block">Transaction status</span>
        <select className="input h-9 w-36" value={filters.txStatus} onChange={set('txStatus')}>
          <option value="">All</option>
          <option value="VERIFIED">Verified</option>
          <option value="PENDING">Pending</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </label>
    </div>
  );

  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Sales, inventory and commission at a glance." actions={filterBar} />
      {!data && loading ? (
        <PageLoader />
      ) : data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Total sales value" value={formatINRCompact(data.cards.salesValue)} hint={`${formatINRCompact(data.cards.received)} collected (verified)`} icon={<IndianRupee className="size-5" />} />
            <StatCard label="Total commission" value={formatINRCompact(data.cards.commissionTotal)} hint="Net of reversals" icon={<HandCoins className="size-5" />} tone="blue" to="/commissions" />
            <StatCard label="Pending commission" value={formatINRCompact(data.cards.commissionPending)} hint={`${data.pendingCommissionCount} awaiting approval`} icon={<CalendarClock className="size-5" />} tone="orange" to="/commissions/ledger?approval=PENDING" />
            <StatCard label="Paid commission" value={formatINRCompact(data.cards.commissionPaid)} hint={`${formatINRCompact(data.cards.commissionPayable)} approved, unpaid`} icon={<BadgeCheck className="size-5" />} tone="green" />
          </div>

          <CrmSummaryCard />

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardBody>
                <div className="flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold">Inventory</h2>
                  <Link to="/plots" className="text-xs font-medium text-navy-700 hover:underline">
                    Open plot inventory
                  </Link>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-4 sm:grid-cols-5">
                  {[
                    ['Projects', data.cards.projects],
                    ['Total plots', data.cards.plots],
                    ['Available', data.cards.available],
                    ['Booked', data.cards.booked],
                    ['Sold', data.cards.sold],
                  ].map(([l, v]) => (
                    <div key={l as string}>
                      <p className="text-xs text-ink-3">{l}</p>
                      <p className="mt-1 text-xl font-semibold tabular-nums">{formatNumber(v as number)}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-5">
                  <SegmentBar parts={data.plotStatus.map((s) => ({ label: humanize(s.status), value: s.count, color: CHART.status[s.status]! }))} />
                  <div className="mt-2.5">
                    <Legend items={PLOT_STATUSES.map((s) => ({ label: humanize(s), color: CHART.status[s]!, value: data.plotStatus.find((x) => x.status === s)?.count }))} />
                  </div>
                </div>
              </CardBody>
            </Card>
            <Card className="lg:col-span-2">
              <CardBody>
                <h2 className="text-[15px] font-semibold">People</h2>
                <div className="mt-4 grid grid-cols-3 gap-4">
                  <Link to="/customers" className="rounded-lg hover:bg-slate-50">
                    <p className="text-xs text-ink-3">Customers</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{data.cards.customers}</p>
                  </Link>
                  <Link to="/brokers" className="rounded-lg hover:bg-slate-50">
                    <p className="text-xs text-ink-3">Brokers</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{data.cards.brokers}</p>
                  </Link>
                  <Link to="/brokers?role=ASSISTANT" className="rounded-lg hover:bg-slate-50">
                    <p className="text-xs text-ink-3">Assistants</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{data.cards.assistants}</p>
                  </Link>
                </div>
                <div className="mt-5 space-y-2">
                  <p className="text-xs text-ink-3">Commission by beneficiary level</p>
                  {data.commissionByLevel.map((l) => {
                    const max = Math.max(...data.commissionByLevel.map((x) => x.amount), 1);
                    return (
                      <div key={l.level} className="flex items-center gap-3 text-xs">
                        <LevelBadge level={l.level} />
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-navy-600" style={{ width: `${(l.amount / max) * 100}%` }} />
                        </div>
                        <span className="w-20 text-right font-medium tabular-nums">{formatINRCompact(l.amount)}</span>
                      </div>
                    );
                  })}
                </div>
              </CardBody>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Monthly sales revenue" subtitle="Verified receipts net of refunds, last 12 months" />
              <CardBody>
                <div className="h-64">
                  <ResponsiveContainer>
                    <BarChart data={data.monthly} margin={{ left: 4, right: 4, top: 4 }}>
                      <CartesianGrid vertical={false} stroke={CHART.grid} />
                      <XAxis dataKey="month" tickFormatter={monthLabel} {...axisProps} />
                      <YAxis tickFormatter={compactMoneyTick} width={64} {...axisProps} />
                      <Tooltip cursor={{ fill: '#f1f5fa' }} content={<ChartTooltip labelFormatter={(l) => new Date(`${l}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} />} />
                      <Bar dataKey="revenue" name="Revenue" fill={CHART.primary} radius={[4, 4, 0, 0]} maxBarSize={36} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Booking trend" subtitle="New bookings per month" />
              <CardBody>
                <div className="h-64">
                  <ResponsiveContainer>
                    <LineChart data={data.monthly} margin={{ left: -16, right: 8, top: 4 }}>
                      <CartesianGrid vertical={false} stroke={CHART.grid} />
                      <XAxis dataKey="month" tickFormatter={monthLabel} {...axisProps} interval={1} />
                      <YAxis allowDecimals={false} {...axisProps} />
                      <Tooltip content={<ChartTooltip money={false} labelFormatter={(l) => new Date(`${l}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} />} />
                      <Line type="monotone" dataKey="bookings" name="Bookings" stroke={CHART.secondary} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardBody>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title="Pending approvals"
                subtitle="Items that need an administrator"
                actions={
                  <ButtonLink to="/bookings?status=PENDING" size="sm" variant="secondary">
                    All bookings
                  </ButtonLink>
                }
              />
              <div className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
                {[
                  { label: 'Bookings', n: data.pendingBookingCount, to: '/bookings?status=PENDING', icon: CalendarClock },
                  { label: 'Payment verifications', n: data.pendingVerifications, to: '/transactions?status=PENDING', icon: ReceiptIndianRupee },
                  { label: 'Commission approvals', n: data.pendingCommissionCount, to: '/commissions/ledger?approval=PENDING', icon: Wallet },
                  { label: 'Promotion requests', n: data.pendingPromotionCount, to: '/promotions', icon: Award },
                ].map((x) => (
                  <Link key={x.label} to={x.to} className="flex items-center gap-3 bg-white px-5 py-4 hover:bg-slate-50">
                    <x.icon className={x.n ? 'size-5 text-amber-600' : 'size-5 text-ink-3'} aria-hidden />
                    <span>
                      <span className="block text-lg leading-5 font-semibold tabular-nums">{x.n}</span>
                      <span className="block text-xs text-ink-3">{x.label}</span>
                    </span>
                  </Link>
                ))}
              </div>
              <DataTable
                rows={data.pendingBookings}
                rowKey={(r) => r.id}
                onRowClick={(r) => nav(`/bookings/${r.id}`)}
                empty={<EmptyState title="No bookings awaiting approval" />}
                columns={[
                  { key: 'code', header: 'Booking', cell: (r) => <span className="font-medium">{r.code}</span> },
                  { key: 'customer', header: 'Customer', cell: (r) => r.customerName },
                  { key: 'plot', header: 'Plot', cell: (r) => <span className="block max-w-48 truncate">{r.plotNumber} · {r.projectName}</span> },
                  { key: 'broker', header: 'Broker', cell: (r) => r.brokerName },
                  { key: 'amount', header: 'Booking amt.', align: 'right', cell: (r) => formatINR(r.bookingAmountPaise) },
                  { key: 'date', header: 'Date', cell: (r) => formatDate(r.bookingDate) },
                ]}
              />
            </Card>
            <Card>
              <CardHeader title="Top-performing brokers" subtitle="By verified personal sales" actions={<ButtonLink to="/reports?r=broker-sales" size="sm" variant="ghost">Report</ButtonLink>} />
              <ul className="divide-y divide-line">
                {data.topBrokers.map((b, i) => (
                  <li key={b.id}>
                    <Link to={`/brokers/${b.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                      <span className="w-4 text-xs font-semibold text-ink-3">{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <span className="truncate">{b.name}</span> <LevelBadge level={b.level} />
                        </span>
                        <span className="text-xs text-ink-3">
                          {b.plots} plots · {formatINRCompact(b.commission)} commission
                        </span>
                      </span>
                      <span className="text-sm font-semibold tabular-nums">{formatINRCompact(b.sales)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Recent transactions" actions={<ButtonLink to="/transactions" size="sm" variant="secondary">View all</ButtonLink>} />
              <DataTable
                rows={data.recentTransactions}
                rowKey={(r) => r.id}
                onRowClick={(r) => nav(`/transactions/${r.id}`)}
                columns={[
                  { key: 'code', header: 'Transaction', cell: (r) => <span className="font-medium">{r.code}</span> },
                  { key: 'customer', header: 'Customer', cell: (r) => r.customerName },
                  { key: 'plot', header: 'Plot', cell: (r) => `${r.plotNumber}` },
                  { key: 'type', header: 'Type', cell: (r) => humanize(r.type) },
                  { key: 'amount', header: 'Amount', align: 'right', cell: (r) => <span className={r.type === 'REFUND' ? 'text-red-700' : ''}>{r.type === 'REFUND' ? '−' : ''}{formatINR(r.amountPaise)}</span> },
                  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.verificationStatus} /> },
                ]}
              />
            </Card>
            <div className="space-y-4">
              <Card>
                <CardHeader title="Project-wise sales" />
                <CardBody className="space-y-3">
                  {data.projectSales.map((p) => {
                    const max = Math.max(...data.projectSales.map((x) => x.salesValue), 1);
                    return (
                      <Link to={`/projects/${p.id}`} key={p.id} className="block">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-ink">{p.name}</span>
                          <span className="tabular-nums text-ink-2">{formatINRCompact(p.salesValue)}</span>
                        </div>
                        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                          <div className="flex h-full gap-[2px]" style={{ width: `${(p.salesValue / max) * 100}%` }}>
                            <div className="h-full rounded-l-full bg-navy-600" style={{ width: `${p.salesValue ? (p.received / p.salesValue) * 100 : 0}%` }} />
                            <div className="h-full flex-1 rounded-r-full bg-navy-200" />
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                  <Legend items={[{ label: 'Collected', color: CHART.primary }, { label: 'Outstanding', color: CHART.primarySoft }]} />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Recent customers" actions={<ButtonLink to="/customers" size="sm" variant="ghost">All</ButtonLink>} />
                <ul className="divide-y divide-line">
                  {data.recentCustomers.map((c) => (
                    <li key={c.id}>
                      <Link to={`/customers/${c.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-slate-50">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{c.fullName}</span>
                          <span className="block text-xs text-ink-3">
                            {formatDate(c.registeredAt)} · {c.brokerName ?? 'Direct'}
                          </span>
                        </span>
                        <StatusBadge status={c.kycStatus} label={`KYC ${humanize(c.kycStatus).toLowerCase()}`} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-ink-3">
            <Landmark className="size-3.5" aria-hidden /> Figures are computed from bookings and verified payments. Pending payments are excluded from revenue and commission.
          </p>
        </div>
      ) : null}
    </>
  );
}
