import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { CountUp } from '@rems/ui/components/common/CountUp';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BellRing,
  Building2,
  CalendarClock,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  ClipboardPlus,
  HandCoins,
  Hourglass,
  Receipt,
  RefreshCw,
  Undo2,
  UserPlus,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import {
  humanize,
  LIMIT_INFO,
  type BillingOverview,
  type CompanyDashboardDto,
  type EmiDashboardDto,
  type FinanceDashboardDto,
  type PropertyStatus,
} from '@rems/shared-types';
import { limitsNeedingAttention, UsageBars } from '@rems/ui/features/UsageBars';
import { Button } from '@rems/ui/components/ui/button';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { Sparkline } from '@rems/ui/components/common/Sparkline';
import { PersonCell } from '@rems/ui/components/layout/BrandMark';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { BrokerDashboard } from '@/features/portal/BrokerDashboard';
import { CustomerPortal } from '@/features/portal/CustomerPortal';
import { RemindButton, useCanRemind } from '@/features/finance/Reminders';
import { EmiTab } from './EmiTab';
import { compactINR, formatINR } from '@rems/utils/format';
import { cn, formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

// Property status colours (semantic, each shown with its label and count).
const STATUS_COLORS: Record<Exclude<PropertyStatus, 'CANCELLED'>, string> = {
  AVAILABLE: '#059669',
  RESERVED: '#d97706',
  BOOKED: '#2563eb',
  // Same as the plot and tower views (dark slate = sold).
  SOLD: '#334155',
  BLOCKED: '#94a3b8',
};
// Chart pair validated for colour-blind separation (bars also differ by position).
const BOOKED = '#2563eb';
const COLLECTED = '#059669';

export function DashboardPage() {
  const { can } = useAuth();
  if (can('self:customer')) return <CustomerPortal />;
  if (can('self:broker')) return <BrokerDashboard />;
  if (!can('dashboard:view')) return <SimpleWelcome />;
  return <CompanyDashboard />;
}

const todayLong = () => new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function SimpleWelcome() {
  const { me } = useAuth();
  return <PageHeader eyebrow={todayLong()} title={`Welcome, ${me?.user.fullName.split(' ')[0] ?? ''}`} description="Everything you can use is in the menu on the left." />;
}

function HeaderActions() {
  const { can } = useAuth();
  return (
    <>
      {can('customers:create') && (
        <Link to="/customers">
          <Button variant="outline">
            <UserPlus /> Customers
          </Button>
        </Link>
      )}
      {can('bookings:manage') && (
        <Link to="/bookings/new">
          <Button>
            <ClipboardPlus /> New booking
          </Button>
        </Link>
      )}
    </>
  );
}

type Tab = 'overview' | 'emis' | 'inventory';

/** "Updated 3:42 pm" with a refresh button; data also refreshes every minute and when you come back to the tab. */
function SyncStatus({ updatedAt, fetching, onRefresh }: { updatedAt: number; fetching: boolean; onRefresh: () => void }) {
  return (
    <span className="mr-1 inline-flex items-center gap-1.5 text-xs text-slate-600">
      <span className={cn('size-1.5 rounded-full', fetching ? 'animate-pulse bg-blue-500' : 'bg-emerald-500')} />
      {fetching ? 'Updating…' : updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''}
      <Button variant="ghost" size="icon" className="size-7" onClick={onRefresh} disabled={fetching} aria-label="Refresh dashboard" title="Refresh">
        <RefreshCw className={cn('size-3.5', fetching && 'animate-spin')} />
      </Button>
    </span>
  );
}

function CompanyDashboard() {
  const { me, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const canEmis = can('installments:read');
  const tab: Tab = params.get('tab') === 'emis' && canEmis ? 'emis' : params.get('tab') === 'inventory' ? 'inventory' : 'overview';
  const setTab = (t: Tab) => setParams(t === 'overview' ? {} : { tab: t }, { replace: true });
  const live = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const;
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<CompanyDashboardDto>('/reports/dashboard'), ...live });
  const emis = useQuery({ queryKey: ['emis'], queryFn: () => api.get<EmiDashboardDto>('/reports/emis'), enabled: canEmis, ...live });
  const updatedAt = Math.max(q.dataUpdatedAt, emis.dataUpdatedAt);
  const overdue = emis.data?.overdue.count ?? 0;

  const tabs: { key: Tab; label: string; badge?: number; show: boolean }[] = [
    { key: 'overview', label: 'Overview', show: true },
    { key: 'emis', label: 'EMIs', badge: overdue, show: canEmis },
    { key: 'inventory', label: 'Inventory', show: true },
  ];

  return (
    <>
      <PageHeader
        eyebrow={todayLong()}
        title="Dashboard"
        description={me?.company?.name}
        actions={
          <>
            <SyncStatus updatedAt={updatedAt} fetching={q.isFetching || emis.isFetching} onRefresh={() => void (q.refetch(), canEmis && emis.refetch())} />
            <HeaderActions />
          </>
        }
      />
      <nav className="-mt-2 mb-6 flex gap-6 border-b border-border" aria-label="Dashboard sections">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              aria-current={tab === t.key ? 'page' : undefined}
              className={cn(
                '-mb-px inline-flex items-center gap-2 border-b-2 px-0.5 pb-3 text-sm font-medium transition-colors',
                tab === t.key ? 'border-primary text-slate-900' : 'border-transparent text-slate-600 hover:text-slate-800',
              )}
            >
              {t.label}
              {!!t.badge && <span className="rounded-full bg-red-100 px-1.5 text-[0.7rem] font-semibold text-red-700">{t.badge}</span>}
            </button>
          ))}
      </nav>
      {q.isLoading || (tab === 'emis' && emis.isLoading) ? (
        <Card>
          <LoadingSkeleton rows={8} />
        </Card>
      ) : q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : tab === 'emis' ? (
        emis.isError ? (
          <Card>
            <ErrorState error={emis.error} onRetry={() => emis.refetch()} />
          </Card>
        ) : (
          <EmiTab d={emis.data!} />
        )
      ) : tab === 'inventory' ? (
        <Inventory d={q.data!} />
      ) : (
        <div className="space-y-6">
          {q.data!.finance ? <Finance f={q.data!.finance} emis={emis.data} onOpenEmis={canEmis ? () => setTab('emis') : undefined} /> : <Inventory d={q.data!} />}
          <PlanUsage />
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ finance

const KPI_TONES = {
  blue: { chip: 'bg-blue-50 text-blue-600 ring-blue-100', color: '#2563eb', bar: 'bg-blue-500', accent: 'from-blue-500 to-sky-400' },
  green: { chip: 'bg-emerald-50 text-emerald-600 ring-emerald-100', color: '#059669', bar: 'bg-emerald-500', accent: 'from-emerald-500 to-teal-400' },
  amber: { chip: 'bg-amber-50 text-amber-600 ring-amber-100', color: '#d97706', bar: 'bg-amber-500', accent: 'from-amber-500 to-orange-400' },
  red: { chip: 'bg-red-50 text-red-600 ring-red-100', color: '#dc2626', bar: 'bg-red-500', accent: 'from-red-500 to-rose-400' },
  violet: { chip: 'bg-violet-50 text-violet-600 ring-violet-100', color: '#7c3aed', bar: 'bg-violet-500', accent: 'from-violet-500 to-indigo-400' },
} as const;

/** Stagger helper: style={stagger(2)} → this element animates in 2 steps later. */
const stagger = (i: number, step = 70) => ({ '--d': `${i * step}ms` }) as CSSProperties;

/** Headline number card: icon, value, one line of context and a trend line or progress bar. */
function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  tone,
  trend,
  progress,
  valueTone,
  index = 0,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  icon: LucideIcon;
  tone: keyof typeof KPI_TONES;
  trend?: number[];
  /** 0–100 */
  progress?: number;
  valueTone?: string;
  /** Position in the row, for the staggered entrance. */
  index?: number;
}) {
  const t = KPI_TONES[tone];
  return (
    <Card
      className="ui-enter group relative flex min-w-0 flex-col overflow-hidden p-4 transition duration-300 hover:-translate-y-1 hover:shadow-lift"
      style={stagger(index, 80)}
    >
      {/* Accent strip that brightens on hover */}
      <span className={cn('absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r opacity-70 transition-opacity group-hover:opacity-100', t.accent)} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <p className="min-h-[2.5em] text-[0.82rem] font-medium leading-tight text-slate-600">{label}</p>
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg ring-1 transition duration-300 group-hover:-rotate-6 group-hover:scale-110', t.chip)}>
          <Icon className="size-4" />
        </span>
      </div>
      <p className={cn('tabular mt-1 truncate text-2xl font-semibold tracking-tight', valueTone ?? 'text-slate-900')}>
        <CountUp value={value} />
      </p>
      {sub && <div className="mt-0.5 truncate text-xs text-slate-600">{sub}</div>}
      <div className="mt-auto pt-3">
        {trend ? (
          <Sparkline values={trend} color={t.color} className="h-8 w-full" />
        ) : progress !== undefined ? (
          <div className="flex h-8 items-end">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div className={cn('ui-grow-x h-full rounded-full bg-gradient-to-r', t.accent)} style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
            </div>
          </div>
        ) : (
          <div className="h-8" />
        )}
      </div>
    </Card>
  );
}

/** Ring showing a percentage (white on the dark banner); fills up when it appears. */
function Ring({ pct }: { pct: number }) {
  const p = Math.min(100, Math.max(0, pct));
  return (
    <svg viewBox="0 0 76 76" className="size-20 -rotate-90" aria-hidden>
      <defs>
        <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <circle cx="38" cy="38" r="30" fill="none" stroke="rgb(255 255 255 / 0.12)" strokeWidth="7" />
      <circle
        className="ui-ring"
        cx="38"
        cy="38"
        r="30"
        fill="none"
        stroke="url(#ring-grad)"
        strokeWidth="7"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${p} 100`}
        style={{ '--pct': p } as CSSProperties}
      />
    </svg>
  );
}

/** Live clock for the banner (updates every 30 s). */
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return <>{now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</>;
}

/** Greeting banner at the top of the overview. */
function WelcomeBanner({ f, emis, onOpenEmis }: { f: FinanceDashboardDto; emis?: EmiDashboardDto; onOpenEmis?: () => void }) {
  const { me } = useAuth();
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const thisMonth = f.monthly[f.monthly.length - 1]!;
  const monthDue = emis ? Number(emis.thisMonth.due) : 0;
  const pct = emis && monthDue > 0 ? Math.round((Number(emis.thisMonth.paid) / monthDue) * 100) : null;
  const overdue = f.overdue.installments;
  return (
    <div className="ui-enter ui-shimmer brand-gradient relative overflow-hidden rounded-2xl px-6 py-6 text-white shadow-lift sm:px-8">
      <div className="ui-aurora pointer-events-none absolute -right-16 -top-24 size-72 rounded-full bg-blue-500/25 blur-3xl" aria-hidden />
      <div className="ui-aurora pointer-events-none absolute -bottom-24 left-1/3 size-64 rounded-full bg-emerald-400/15 blur-3xl [animation-delay:-6s]" aria-hidden />
      <div className="ui-aurora pointer-events-none absolute -left-20 top-0 size-56 rounded-full bg-indigo-500/20 blur-3xl [animation-delay:-11s]" aria-hidden />
      <div className="relative flex flex-wrap items-center justify-between gap-6">
        <div className="min-w-0 max-w-xl">
          <p className="flex items-center gap-2 text-sm text-blue-200/90">
            {hello}, {me?.user.fullName.split(' ')[0]}
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[0.7rem] text-slate-200">
              <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" /> <Clock />
            </span>
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
            <CountUp value={compactINR(thisMonth.collected)} /> collected this month
          </h2>
          <p className="mt-2 text-sm text-slate-300">
            {thisMonth.bookings} new booking{thisMonth.bookings === 1 ? '' : 's'} this month ·{' '}
            {overdue ? (
              <span className="font-medium text-red-300">
                {overdue} EMI{overdue === 1 ? '' : 's'} overdue ({compactINR(f.overdue.amount)})
              </span>
            ) : (
              <span className="text-emerald-300">no EMIs overdue</span>
            )}
          </p>
          {onOpenEmis && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" className="bg-white text-slate-900 shadow-none hover:bg-slate-100" onClick={onOpenEmis}>
                <CalendarClock /> Open EMIs
              </Button>
              <Link to="/payments">
                <Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white">
                  <Wallet /> Payments
                </Button>
              </Link>
            </div>
          )}
        </div>
        {pct !== null && (
          <div className="flex items-center gap-4 rounded-xl bg-white/[0.06] px-5 py-4 ring-1 ring-white/10 backdrop-blur-sm transition hover:bg-white/[0.09]">
            <div className="relative">
              <Ring pct={pct} />
              <span className="absolute inset-0 flex items-center justify-center text-base font-semibold">
                <CountUp value={`${pct}%`} duration={1600} />
              </span>
            </div>
            <div className="text-sm">
              <p className="font-medium">This month's EMIs</p>
              <p className="text-slate-300">
                {compactINR(emis!.thisMonth.paid)} of {compactINR(emis!.thisMonth.due)}
              </p>
              <p className="text-xs text-slate-400">
                {emis!.thisMonth.paidCount} of {emis!.thisMonth.count} paid
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Colourful shortcuts to the most used screens (only those the user may open). */
function QuickActions() {
  const { can } = useAuth();
  const actions: { to: string; label: string; hint: string; icon: LucideIcon; tone: string; show: boolean }[] = [
    { to: '/bookings/new', label: 'New booking', hint: 'Reserve a plot or flat', icon: ClipboardPlus, tone: 'from-blue-500 to-indigo-500', show: can('bookings:manage') },
    { to: '/customers', label: 'Customers', hint: 'Register or find a buyer', icon: UserPlus, tone: 'from-emerald-500 to-teal-500', show: can('customers:read') || can('customers:create') },
    { to: '/payments', label: 'Payments', hint: 'Verify and receipt', icon: Wallet, tone: 'from-sky-500 to-cyan-500', show: can('transactions:read') },
    { to: '/buildings', label: 'Buildings', hint: 'Tower & floor view', icon: Building2, tone: 'from-violet-500 to-fuchsia-500', show: can('inventory:read') },
    { to: '/expenses', label: 'Expenses', hint: 'Record a cost', icon: Receipt, tone: 'from-amber-500 to-orange-500', show: can('expenses:read') },
    { to: '/reports', label: 'Reports', hint: 'Sales, dues, cash', icon: BarChart3, tone: 'from-rose-500 to-pink-500', show: can('reports:read') || can('reports:financial') },
  ];
  const shown = actions.filter((a) => a.show);
  if (!shown.length) return null;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {shown.map((a, i) => (
        <Link
          key={a.to}
          to={a.to}
          style={stagger(i + 1, 60)}
          className="ui-enter group flex items-center gap-3 rounded-xl border border-border bg-surface p-3 shadow-card transition duration-300 hover:-translate-y-0.5 hover:border-transparent hover:shadow-lift xl:flex-col xl:items-start xl:gap-2.5 xl:p-4"
        >
          <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm transition duration-300 group-hover:scale-110 group-hover:rotate-3', a.tone)}>
            <a.icon className="size-[1.1rem]" />
          </span>
          <span className="min-w-0 xl:w-full">
            <span className="block truncate text-sm font-semibold text-slate-900">{a.label}</span>
            <span className="block truncate text-xs text-slate-600">{a.hint}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function Change({ now, before }: { now: number; before: number }) {
  if (before <= 0) return <span>No collections last month</span>;
  const pct = Math.round(((now - before) / before) * 100);
  const up = pct >= 0;
  return (
    <span className={cn('inline-flex items-center gap-0.5 font-medium', up ? 'text-emerald-700' : 'text-red-700')}>
      {up ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
      {Math.abs(pct)}% <span className="font-normal text-slate-600">vs last month</span>
    </span>
  );
}

function Finance({ f, emis, onOpenEmis }: { f: FinanceDashboardDto; emis?: EmiDashboardDto; onOpenEmis?: () => void }) {
  const canRemind = useCanRemind();
  const months = f.monthly;
  const thisMonth = months[months.length - 1]!;
  const lastMonth = months[months.length - 2];
  const sold = Number(f.bookings.confirmedValue);
  const collectedPct = sold > 0 ? Math.min(100, Math.round((Number(f.collected) / sold) * 100)) : 0;
  const chart = months.map((m) => ({
    month: new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }),
    booked: Number(m.bookingValue),
    collected: Number(m.collected),
  }));
  const commissionToApprove = Number(f.commission.pending);
  const today = new Date().toISOString().slice(0, 10);

  const attention: { to: string; icon: typeof AlertTriangle; label: string; value: string; detail: string; tone: string; show: boolean }[] = [
    {
      to: '/installments',
      icon: AlertTriangle,
      label: 'Overdue installments',
      value: compactINR(f.overdue.amount),
      detail: `${f.overdue.installments} installment${f.overdue.installments === 1 ? '' : 's'} · ${f.overdue.customers} customer${f.overdue.customers === 1 ? '' : 's'}`,
      tone: 'bg-red-50 text-red-600',
      show: f.overdue.installments > 0,
    },
    {
      to: '/payments',
      icon: Hourglass,
      label: 'Payments to verify',
      value: compactINR(f.pendingVerification.amount),
      detail: `${f.pendingVerification.count} payment${f.pendingVerification.count === 1 ? '' : 's'} not yet counted`,
      tone: 'bg-amber-50 text-amber-600',
      show: f.pendingVerification.count > 0,
    },
    {
      to: '/refunds',
      icon: Undo2,
      label: 'Refunds to pay',
      value: compactINR(f.refundsPending),
      detail: 'Approved cancellations',
      tone: 'bg-slate-100 text-slate-600',
      show: Number(f.refundsPending) > 0,
    },
    {
      to: '/commissions',
      icon: HandCoins,
      label: 'Commission to approve',
      value: compactINR(commissionToApprove),
      detail: 'Pending approval',
      tone: 'bg-violet-50 text-violet-600',
      show: commissionToApprove > 0,
    },
  ];
  const open = attention.filter((a) => a.show);

  return (
    <>
      <WelcomeBanner f={f} emis={emis} onOpenEmis={onOpenEmis} />
      <QuickActions />

      {/* Headline numbers */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Kpi
          index={0}
          label="Collected this month"
          icon={Wallet}
          tone="blue"
          value={compactINR(thisMonth.collected)}
          sub={<Change now={Number(thisMonth.collected)} before={Number(lastMonth?.collected ?? 0)} />}
          trend={months.map((m) => Number(m.collected))}
        />
        <Kpi
          index={1}
          label="Collected to date"
          icon={CircleCheck}
          tone="green"
          value={compactINR(f.collected)}
          sub={`${collectedPct}% of ${compactINR(f.bookings.confirmedValue)} sold`}
          progress={collectedPct}
          valueTone="text-emerald-700"
        />
        <Kpi index={2} label="Outstanding" icon={Hourglass} tone="amber" value={compactINR(f.outstanding)} sub="Still to be collected" progress={100 - collectedPct} />
        <Kpi
          index={3}
          label="Overdue"
          icon={AlertTriangle}
          tone="red"
          value={compactINR(f.overdue.amount)}
          sub={f.overdue.installments ? `${f.overdue.installments} EMIs · ${f.overdue.customers} customers` : 'Nothing overdue'}
          valueTone={f.overdue.installments ? 'text-red-700' : undefined}
          progress={Number(f.outstanding) > 0 ? (Number(f.overdue.amount) / Number(f.outstanding)) * 100 : 0}
        />
        <Kpi
          index={4}
          label="Bookings this month"
          icon={ClipboardList}
          tone="violet"
          value={String(thisMonth.bookings)}
          sub={`${f.bookings.confirmed} confirmed · ${f.bookings.pending} pending`}
          trend={months.map((m) => m.bookings)}
        />
      </div>

      {/* Chart + needs attention */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="ui-enter lg:col-span-2" style={stagger(5, 80)}>
          <CardHeader>
            <CardTitle>Sales &amp; collections</CardTitle>
            <CardDescription>Last 12 months · value of new bookings vs verified money received</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} barGap={2} margin={{ left: 0, right: 8 }}>
                <defs>
                  <linearGradient id="bar-booked" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#60a5fa" />
                    <stop offset="100%" stopColor={BOOKED} />
                  </linearGradient>
                  <linearGradient id="bar-collected" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" />
                    <stop offset="100%" stopColor={COLLECTED} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--color-slate-200)" strokeDasharray="3 4" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--color-slate-500)' }} tickLine={false} axisLine={false} />
                <YAxis
                  tickFormatter={(v: number) => compactINR(v).replace('₹', '')}
                  tick={{ fontSize: 11, fill: 'var(--color-slate-500)' }}
                  tickLine={false}
                  axisLine={false}
                  width={64}
                />
                <Tooltip
                  formatter={(v) => formatINR(Number(v), { decimals: false })}
                  cursor={{ fill: 'var(--color-slate-100)', radius: 6 }}
                  contentStyle={{ borderRadius: 10, borderColor: 'var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-foreground)', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                <Bar dataKey="booked" name="Booking value" fill="url(#bar-booked)" radius={[5, 5, 0, 0]} maxBarSize={18} animationDuration={1200} animationBegin={300} />
                <Bar dataKey="collected" name="Collected" fill="url(#bar-collected)" radius={[5, 5, 0, 0]} maxBarSize={18} animationDuration={1200} animationBegin={500} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card className="ui-enter flex flex-col" style={stagger(6, 80)}>
          <CardHeader>
            <CardTitle>Needs attention</CardTitle>
            <CardDescription>{open.length ? 'Things waiting for someone in your team.' : 'You are all caught up.'}</CardDescription>
          </CardHeader>
          <div className="flex-1 divide-y divide-slate-100">
            {open.map((a, i) => (
              <Link key={a.label} to={a.to} className="ui-enter group flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50" style={stagger(i + 8, 80)}>
                <span
                  className={cn('flex size-8 shrink-0 items-center justify-center rounded-md transition group-hover:scale-110', a.tone, a.icon === AlertTriangle && 'ui-pulse')}
                >
                  <a.icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-slate-900">{a.label}</span>
                  <span className="block truncate text-xs text-slate-600">{a.detail}</span>
                </span>
                <span className="tabular text-sm font-semibold text-slate-900">{a.value}</span>
                <ChevronRight className="size-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500" />
              </Link>
            ))}
            {open.length === 0 && <p className="px-5 py-6 text-sm text-slate-600">No overdue money, payments to verify, refunds or commission waiting.</p>}
          </div>
          <Link to="/installments" className="flex items-center gap-2 border-t border-border px-5 py-3 text-xs text-slate-600 hover:text-slate-700">
            <BellRing className="size-3.5" /> {f.remindersLast7Days} payment reminder{f.remindersLast7Days === 1 ? '' : 's'} sent in the last 7 days
          </Link>
        </Card>
      </div>

      {/* EMIs due (preview – the EMIs tab has the full list) */}
      <Card className="ui-enter" style={stagger(8, 80)}>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>EMIs due</CardTitle>
            <CardDescription>Overdue first, then the next 30 days</CardDescription>
          </div>
          {onOpenEmis ? (
            <button type="button" onClick={onOpenEmis} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
              Open EMIs <ArrowRight className="size-3.5" />
            </button>
          ) : (
            <Link to="/installments" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
              All EMIs <ArrowRight className="size-3.5" />
            </Link>
          )}
        </CardHeader>
        {f.upcomingInstallments.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-600">Nothing due in the next 30 days.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th>Booking / EMI</Th>
                <Th>Due date</Th>
                <Th className="text-right">Amount due</Th>
                <Th>Status</Th>
                {canRemind && <Th />}
              </tr>
            </thead>
            <tbody>
              {f.upcomingInstallments.slice(0, 5).map((i) => (
                <tr key={i.id}>
                  <Td>
                    {i.customerId ? (
                      <Link to={`/customers/${i.customerId}/statement`} className="hover:[&_span]:text-primary" title="Open statement">
                        <PersonCell name={i.customerName ?? ''} size="sm" />
                      </Link>
                    ) : (
                      <PersonCell name={i.customerName ?? ''} size="sm" />
                    )}
                  </Td>
                  <Td>
                    <Link to={`/bookings/${i.bookingId}`} className="text-primary hover:underline">
                      {i.bookingNumber}
                    </Link>
                    <span className="text-xs text-slate-600"> · #{i.installmentNumber}</span>
                  </Td>
                  <Td className={cn(i.dueDate < today && 'font-medium text-red-700')}>{formatDate(i.dueDate)}</Td>
                  <Td className="text-right font-semibold text-slate-900">{formatINR(i.outstanding)}</Td>
                  <Td>
                    <StatusBadge status={i.status} />
                  </Td>
                  {canRemind && <Td className="text-right">{i.bookingStatus === 'CONFIRMED' && <RemindButton installmentId={i.id} />}</Td>}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {/* Recent activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent payments</CardTitle>
            <Link to="/payments" className="text-sm text-primary hover:underline">
              View all
            </Link>
          </CardHeader>
          <div className="divide-y divide-slate-100">
            {f.recentPayments.map((t, i) => (
              <Link
                key={t.id}
                to={`/bookings/${t.bookingId}`}
                className="ui-enter flex items-center justify-between gap-3 px-5 py-3 text-sm transition hover:bg-slate-50 hover:pl-6"
                style={stagger(i + 9, 60)}
              >
                <PersonCell
                  name={t.customerName}
                  sub={`${t.transactionNumber} · ${formatDate(t.paymentDate)} · ${t.paymentMethod === 'UPI' ? 'UPI' : humanize(t.paymentMethod)}`}
                />
                <span className="flex shrink-0 items-center gap-3">
                  <span className="tabular font-semibold text-slate-900">{formatINR(t.amount, { decimals: false })}</span>
                  <StatusBadge status={t.status} />
                </span>
              </Link>
            ))}
            {f.recentPayments.length === 0 && <p className="px-5 py-6 text-sm text-slate-600">No payments yet.</p>}
          </div>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent bookings</CardTitle>
            <Link to="/bookings" className="text-sm text-primary hover:underline">
              View all
            </Link>
          </CardHeader>
          <div className="divide-y divide-slate-100">
            {f.recentBookings.map((b, i) => (
              <Link
                key={b.id}
                to={`/bookings/${b.id}`}
                className="ui-enter flex items-center justify-between gap-3 px-5 py-3 text-sm transition hover:bg-slate-50 hover:pl-6"
                style={stagger(i + 9, 60)}
              >
                <PersonCell name={b.customer.fullName} sub={`${b.bookingNumber} · ${b.project.projectName} / ${b.property.propertyCode}`} />
                <span className="flex shrink-0 items-center gap-3">
                  <span className="tabular font-semibold text-slate-900">{compactINR(b.agreedPrice)}</span>
                  <StatusBadge status={b.status} />
                </span>
              </Link>
            ))}
            {f.recentBookings.length === 0 && <p className="px-5 py-6 text-sm text-slate-600">No bookings yet.</p>}
          </div>
        </Card>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ inventory

function Inventory({ d }: { d: CompanyDashboardDto }) {
  const statuses = (Object.keys(STATUS_COLORS) as (keyof typeof STATUS_COLORS)[]).map((s) => ({ s, n: d.byStatus[s] ?? 0 }));
  const total = statuses.reduce((a, x) => a + x.n, 0);
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="ui-enter lg:col-span-2">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Inventory</CardTitle>
            <CardDescription>
              {d.totals.properties} properties across {d.totals.projects} project{d.totals.projects === 1 ? '' : 's'} · {compactINR(d.totals.totalPropertyValue)} total ·{' '}
              {compactINR(d.totals.availableValue)} still available
            </CardDescription>
          </div>
          <Link to="/inventory" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
            Properties <ArrowRight className="size-3.5" />
          </Link>
        </CardHeader>
        <CardContent className="space-y-3 border-b border-border">
          <div className="ui-grow-x flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label="Properties by status">
            {total > 0 && statuses.map(({ s, n }) => n > 0 && <div key={s} style={{ width: `${(n / total) * 100}%`, background: STATUS_COLORS[s] }} title={`${humanize(s)}: ${n}`} />)}
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
            {statuses.map(({ s, n }) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: STATUS_COLORS[s] }} />
                {humanize(s)} <span className="font-semibold text-slate-900">{n}</span>
              </span>
            ))}
          </div>
        </CardContent>
        {d.projects.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-600">Add a project to see its inventory.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Project</Th>
                <Th className="text-right">Properties</Th>
                <Th className="text-right">Available</Th>
                <Th className="text-right">Reserved</Th>
                <Th className="text-right">Booked</Th>
                <Th className="text-right">Sold</Th>
                <Th className="text-right">Value</Th>
              </tr>
            </thead>
            <tbody>
              {d.projects.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <Link to={`/projects/${p.id}`} className="font-medium text-slate-900 hover:text-primary hover:underline">
                      {p.projectName}
                    </Link>
                  </Td>
                  <Td className="text-right">{p.total}</Td>
                  <Td className="text-right font-medium text-emerald-700">{p.available}</Td>
                  <Td className="text-right">{p.reserved}</Td>
                  <Td className="text-right">{p.booked}</Td>
                  <Td className="text-right">{p.sold}</Td>
                  <Td className="text-right font-medium text-slate-900">{compactINR(p.value)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <div className="space-y-6">
        {d.finance && d.finance.topBrokers.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Top brokers</CardTitle>
              <CardDescription>By verified collections</CardDescription>
            </CardHeader>
            <div className="divide-y divide-slate-100">
              {d.finance.topBrokers.map((b, i) => (
                <Link key={b.id} to={`/brokers/${b.id}`} className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm hover:bg-slate-50">
                  <span className="min-w-0 truncate">
                    <span className="mr-2 text-slate-400">{i + 1}</span>
                    <span className="font-medium text-slate-900">{b.fullName}</span>
                    <span className="text-xs text-slate-600"> · {b.bookings} booking{b.bookings === 1 ? '' : 's'}</span>
                  </span>
                  <span className="tabular font-semibold text-slate-900">{compactINR(b.collected)}</span>
                </Link>
              ))}
            </div>
          </Card>
        )}
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>Recent customers</CardTitle>
              <CardDescription>
                {d.totals.customers} customers · {d.totals.owners} with ownership
              </CardDescription>
            </div>
            <Link to="/customers" className="text-sm text-primary hover:underline">
              View all
            </Link>
          </CardHeader>
          <div className="divide-y divide-slate-100">
            {d.recentCustomers.map((c) => (
              <Link key={c.id} to={`/customers/${c.id}`} className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-slate-50">
                <PersonCell name={c.fullName} size="sm" />
                <span className="shrink-0 text-xs text-slate-600">{c.customerCode}</span>
              </Link>
            ))}
            {d.recentCustomers.length === 0 && <p className="px-5 py-6 text-sm text-slate-600">No customers yet.</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ plan usage

/** Plan usage for whoever manages the subscription (the owner by default). */
function PlanUsage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingOverview>('/subscriptions'), enabled: can('subscription:manage') });
  if (!can('subscription:manage') || !q.data) return null;
  const u = q.data.usage;
  const tight = limitsNeedingAttention(u);
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Plan usage{u.planName ? ` · ${u.planName}` : ''}</CardTitle>
          <CardDescription>
            {tight.length ? `Close to the limit for ${tight.map((k) => LIMIT_INFO[k].label.toLowerCase()).join(', ')}.` : 'How much of your plan you are using.'}
          </CardDescription>
        </div>
        <Link to="/billing">
          <Button variant={tight.length ? 'default' : 'outline'} size="sm">
            See upgrade options <ArrowRight />
          </Button>
        </Link>
      </CardHeader>
      <CardContent className="grid gap-x-10 md:grid-cols-3">
        <UsageBars usage={u} keys={['projects', 'admins']} />
        <UsageBars usage={u} keys={['brokers', 'customers']} />
        <UsageBars usage={u} keys={['properties', 'storageMb']} />
      </CardContent>
    </Card>
  );
}
