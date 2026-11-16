import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, IndianRupee, TrendingUp, Users, Wallet } from 'lucide-react';
import type { BrokerDashboardDto, PromotionRuleDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { StatCard, useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@rems/ui/components/ui/primitives';
import { LevelBadge } from '@/features/brokers/BrokersPage';
import { compactINR, formatINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

/** Landing page for brokers: own performance, commission, team and progress to the next level. */
export function BrokerDashboard() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['broker-dashboard'], queryFn: () => api.get<BrokerDashboardDto>('/brokers/me/dashboard') });
  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const { broker: b, metrics: m, commission: c } = d;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(b.referralCode);
      toast.success('Referral code copied.');
    } catch {
      toast.error(new Error('Could not copy – select the code manually.'));
    }
  };

  return (
    <>
      <PageHeader
        title={`Welcome, ${b.fullName}`}
        description={`${b.brokerCode} · level ${b.level.code}${b.upline ? ` · upline ${b.upline.fullName}` : ''}`}
        actions={
          <Button variant="outline" onClick={copy}>
            <Copy /> Referral code <span className="font-mono">{b.referralCode}</span>
          </Button>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="My collections" value={compactINR(m.personalCollected)} sub={`${m.personalBookings} confirmed bookings`} icon={IndianRupee} tone="blue" />
        <StatCard label="Team collections" value={compactINR(m.teamCollected)} sub={`${m.teamSize} in my team · ${m.activeTeamMembers} active`} icon={Users} tone="violet" />
        <StatCard label="Commission pending / approved" value={formatINR(Number(c.pending) + Number(c.approved) + Number(c.payable), { decimals: false })} sub={`${formatINR(c.pending, { decimals: false })} awaiting approval`} icon={Wallet} tone="amber" />
        <StatCard label="Commission paid" value={formatINR(c.paid, { decimals: false })} icon={Wallet} tone="green" />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>My recent bookings</CardTitle>
            <Link to="/bookings" className="text-sm text-primary hover:underline">
              All bookings
            </Link>
          </CardHeader>
          <div className="divide-y divide-border">
            {d.recentBookings.map((x) => (
              <Link key={x.id} to={`/bookings/${x.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm hover:bg-muted/40">
                <span>
                  <span className="font-medium">{x.bookingNumber}</span>
                  <span className="ml-2 text-muted-foreground">
                    {x.property.propertyCode} · {x.customer.fullName}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {formatINR(x.summary.netCollected, { decimals: false })} / {formatINR(x.summary.payable, { decimals: false })}
                  <StatusBadge status={x.status} />
                </span>
              </Link>
            ))}
            {d.recentBookings.length === 0 && <p className="px-5 py-6 text-sm text-muted-foreground">No bookings yet.</p>}
          </div>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="size-4" /> Next level
              </CardTitle>
              <CardDescription>Your figures against the criteria set by the company.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center gap-2">
                Current <LevelBadge code={b.level.code} />
                {d.nextLevel && (
                  <>
                    → <LevelBadge code={d.nextLevel.code} />
                  </>
                )}
              </div>
              {!d.nextLevel ? (
                <p className="text-muted-foreground">You are at the highest level.</p>
              ) : !d.nextLevel.rule ? (
                <p className="text-muted-foreground">The company has not set criteria for {d.nextLevel.code} yet.</p>
              ) : (
                <Progress rule={d.nextLevel.rule} m={m} />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-2 text-sm">
              <Link to="/network" className="block text-primary hover:underline">
                My team →
              </Link>
              <Link to="/commissions" className="block text-primary hover:underline">
                My commission statement →
              </Link>
              <p className="pt-2 text-xs text-muted-foreground">Joined {formatDate(b.joiningDate)}</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function Progress({ rule, m }: { rule: PromotionRuleDto; m: BrokerDashboardDto['metrics'] }) {
  const rows = [
    { label: 'Personal booking value', min: rule.minPersonalBookingValue, have: m.personalBookingValue, money: true },
    { label: 'Personal collected', min: rule.minPersonalCollected, have: m.personalCollected, money: true },
    { label: 'Team bookings', min: rule.minTeamBookings?.toString() ?? null, have: String(m.teamBookings), money: false },
    { label: 'Team collected', min: rule.minTeamCollected, have: m.teamCollected, money: true },
    { label: 'Active team members', min: rule.minActiveTeamMembers?.toString() ?? null, have: String(m.activeTeamMembers), money: false },
  ].filter((r) => r.min !== null);
  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const pct = Math.min(100, (Number(r.have) / Math.max(1, Number(r.min))) * 100);
        const done = Number(r.have) >= Number(r.min);
        const fmt = (v: string) => (r.money ? compactINR(v) : v);
        return (
          <div key={r.label}>
            <div className="mb-1 flex justify-between text-xs">
              <span>{r.label}</span>
              <span className={done ? 'font-medium text-emerald-700' : 'text-muted-foreground'}>
                {done && <Check className="mr-1 inline size-3" />}
                {fmt(r.have)} / {fmt(r.min!)}
              </span>
            </div>
            <div className="h-1.5 rounded bg-muted">
              <div className={`h-1.5 rounded ${done ? 'bg-emerald-500' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
      {!rule.requiresApproval && <p className="text-xs text-muted-foreground">Promotion is automatic once all criteria are met.</p>}
    </div>
  );
}
