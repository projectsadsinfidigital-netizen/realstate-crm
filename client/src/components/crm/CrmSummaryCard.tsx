import { Link } from 'react-router-dom';
import { CalendarClock, MapPinned } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useApi } from '@/hooks/useApi';
import { cn, formatWhen } from '@/lib/format';
import { Card, CardHeader } from '@/components/ui/Card';
import { ButtonLink } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/States';

const FUNNEL_TONE: Record<string, string> = {
  NEW: 'bg-navy-600',
  CONTACTED: 'bg-blue-500',
  SITE_VISIT: 'bg-violet-500',
  NEGOTIATION: 'bg-amber-500',
  WON: 'bg-emerald-500',
};

/** Pipeline funnel + today's follow-ups + next site visits. Used on admin and broker dashboards. */
export function CrmSummaryCard() {
  const { data } = useApi(() => api.leads.crmSummary(), []);
  if (!data)
    return (
      <Card className="p-5">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="mt-4 h-24 w-full" />
      </Card>
    );
  const funnel = data.byStage.filter((s) => s.stage !== 'LOST');
  const max = Math.max(1, ...funnel.map((s) => s.count));
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card>
        <CardHeader title="Lead pipeline" subtitle={`${data.openLeads} open · ${data.newThisWeek} new this week · ${data.conversionPct}% win rate`} actions={<ButtonLink to="/leads" size="sm">Open board</ButtonLink>} />
        <ul className="space-y-2.5 p-5">
          {funnel.map((s) => (
            <li key={s.stage}>
              <Link to={`/leads?view=list&stage=${s.stage}`} className="group flex items-center gap-3">
                <span className="w-24 shrink-0 text-xs text-ink-2 group-hover:text-ink">{humanize(s.stage)}</span>
                <span className="h-5 flex-1 overflow-hidden rounded bg-slate-100">
                  <span className={cn('block h-full rounded', FUNNEL_TONE[s.stage])} style={{ width: `${Math.max(4, (s.count / max) * 100)}%` }} />
                </span>
                <span className="w-8 text-right text-sm font-semibold tabular-nums">{s.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardHeader
          title="Follow-ups due"
          subtitle={
            <span>
              <span className={data.tasksOverdue ? 'font-medium text-red-700' : ''}>{data.tasksOverdue} overdue</span> · {data.tasksToday} later today
            </span>
          }
          actions={<ButtonLink to="/follow-ups" size="sm">All</ButtonLink>}
        />
        {data.dueTasks.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-ink-3">You’re all caught up.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.dueTasks.map((t) => (
              <li key={t.id}>
                <Link to={t.leadId ? `/leads/${t.leadId}` : t.customerId ? `/customers/${t.customerId}` : '/follow-ups'} className="flex items-start gap-3 px-5 py-2.5 hover:bg-slate-50">
                  <CalendarClock className={cn('mt-0.5 size-4 shrink-0', t.dueAt < new Date().toISOString() ? 'text-red-600' : 'text-ink-3')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                    <span className="block text-xs text-ink-3">
                      {formatWhen(t.dueAt)}
                      {t.leadName || t.customerName ? ` · ${t.leadName ?? t.customerName}` : ''}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title="Upcoming site visits" subtitle={`${data.visitsUpcoming} scheduled`} actions={<ButtonLink to="/site-visits" size="sm">All</ButtonLink>} />
        {data.nextVisits.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-ink-3">No visits scheduled.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.nextVisits.map((v) => (
              <li key={v.id}>
                <Link to={`/leads/${v.leadId}`} className="flex items-start gap-3 px-5 py-2.5 hover:bg-slate-50">
                  <MapPinned className="mt-0.5 size-4 shrink-0 text-violet-600" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink">{v.leadName}</span>
                    <span className="block text-xs text-ink-3">
                      {formatWhen(v.scheduledAt)} · {v.projectName}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
