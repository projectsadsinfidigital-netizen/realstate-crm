import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, Car, CheckCircle2, ClipboardList, MapPinned, Phone, Plus } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi, useDebounced } from '@/hooks/useApi';
import { cn, formatMobile, formatTime } from '@/lib/format';
import { PageHeader, Tabs, Toolbar } from '@/components/ui/Page';
import { Card, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { RescheduleModal, SiteVisitFormModal, VisitOutcomeModal } from '@/components/forms/CrmForms';

type Range = 'today' | 'upcoming' | 'past' | 'all';
const dayHeading = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

function dayLabel(iso: string) {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86_400_000);
  const base = dayHeading.format(d);
  return diff === 0 ? `Today · ${base}` : diff === 1 ? `Tomorrow · ${base}` : diff === -1 ? `Yesterday · ${base}` : base;
}

export default function SiteVisitsPage() {
  const { can } = useAuth();
  const { run } = useAction();
  const [params, setParams] = useSearchParams();
  const range = (params.get('range') ?? 'upcoming') as Range;
  const projectId = params.get('project') ?? '';
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [open, setOpen] = useState(false);
  const [outcomeFor, setOutcomeFor] = useState<{ id: string; code: string; leadName: string; projectName: string } | null>(null);
  const [moving, setMoving] = useState<{ id: string; scheduledAt: string } | null>(null);
  const { data: projects } = useApi(() => api.projects.listProjects(), []);
  const { data, error, loading, reload } = useApi(() => api.visits.listVisits({ range, projectId: projectId || undefined, search: q || undefined, pageSize: 200 }), [range, projectId, q]);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const groups: { day: string; label: string; items: NonNullable<typeof data>['items'] }[] = [];
  for (const v of data?.items ?? []) {
    const key = new Date(v.scheduledAt).toLocaleDateString('en-CA');
    let g = groups.find((x) => x.day === key);
    if (!g) groups.push((g = { day: key, label: dayLabel(v.scheduledAt), items: [] }));
    g.items.push(v);
  }
  const c = data?.counts;

  return (
    <>
      <PageHeader
        title="Site Visits"
        subtitle="Schedule visits, arrange pickups and capture feedback right after."
        crumbs={[{ label: 'CRM' }, { label: 'Site visits' }]}
        actions={
          can('leads:write') && (
            <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
              Schedule visit
            </Button>
          )
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Today" value={c?.today ?? '–'} icon={<CalendarDays className="size-5" />} />
        <StatCard label="Upcoming" value={c?.upcoming ?? '–'} icon={<MapPinned className="size-5" />} tone="blue" />
        <StatCard label="Awaiting outcome" value={c?.pendingOutcome ?? '–'} icon={<ClipboardList className="size-5" />} tone={c?.pendingOutcome ? 'orange' : 'slate'} hint="Past visits without feedback" />
        <StatCard label="Completed (30 days)" value={c?.completed30 ?? '–'} icon={<CheckCircle2 className="size-5" />} tone="green" />
      </div>
      <Card>
        <div className="px-4 pt-2">
          <Tabs
            value={range}
            onChange={(v) => set('range', v === 'upcoming' ? '' : v)}
            tabs={[
              { id: 'upcoming', label: 'Upcoming' },
              { id: 'today', label: 'Today' },
              { id: 'past', label: 'Past' },
              { id: 'all', label: 'All' },
            ]}
          />
        </div>
        <Toolbar>
          <SearchInput value={search} onChange={setSearch} placeholder="Lead, visit ID, project" className="w-full sm:w-64" />
          <FilterSelect label="Project" value={projectId} onChange={(v) => set('project', v)} allLabel="All projects" options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Toolbar>
        {loading && !data ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : groups.length === 0 ? (
          <EmptyState title="No site visits" description={range === 'upcoming' ? 'Nothing scheduled. Book a visit from any lead.' : 'Try another tab or filter.'} />
        ) : (
          groups.map((g) => (
            <section key={g.day}>
              <h3 className="sticky top-16 z-10 border-b border-line bg-slate-50 px-4 py-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">{g.label}</h3>
              <ul className="divide-y divide-line">
                {g.items.map((v) => (
                  <li key={v.id} className={cn('flex flex-wrap items-center gap-4 px-4 py-3', v.overdue && 'bg-amber-50/40')}>
                    <div className="w-20 shrink-0 text-sm font-semibold text-ink tabular-nums">{formatTime(v.scheduledAt)}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">
                        <Link to={`/leads/${v.leadId}`} className="font-medium text-navy-700 hover:underline">
                          {v.leadName}
                        </Link>{' '}
                        <span className="text-ink-3">at</span> <span className="font-medium">{v.projectName}</span>
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
                        <span>{v.code}</span>
                        {v.leadMobile && (
                          <a href={`tel:+91${v.leadMobile}`} className="inline-flex items-center gap-1 hover:text-ink">
                            <Phone className="size-3" aria-hidden /> {formatMobile(v.leadMobile)}
                          </a>
                        )}
                        {v.brokerName && <span>· with {v.brokerName}</span>}
                        {v.pickupRequired && (
                          <span className="inline-flex items-center gap-1 text-violet-700">
                            · <Car className="size-3" aria-hidden /> Pickup: {v.pickupAddress}
                          </span>
                        )}
                      </p>
                      {(v.feedback || v.interest) && (
                        <p className="mt-1 text-xs text-ink-2">
                          {v.interest && <Badge tone={v.interest === 'VERY_INTERESTED' ? 'green' : v.interest === 'NOT_INTERESTED' ? 'red' : 'orange'} className="mr-2">{humanize(v.interest)}</Badge>}
                          {v.feedback}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {v.overdue ? <Badge tone="orange">Needs outcome</Badge> : <StatusBadge status={v.status} />}
                      {v.status === 'SCHEDULED' && can('leads:write') && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setMoving({ id: v.id, scheduledAt: v.scheduledAt })}>
                            Reschedule
                          </Button>
                          <Button size="sm" onClick={() => setOutcomeFor({ id: v.id, code: v.code, leadName: v.leadName, projectName: v.projectName })}>
                            Record outcome
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </Card>
      <SiteVisitFormModal open={open} onClose={() => setOpen(false)} />
      <VisitOutcomeModal open={!!outcomeFor} onClose={() => setOutcomeFor(null)} visit={outcomeFor ?? undefined} />
      <RescheduleModal
        open={!!moving}
        onClose={() => setMoving(null)}
        title="Reschedule site visit"
        current={moving?.scheduledAt}
        onSave={(dueAt) => run(() => api.visits.rescheduleVisit(moving!.id, { dueAt }), 'Visit rescheduled')}
      />
    </>
  );
}
