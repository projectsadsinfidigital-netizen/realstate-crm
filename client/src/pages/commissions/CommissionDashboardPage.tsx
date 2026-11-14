import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BadgeCheck, CalendarClock, HandCoins, SlidersHorizontal, Wallet } from 'lucide-react';
import { COMMISSION_BASE_LABELS, humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useApi } from '@/hooks/useApi';
import { formatINR, formatINRCompact, pctUnitsToString } from '@/lib/money';
import { formatDate } from '@/lib/format';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { ButtonLink } from '@/components/ui/Button';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { ErrorState, PageLoader } from '@/components/ui/States';
import { axisProps, CHART, ChartTooltip, compactMoneyTick, Legend, monthLabel } from '@/components/charts';

export default function CommissionDashboardPage() {
  const { data, error, reload } = useApi(() => api.commissions.commissionDashboard(), []);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { summary: s, config } = data;
  return (
    <>
      <PageHeader
        title="Commission Management"
        subtitle="Generated from verified payments by the versioned commission engine."
        crumbs={[{ label: 'Sales & Finance' }, { label: 'Commission' }]}
        actions={
          <>
            <ButtonLink to="/commissions/config" icon={<SlidersHorizontal className="size-4" />}>
              Configure rules
            </ButtonLink>
            <ButtonLink to="/commissions/ledger" variant="primary" icon={<Wallet className="size-4" />}>
              Open ledger
            </ButtonLink>
          </>
        }
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total commission generated" value={formatINRCompact(s.generated)} hint={`${formatINRCompact(-s.reversals)} reversed`} icon={<HandCoins className="size-5" />} />
        <StatCard label="Pending approval" value={formatINRCompact(s.pending)} hint={`${s.pendingCount} record(s)`} icon={<CalendarClock className="size-5" />} tone="orange" to="/commissions/ledger?approval=PENDING" />
        <StatCard label="Approved, awaiting payout" value={formatINRCompact(s.approvedUnpaid)} icon={<BadgeCheck className="size-5" />} tone="blue" to="/commissions/ledger?approval=APPROVED&payment=UNPAID" />
        <StatCard label="Paid commission" value={formatINRCompact(s.paid)} icon={<Wallet className="size-5" />} tone="green" to="/commissions/ledger?payment=PAID" />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Generated vs paid" subtitle="Last 12 months" actions={<Legend items={[{ label: 'Generated', color: CHART.primary }, { label: 'Paid', color: CHART.secondary }]} />} />
          <CardBody>
            <div className="h-64">
              <ResponsiveContainer>
                <BarChart data={data.months} margin={{ left: 4, right: 4, top: 4 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke={CHART.grid} />
                  <XAxis dataKey="key" tickFormatter={monthLabel} {...axisProps} />
                  <YAxis tickFormatter={compactMoneyTick} width={60} {...axisProps} />
                  <Tooltip cursor={{ fill: '#f1f5fa' }} content={<ChartTooltip labelFormatter={(l) => new Date(`${l}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} />} />
                  <Bar dataKey="generated" name="Generated" fill={CHART.primary} radius={[4, 4, 0, 0]} maxBarSize={18} />
                  <Bar dataKey="paid" name="Paid" fill={CHART.secondary} radius={[4, 4, 0, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Active configuration" subtitle={config ? `v${config.version} · since ${formatDate(config.createdAt)}` : 'None'} actions={<Link to="/commissions/config" className="text-xs font-medium text-navy-700 hover:underline">Edit</Link>} />
          {config ? (
            <CardBody className="space-y-4 text-sm">
              <p className="font-medium">{config.name}</p>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-3">
                    <th className="pb-2 font-medium">Level</th>
                    <th className="pb-2 text-right font-medium">Direct</th>
                    <th className="pb-2 text-right font-medium">Upline</th>
                  </tr>
                </thead>
                <tbody>
                  {config.rates.map((r) => (
                    <tr key={r.level} className="border-t border-line">
                      <td className="py-2">
                        <LevelBadge level={r.level} />
                      </td>
                      <td className="py-2 text-right font-semibold tabular-nums">{pctUnitsToString(r.directPctUnits)}%</td>
                      <td className="py-2 text-right tabular-nums">{config.uplineEnabled ? `${pctUnitsToString(r.uplinePctUnits)}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="space-y-1.5 text-xs text-ink-2">
                <li>Base: {COMMISSION_BASE_LABELS[config.base]}</li>
                <li>Upline: {config.uplineEnabled ? `enabled, ${config.uplineDepth} generation(s)` : 'disabled'}</li>
                <li>Approval: {config.approvalRequired ? 'admin approval required' : 'auto-approved'}</li>
                <li>
                  Eligibility: {[config.requireApprovedBooking && 'approved booking', config.requireKycVerified && 'KYC verified', config.requireActiveBroker && 'active broker'].filter(Boolean).join(', ')}
                </li>
              </ul>
            </CardBody>
          ) : (
            <CardBody>No configuration published.</CardBody>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="By beneficiary level" />
          <CardBody className="space-y-3">
            {data.byLevel.map((l) => {
              const max = Math.max(...data.byLevel.map((x) => x.amount), 1);
              return (
                <div key={l.level} className="flex items-center gap-3 text-sm">
                  <LevelBadge level={l.level} />
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-navy-600" style={{ width: `${(l.amount / max) * 100}%` }} />
                  </div>
                  <span className="w-24 text-right font-medium tabular-nums">{formatINRCompact(l.amount)}</span>
                </div>
              );
            })}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="By commission type" />
          <CardBody className="space-y-3">
            {data.byCategory.map((c) => (
              <div key={c.category} className="flex items-center justify-between text-sm">
                <StatusBadge status={c.category} label={humanize(c.category)} />
                <span className={`font-medium tabular-nums ${c.amount < 0 ? 'text-red-700' : ''}`}>{formatINR(c.amount)}</span>
              </div>
            ))}
            <p className="border-t border-line pt-3 text-xs text-ink-3">Reversals are negative entries posted on refunds and cancellations – history is never edited.</p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Top earners" />
          <ul className="divide-y divide-line">
            {data.topEarners.map((e) => (
              <li key={e.id}>
                <Link to={`/brokers/${e.id}?tab=commission`} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm hover:bg-slate-50">
                  <span className="flex items-center gap-2">
                    {e.name} {e.level && <LevelBadge level={e.level} />}
                  </span>
                  <span className="font-medium tabular-nums">{formatINRCompact(e.amount)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
