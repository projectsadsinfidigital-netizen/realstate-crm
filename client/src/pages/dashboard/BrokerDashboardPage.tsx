import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BadgeCheck, CalendarClock, CalendarPlus, Copy, Download, HandCoins, Home, IndianRupee, Target, UserPlus, Users } from 'lucide-react';
import { LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { useApi } from '@/hooks/useApi';
import { formatINRCompact } from '@/lib/money';
import { formatDate } from '@/lib/format';
import { downloadCommissionStatement } from '@/lib/pdf';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Badge, LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { axisProps, CHART, ChartTooltip, compactMoneyTick, monthLabel } from '@/components/charts';
import { PromotionProgressCard } from '@/components/PromotionProgressCard';
import { CustomerFormModal } from '@/components/forms/CustomerFormModal';
import { BookingFormModal } from '@/components/forms/BookingFormModal';
import { LeadFormModal } from '@/components/forms/LeadFormModal';
import { CrmSummaryCard } from '@/components/crm/CrmSummaryCard';

export default function BrokerDashboardPage() {
  const { data, error, reload } = useApi(() => api.dashboard.brokerDashboard(), []);
  const nav = useNavigate();
  const toast = useToast();
  const [customer, setCustomer] = useState(false);
  const [booking, setBooking] = useState(false);
  const [lead, setLead] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { broker: b, stats: s, commission: c } = data;
  const isAssistant = b.role === 'ASSISTANT';

  return (
    <>
      <PageHeader
        title={`Namaste, ${b.fullName.split(' ')[0]}`}
        subtitle={isAssistant ? `Assistant${data.sponsor ? ` to ${data.sponsor.fullName}` : ''} · ${b.code}` : `${b.level} · ${LEVEL_LABELS[b.level]} · ${b.code}${data.sponsor ? ` · sponsor ${data.sponsor.fullName}` : ''}`}
        actions={
          <>
            <Button variant="secondary" icon={<Target className="size-4" />} onClick={() => setLead(true)}>
              Add lead
            </Button>
            <Button variant="secondary" icon={<UserPlus className="size-4" />} onClick={() => setCustomer(true)}>
              Register customer
            </Button>
            <Button icon={<CalendarPlus className="size-4" />} onClick={() => setBooking(true)}>
              New booking
            </Button>
          </>
        }
      />
      <div className="mb-4">
        <CrmSummaryCard />
      </div>
      <LeadFormModal open={lead} onClose={() => setLead(false)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card flex flex-col justify-between bg-navy-900 p-5 text-white lg:col-span-1">
          <div>
            <p className="text-xs text-navy-200">Your referral code</p>
            <p className="mt-1 font-mono text-2xl font-semibold tracking-wider">{b.referralCode}</p>
            <p className="mt-2 text-xs text-navy-200">New brokers who join with this code become part of your team.</p>
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium hover:bg-white/20"
              onClick={() => navigator.clipboard?.writeText(b.referralCode).then(() => toast.success('Referral code copied'))}
            >
              <Copy className="size-3.5" /> Copy code
            </button>
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium hover:bg-white/20"
              onClick={() => api.commissions.commissionStatement(b.id).then((st) => downloadCommissionStatement(st, 'All time'))}
            >
              <Download className="size-3.5" /> Commission statement
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 lg:col-span-2 lg:grid-cols-3">
          <StatCard label="Personal sales" value={formatINRCompact(s.personalSalesPaise)} hint="Verified receipts" icon={<IndianRupee className="size-5" />} />
          <StatCard label="Plots sold" value={s.plotsSold} hint={`${s.customers} customers`} icon={<Home className="size-5" />} tone="blue" />
          <StatCard label="Team sales" value={formatINRCompact(s.teamSalesPaise)} hint={`${s.teamSize} members`} icon={<Users className="size-5" />} tone="slate" />
          <StatCard label="Commission earned" value={formatINRCompact(c.generated + c.reversals)} icon={<HandCoins className="size-5" />} tone="navy" to="/commissions/ledger" />
          <StatCard label="Pending commission" value={formatINRCompact(c.pending + c.approvedUnpaid)} hint={`${formatINRCompact(c.pending)} awaiting approval`} icon={<CalendarClock className="size-5" />} tone="orange" to="/commissions/ledger?payment=UNPAID" />
          <StatCard label="Paid commission" value={formatINRCompact(c.paid)} icon={<BadgeCheck className="size-5" />} tone="green" to="/commissions/ledger?payment=PAID" />
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="My sales" subtitle="Verified receipts on your bookings, last 6 months" />
          <CardBody>
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={data.monthly} margin={{ left: 4, right: 4, top: 4 }}>
                  <CartesianGrid vertical={false} stroke={CHART.grid} />
                  <XAxis dataKey="month" tickFormatter={monthLabel} {...axisProps} />
                  <YAxis tickFormatter={compactMoneyTick} width={60} {...axisProps} />
                  <Tooltip cursor={{ fill: '#f1f5fa' }} content={<ChartTooltip labelFormatter={(l) => new Date(`${l}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} />} />
                  <Bar dataKey="sales" name="Sales" fill={CHART.primary} radius={[4, 4, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardBody>
        </Card>
        {isAssistant ? (
          <Card>
            <CardBody>
              <p className="text-sm text-ink-2">As an assistant, customers and bookings you register are credited to {data.sponsor?.fullName ?? 'your broker'}. Promotion levels apply to brokers.</p>
            </CardBody>
          </Card>
        ) : (
          <div className="card p-5">
            <PromotionProgressCard progress={data.promotion} compact />
            <ButtonLink to="/promotions" size="sm" variant="ghost" className="mt-3">
              Details
            </ButtonLink>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Booking history" actions={<ButtonLink to="/bookings" size="sm" variant="secondary">All bookings</ButtonLink>} />
          <DataTable
            rows={data.recentBookings}
            rowKey={(r) => r.id}
            onRowClick={(r) => nav(`/bookings/${r.id}`)}
            empty={<EmptyState title="No bookings yet" action={<Button onClick={() => setBooking(true)}>Create your first booking</Button>} />}
            columns={[
              { key: 'code', header: 'Booking', cell: (r) => <span className="font-medium">{r.code}</span> },
              { key: 'cust', header: 'Customer', cell: (r) => r.customerName },
              { key: 'plot', header: 'Plot', cell: (r) => `${r.plotNumber} · ${r.projectName}` },
              { key: 'date', header: 'Date', cell: (r) => formatDate(r.bookingDate) },
              { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        </Card>
        <div className="space-y-4">
          {!isAssistant && (
            <Card>
              <CardHeader title="Team members" subtitle={`${data.team.length} direct`} actions={<Link to="/network" className="text-xs font-medium text-navy-700 hover:underline">View network</Link>} />
              {data.team.length === 0 ? (
                <EmptyState title="No team yet" description="Share your referral code to grow your team." />
              ) : (
                <ul className="divide-y divide-line">
                  {data.team.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm">
                      <span className="flex items-center gap-2">
                        {m.fullName} {m.role === 'ASSISTANT' ? <Badge dot={false}>Asst.</Badge> : <LevelBadge level={m.level} />}
                      </span>
                      <span className="tabular-nums text-ink-2">{formatINRCompact(m.sales)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <Card>
            <CardHeader title="Recent customers" actions={<Link to="/customers" className="text-xs font-medium text-navy-700 hover:underline">All</Link>} />
            {data.recentCustomers.length === 0 ? (
              <EmptyState title="No customers yet" />
            ) : (
              <ul className="divide-y divide-line">
                {data.recentCustomers.map((cu) => (
                  <li key={cu.id}>
                    <Link to={`/customers/${cu.id}`} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm hover:bg-slate-50">
                      <span>
                        <span className="block font-medium">{cu.fullName}</span>
                        <span className="text-xs text-ink-3">{formatDate(cu.registeredAt)}</span>
                      </span>
                      <StatusBadge status={cu.kycStatus} label={`KYC ${cu.kycStatus.toLowerCase()}`} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <CustomerFormModal open={customer} onClose={() => setCustomer(false)} />
      <BookingFormModal open={booking} onClose={() => setBooking(false)} />
    </>
  );
}
