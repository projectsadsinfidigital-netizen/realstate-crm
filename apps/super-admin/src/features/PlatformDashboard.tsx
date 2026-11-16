import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Building2, CalendarClock, CheckCircle2, IndianRupee, PauseCircle, Repeat, TrendingUp } from 'lucide-react';
import type { PlatformDashboardDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader } from '@rems/ui/components/common';
import { StatCard } from '@rems/ui/components/common/feedback';
import { Card } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { compactINR } from '@rems/utils/format';
import { api } from '@rems/ui/services/api';

export function PlatformDashboard() {
  const { can } = useAuth();
  const q = useQuery({
    queryKey: ['platform-dashboard'],
    queryFn: () => api.get<PlatformDashboardDto>('/platform/dashboard'),
    enabled: can('platform:reports:read'),
  });
  return (
    <>
      <PageHeader title="Platform dashboard" description="Companies, subscriptions and revenue across the platform." />
      {q.isLoading ? (
        <Card>
          <LoadingSkeleton rows={5} />
        </Card>
      ) : q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : q.data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Companies" value={q.data.companies.total} sub={`${q.data.companies.active} active`} icon={Building2} tone="blue" />
          <StatCard label="On trial" value={q.data.companies.trial} icon={CalendarClock} tone="violet" />
          <StatCard label="Suspended" value={q.data.companies.suspended} icon={PauseCircle} tone="rose" />
          <StatCard label="Active subscriptions" value={q.data.subscriptions.active} sub={`${q.data.subscriptions.pastDue} in grace · ${q.data.subscriptions.expired} expired`} icon={CheckCircle2} tone="green" />
          <StatCard label="MRR" value={compactINR(q.data.mrr)} sub="Monthly recurring revenue (excl. GST)" icon={TrendingUp} tone="blue" />
          <StatCard label="ARR" value={compactINR(q.data.arr)} sub="MRR × 12" icon={Repeat} tone="slate" />
          <StatCard label="Collected" value={compactINR(q.data.collected)} sub={`${q.data.subscriptions.monthly} monthly · ${q.data.subscriptions.annual} annual`} icon={IndianRupee} tone="green" />
          <StatCard label="Failed payments" value={q.data.failedPayments} icon={AlertTriangle} tone="amber" />
        </div>
      ) : null}
    </>
  );
}
