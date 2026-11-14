import { useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarClock, Columns3, Flame, List, Percent, Plus, Target, UserPlus } from 'lucide-react';
import { humanize, LEAD_SOURCES, LEAD_STAGES, LEAD_TEMPERATURES, type LeadStage } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi, useDebounced } from '@/hooks/useApi';
import { formatINRCompact } from '@/lib/money';
import { cn, formatAgo, formatDate, formatMobile, formatWhen } from '@/lib/format';
import { PageHeader, SegmentedControl, Toolbar } from '@/components/ui/Page';
import { Card, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { LeadFormModal, SOURCE_LABEL } from '@/components/forms/LeadFormModal';
import { ConvertLeadModal, LostLeadModal } from '@/components/forms/CrmForms';
type LeadView = Awaited<ReturnType<typeof api.leads.listLeads>>['items'][number];

const STAGE_ACCENT: Record<LeadStage, string> = {
  NEW: 'border-t-navy-600',
  CONTACTED: 'border-t-blue-500',
  SITE_VISIT: 'border-t-violet-500',
  NEGOTIATION: 'border-t-amber-500',
  WON: 'border-t-emerald-500',
  LOST: 'border-t-red-500',
};

function budget(l: LeadView) {
  if (!l.budgetMinPaise && !l.budgetMaxPaise) return undefined;
  if (l.budgetMinPaise && l.budgetMaxPaise) return `${formatINRCompact(l.budgetMinPaise)} – ${formatINRCompact(l.budgetMaxPaise)}`;
  return formatINRCompact((l.budgetMaxPaise ?? l.budgetMinPaise)!);
}

function FollowUpChip({ l }: { l: LeadView }) {
  if (l.stage === 'WON' || l.stage === 'LOST') return null;
  if (!l.nextFollowUpAt) return <span className="text-[11px] font-medium text-amber-700">No follow-up</span>;
  return (
    <span className={cn('inline-flex items-center gap-1 text-[11px] font-medium', l.followUpOverdue ? 'text-red-700' : 'text-ink-3')}>
      <CalendarClock className="size-3" aria-hidden />
      {l.followUpOverdue ? 'Overdue · ' : ''}
      {formatWhen(l.nextFollowUpAt)}
    </span>
  );
}

export default function LeadsPage() {
  const { session, can } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const nav = useNavigate();
  const { run } = useAction();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') ?? 'board') as 'board' | 'list';
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const source = params.get('source') ?? '';
  const temperature = params.get('temp') ?? '';
  const brokerId = params.get('broker') ?? '';
  const stage = params.get('stage') ?? '';
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignTo, setAssignTo] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<LeadStage | null>(null);
  const [converting, setConverting] = useState<LeadView | null>(null);
  const [losing, setLosing] = useState<LeadView | null>(null);

  const filters = { search: q || undefined, source: source || undefined, temperature: temperature || undefined, brokerId: brokerId || undefined };
  const { data: summary } = useApi(() => api.leads.crmSummary(), []);
  const { data: brokers } = useApi(() => (isAdmin ? api.brokers.brokerOptions({ activeOnly: true }) : Promise.resolve([])), [isAdmin]);
  const board = useApi(() => (view === 'board' ? api.leads.leadPipeline(filters) : Promise.resolve(undefined)), [view, q, source, temperature, brokerId]);
  const list = useApi(() => (view === 'list' ? api.leads.listLeads({ ...filters, stage: stage || undefined, page, pageSize: 20 }) : Promise.resolve(undefined)), [view, q, source, temperature, brokerId, stage, page]);

  const setParam = (k: string | Record<string, string>, v = '') => {
    const n = new URLSearchParams(params);
    for (const [key, val] of Object.entries(typeof k === 'string' ? { [k]: v } : k)) {
      if (val) n.set(key, val);
      else n.delete(key);
    }
    setParams(n, { replace: true });
    setPage(1);
    setSelected(new Set());
  };

  const drop = (target: LeadStage) => (e: DragEvent) => {
    e.preventDefault();
    setOverStage(null);
    const id = e.dataTransfer.getData('text/plain') || dragId;
    setDragId(null);
    const lead = board.data?.flatMap((c) => c.leads).find((l) => l.id === id);
    if (!lead || lead.stage === target) return;
    if (lead.stage === 'WON') return;
    if (target === 'WON') return setConverting(lead);
    if (target === 'LOST') return setLosing(lead);
    if (lead.stage === 'LOST') return run(() => api.leads.reopenLead(lead.id), `${lead.fullName} reopened`);
    run(() => api.leads.moveLeadStage(lead.id, { stage: target }), `${lead.fullName} → ${humanize(target)}`).catch(() => {});
  };

  const error = board.error ?? list.error;
  if (error) return <ErrorState error={error} onRetry={view === 'board' ? board.reload : list.reload} />;

  return (
    <>
      <PageHeader
        title={isAdmin ? 'Leads & Pipeline' : 'My Leads'}
        subtitle="Every enquiry from first call to booking. Drag cards between stages."
        crumbs={[{ label: 'CRM' }, { label: 'Leads' }]}
        actions={
          <>
            <SegmentedControl
              label="View"
              value={view}
              onChange={(v) => setParam('view', v === 'board' ? '' : v)}
              options={[
                { value: 'board', label: 'Board', icon: <Columns3 className="size-3.5" aria-hidden /> },
                { value: 'list', label: 'List', icon: <List className="size-3.5" aria-hidden /> },
              ]}
            />
            {can('leads:write') && (
              <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
                Add lead
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Open leads" value={summary?.openLeads ?? '–'} icon={<Target className="size-5" />} hint={`${summary?.newThisWeek ?? 0} new this week`} />
        <StatCard label="Hot leads" value={summary?.hotLeads ?? '–'} icon={<Flame className="size-5" />} tone="red" hint="Ready to buy soon" />
        <StatCard label="Follow-ups due" value={summary ? summary.tasksOverdue + summary.tasksToday : '–'} icon={<CalendarClock className="size-5" />} tone="orange" hint={summary ? `${summary.tasksOverdue} overdue` : undefined} to="/follow-ups" />
        <StatCard label="Win rate" value={summary ? `${summary.conversionPct}%` : '–'} icon={<Percent className="size-5" />} tone="green" hint={summary ? `${summary.won30} won · ${summary.lost30} lost in 30 days` : undefined} />
      </div>

      <Card>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Name, ID, mobile, location" className="w-full sm:w-64" />
          {view === 'list' && <FilterSelect label="Stage" value={stage} onChange={(v) => setParam('stage', v)} allLabel="All stages" options={LEAD_STAGES.map((s) => ({ value: s, label: humanize(s) }))} />}
          <FilterSelect label="Source" value={source} onChange={(v) => setParam('source', v)} allLabel="All sources" options={LEAD_SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL(s) }))} />
          <FilterSelect label="Temperature" value={temperature} onChange={(v) => setParam('temp', v)} allLabel="Any temperature" options={LEAD_TEMPERATURES.map((s) => ({ value: s, label: humanize(s) }))} />
          {isAdmin && <FilterSelect label="Broker" value={brokerId} onChange={(v) => setParam('broker', v)} allLabel="All brokers" options={[{ value: 'none', label: 'Unassigned' }, ...(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))]} />}
        </Toolbar>

        {view === 'board' ? (
          <div className="overflow-x-auto p-3">
            <div className="flex min-w-max gap-3">
              {(board.data ?? LEAD_STAGES.map((s) => ({ stage: s, total: 0, valuePaise: 0, leads: [] as LeadView[] }))).map((col) => (
                <section
                  key={col.stage}
                  aria-label={`${humanize(col.stage)} – ${col.total} leads`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverStage(col.stage);
                  }}
                  onDragLeave={() => setOverStage((s) => (s === col.stage ? null : s))}
                  onDrop={drop(col.stage)}
                  className={cn('flex w-[264px] shrink-0 flex-col rounded-xl border border-t-4 border-line bg-slate-50/70 transition', STAGE_ACCENT[col.stage], overStage === col.stage && 'bg-navy-50 ring-2 ring-navy-200')}
                >
                  <header className="flex items-center justify-between px-3 py-2.5">
                    <span className="text-sm font-semibold text-ink">
                      {humanize(col.stage)} <span className="ml-1 rounded-full bg-white px-1.5 text-xs text-ink-3 ring-1 ring-line">{col.total}</span>
                    </span>
                    {col.valuePaise > 0 && <span className="text-[11px] font-medium text-ink-3">{formatINRCompact(col.valuePaise)}</span>}
                  </header>
                  <div className="flex max-h-[62vh] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2">
                    {board.loading && !board.data && Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-white" />)}
                    {col.leads.map((l) => (
                      <Link
                        key={l.id}
                        to={`/leads/${l.id}`}
                        draggable={l.stage !== 'WON' && can('leads:write')}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', l.id);
                          e.dataTransfer.effectAllowed = 'move';
                          setDragId(l.id);
                        }}
                        onDragEnd={() => setDragId(null)}
                        className={cn('block rounded-lg border border-line bg-white p-3 shadow-sm transition hover:border-navy-200 hover:shadow', dragId === l.id && 'opacity-50')}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-ink">{l.fullName}</span>
                            <span className="block text-[11px] text-ink-3">
                              {l.code} · {SOURCE_LABEL(l.source).split(' (')[0]}
                            </span>
                          </span>
                          {l.stage !== 'WON' && l.stage !== 'LOST' && <StatusBadge status={l.temperature} />}
                        </div>
                        {(budget(l) || l.projectName) && (
                          <p className="mt-2 truncate text-xs text-ink-2">
                            {budget(l)}
                            {budget(l) && l.projectName ? ' · ' : ''}
                            {l.projectName}
                          </p>
                        )}
                        <div className="mt-2 flex items-center justify-between gap-2">
                          {l.stage === 'LOST' ? (
                            <span className="text-[11px] text-red-700">{l.lostReason ? humanize(l.lostReason) : 'Lost'}</span>
                          ) : l.stage === 'WON' ? (
                            <span className="text-[11px] text-emerald-700">Converted {l.convertedAt ? formatAgo(l.convertedAt) : ''}</span>
                          ) : (
                            <FollowUpChip l={l} />
                          )}
                          {isAdmin && <span className="max-w-24 truncate text-[11px] text-ink-3">{l.brokerName ?? 'Unassigned'}</span>}
                        </div>
                      </Link>
                    ))}
                    {!board.loading && col.leads.length === 0 && <p className="px-2 py-6 text-center text-xs text-ink-3">Drop leads here</p>}
                    {col.total > col.leads.length && (
                      <button type="button" className="py-1 text-xs font-medium text-navy-700 hover:underline" onClick={() => setParam({ view: 'list', stage: col.stage })}>
                        View all {col.total}
                      </button>
                    )}
                  </div>
                </section>
              ))}
            </div>
          </div>
        ) : (
          <>
            {isAdmin && selected.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-navy-50/60 px-4 py-2.5 text-sm">
                <b>{selected.size}</b> selected
                <select aria-label="Assign to broker" className="input h-8 w-auto min-w-44 text-xs" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                  <option value="">Assign to…</option>
                  <option value="none">Unassign</option>
                  {(brokers ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  icon={<UserPlus className="size-3.5" />}
                  disabled={!assignTo}
                  onClick={() =>
                    run(() => api.leads.bulkAssignLeads([...selected], assignTo === 'none' ? null : assignTo), (r) => `${r.assigned} lead(s) assigned`).then(() => {
                      setSelected(new Set());
                      setAssignTo('');
                    })
                  }
                >
                  Assign
                </Button>
              </div>
            )}
            <DataTable
              rows={list.data?.items}
              loading={list.loading}
              rowKey={(r) => r.id}
              onRowClick={(r) => nav(`/leads/${r.id}`)}
              selectable={isAdmin}
              selected={selected}
              isSelectable={(r) => r.stage !== 'WON' && r.stage !== 'LOST'}
              onToggle={(id) => setSelected((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))))}
              onToggleAll={(ids, on) => setSelected(on ? new Set(ids) : new Set())}
              empty={<EmptyState title="No leads found" description="Add a lead or change the filters." />}
              columns={[
                {
                  key: 'name',
                  header: 'Lead',
                  cell: (r) => (
                    <span>
                      <span className="block font-medium">{r.fullName}</span>
                      <span className="block text-xs text-ink-3">
                        {r.code} · {formatMobile(r.mobile)}
                      </span>
                    </span>
                  ),
                },
                { key: 'stage', header: 'Stage', cell: (r) => <StatusBadge status={r.stage} /> },
                { key: 'temp', header: 'Temp.', cell: (r) => (r.stage === 'WON' || r.stage === 'LOST' ? '—' : <Badge tone={r.temperature === 'HOT' ? 'red' : r.temperature === 'WARM' ? 'orange' : 'blue'} dot={false}>{humanize(r.temperature)}</Badge>) },
                { key: 'source', header: 'Source', cell: (r) => SOURCE_LABEL(r.source).split(' (')[0] },
                { key: 'budget', header: 'Budget', cell: (r) => budget(r) ?? '—' },
                { key: 'project', header: 'Project', cell: (r) => r.projectName ?? '—' },
                ...(isAdmin ? [{ key: 'broker', header: 'Broker', cell: (r: LeadView) => r.brokerName ?? <span className="text-amber-700">Unassigned</span> }] : []),
                { key: 'next', header: 'Next follow-up', cell: (r) => <FollowUpChip l={r} /> },
                { key: 'created', header: 'Created', cell: (r) => formatDate(r.createdAt) },
              ]}
            />
            {list.data && <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </Card>

      <LeadFormModal open={open} onClose={() => setOpen(false)} />
      {converting && <ConvertLeadModal open onClose={() => setConverting(null)} lead={converting} />}
      {losing && <LostLeadModal open onClose={() => setLosing(null)} leadId={losing.id} leadName={losing.fullName} />}
    </>
  );
}
