import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarPlus, Eye, LayoutGrid, Pencil, Plus, Rows3 } from 'lucide-react';
import { humanize, PLOT_STATUSES } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi, useDebounced } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate } from '@/lib/format';
import type { Plot } from '@/mock/types';
import type { PlotView } from '@/mock/services/plots';
import { PageHeader, SegmentedControl, Toolbar } from '@/components/ui/Page';
import { Card, KeyValue } from '@/components/ui/Card';
import { Button, ButtonLink, IconButton } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { PlotLayout } from '@/components/plots/PlotLayout';
import { PlotFormModal } from '@/components/forms/PlotFormModal';
import { BookingFormModal } from '@/components/forms/BookingFormModal';

export default function PlotsPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as 'table' | 'layout') ?? 'table';
  const projectId = params.get('project') ?? '';
  const status = params.get('status') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebounced(search);
  const [sort, setSort] = useState<{ by: string; dir: 'asc' | 'desc' }>({ by: 'plotNumber', dir: 'asc' });
  const [editing, setEditing] = useState<Plot | null | undefined>(undefined);
  const [booking, setBooking] = useState<string | null>(null);
  const [selected, setSelected] = useState<PlotView | null>(null);

  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setParams(n, { replace: true });
  };

  const { data: projects } = useApi(() => api.projects.listProjects(), []);
  const layoutProject = view === 'layout' ? projectId || projects?.[0]?.id : projectId;
  const { data, error, loading, reload } = useApi(
    () =>
      api.plots.listPlots({
        projectId: layoutProject || undefined,
        status: status || undefined,
        search: q || undefined,
        page: view === 'layout' ? 1 : page,
        pageSize: view === 'layout' ? 200 : 15,
        sortBy: sort.by,
        sortDir: sort.dir,
      }),
    [layoutProject, status, q, page, view, sort.by, sort.dir],
  );
  const project = projects?.find((p) => p.id === layoutProject);
  const canWrite = can('plots:write');
  const canBook = can('bookings:create');

  if (error) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="Plot Inventory"
        subtitle="Search, filter and manage every plot across projects."
        crumbs={[{ label: 'Inventory' }, { label: 'Plot Inventory' }]}
        actions={
          <>
            <SegmentedControl
              label="View"
              value={view}
              onChange={(v) => setParam('view', v === 'table' ? '' : v)}
              options={[
                { value: 'table', label: 'Table', icon: <Rows3 className="size-3.5" /> },
                { value: 'layout', label: 'Layout', icon: <LayoutGrid className="size-3.5" /> },
              ]}
            />
            {canWrite && (
              <Button icon={<Plus className="size-4" />} onClick={() => setEditing(null)}>
                Add plot
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {PLOT_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setParam('status', status === s ? '' : s)}
            aria-pressed={status === s}
            className={`card flex items-center justify-between px-4 py-3 text-left transition hover:border-navy-200 ${status === s ? 'ring-2 ring-navy-600' : ''}`}
          >
            <span>
              <span className="block text-xs text-ink-3">{humanize(s)}</span>
              <span className="block text-xl font-semibold tabular-nums">{data?.counts[s] ?? '—'}</span>
            </span>
            <StatusBadge status={s} label={s === status ? 'Filtered' : humanize(s)} />
          </button>
        ))}
      </div>

      <Card>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setParam('page', ''); }} placeholder="Plot no., customer or broker" className="w-full sm:w-72" />
          <FilterSelect
            label="Project"
            value={view === 'layout' ? (layoutProject ?? '') : projectId}
            onChange={(v) => setParam('project', v)}
            allLabel={view === 'layout' ? 'Select project' : 'All projects'}
            options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))}
          />
          <FilterSelect label="Status" value={status} onChange={(v) => setParam('status', v)} allLabel="All statuses" options={PLOT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
          {(projectId || status || search) && (
            <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setParams({ ...(view === 'layout' ? { view } : {}) }); }}>
              Clear filters
            </Button>
          )}
        </Toolbar>

        {view === 'table' ? (
          <>
            <DataTable
              rows={data?.items}
              loading={loading}
              rowKey={(r) => r.id}
              onRowClick={(r) => nav(`/plots/${r.id}`)}
              sort={sort}
              onSort={(by) => setSort((s) => ({ by, dir: s.by === by && s.dir === 'asc' ? 'desc' : 'asc' }))}
              empty={<EmptyState title="No plots match" description="Adjust the filters, or add a new plot." action={canWrite && <Button onClick={() => setEditing(null)}>Add plot</Button>} />}
              columns={[
                { key: 'plotNumber', header: 'Plot no.', sortable: true, cell: (r) => <span className="font-semibold">{r.plotNumber}</span> },
                { key: 'project', header: 'Project', cell: (r) => r.projectName },
                { key: 'areaSqFt', header: 'Area (sq ft)', align: 'right', sortable: true, cell: (r) => r.areaSqFt.toLocaleString('en-IN') },
                { key: 'rate', header: 'Rate / sq ft', align: 'right', cell: (r) => formatINR(r.pricePerSqFtPaise) },
                { key: 'totalPrice', header: 'Total price', align: 'right', sortable: true, cell: (r) => <span className="font-medium">{formatINR(r.totalPricePaise)}</span> },
                { key: 'customer', header: 'Customer', cell: (r) => r.customerName ?? <span className="text-ink-3">—</span> },
                { key: 'broker', header: 'Broker', cell: (r) => r.brokerName ?? <span className="text-ink-3">—</span> },
                { key: 'bookingDate', header: 'Booked on', cell: (r) => formatDate(r.bookingDate) },
                { key: 'status', header: 'Status', sortable: true, cell: (r) => <StatusBadge status={r.status} /> },
                {
                  key: 'actions',
                  header: <span className="sr-only">Actions</span>,
                  cell: (r) => (
                    <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <IconButton label={`View plot ${r.plotNumber}`} onClick={() => nav(`/plots/${r.id}`)}>
                        <Eye className="size-4" />
                      </IconButton>
                      {canWrite && (
                        <IconButton label={`Edit plot ${r.plotNumber}`} onClick={() => setEditing(r)}>
                          <Pencil className="size-4" />
                        </IconButton>
                      )}
                      {canBook && r.status === 'AVAILABLE' && (
                        <IconButton label={`Book plot ${r.plotNumber}`} onClick={() => setBooking(r.id)}>
                          <CalendarPlus className="size-4" />
                        </IconButton>
                      )}
                    </div>
                  ),
                },
              ]}
            />
            {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParam('page', String(p))} />}
          </>
        ) : (
          <div className="grid gap-5 p-4 xl:grid-cols-[1fr_300px]">
            {project && data ? (
              <PlotLayout plots={data.items} cols={project.layoutCols} selectedId={selected?.id} onSelect={(p) => setSelected(data.items.find((x) => x.id === p.id) ?? null)} />
            ) : (
              <EmptyState title="Select a project" description="Choose a project to see its site layout." />
            )}
            <aside className="rounded-xl border border-line p-4" aria-live="polite">
              {selected ? (
                <>
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs text-ink-3">{selected.projectName}</p>
                      <p className="text-lg font-semibold">Plot {selected.plotNumber}</p>
                    </div>
                    <StatusBadge status={selected.status} />
                  </div>
                  <div className="mt-4">
                    <KeyValue
                      cols={1}
                      items={[
                        { label: 'Area', value: `${selected.areaSqFt.toLocaleString('en-IN')} sq ft` },
                        { label: 'Rate', value: `${formatINR(selected.pricePerSqFtPaise)} / sq ft` },
                        { label: 'Total price', value: formatINR(selected.totalPricePaise) },
                        { label: 'Facing', value: selected.facing },
                        ...(selected.customerName ? [{ label: 'Customer', value: selected.customerName }] : []),
                        ...(selected.brokerName ? [{ label: 'Broker', value: selected.brokerName }] : []),
                      ]}
                    />
                  </div>
                  <div className="mt-5 grid gap-2">
                    <ButtonLink to={`/plots/${selected.id}`} variant="secondary">
                      View details
                    </ButtonLink>
                    {canBook && selected.status === 'AVAILABLE' && <Button onClick={() => setBooking(selected.id)}>Assign customer (book)</Button>}
                    {canWrite && (
                      <Button variant="ghost" onClick={() => setEditing(selected)}>
                        Edit plot
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <EmptyState title="No plot selected" description="Click a plot on the layout." />
              )}
              {project && (
                <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
                  <Link to={`/projects/${project.id}`} className="font-medium text-navy-700 hover:underline">
                    {project.name}
                  </Link>{' '}
                  · {project.location}
                </p>
              )}
            </aside>
          </div>
        )}
      </Card>

      <PlotFormModal open={editing !== undefined} onClose={() => setEditing(undefined)} plot={editing ?? undefined} projectId={projectId || undefined} onSaved={() => setSelected(null)} />
      <BookingFormModal open={!!booking} onClose={() => setBooking(null)} plotId={booking ?? undefined} />
    </>
  );
}
