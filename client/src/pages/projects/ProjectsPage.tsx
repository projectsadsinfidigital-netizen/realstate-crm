import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Plus } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi } from '@/hooks/useApi';
import { formatINRCompact, formatNumber } from '@/lib/money';
import { PageHeader } from '@/components/ui/Page';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { Toggle } from '@/components/ui/Field';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { CHART, SegmentBar } from '@/components/charts';
import { ProjectFormModal } from '@/components/forms/ProjectFormModal';

export default function ProjectsPage() {
  const { can } = useAuth();
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useApi(() => api.projects.listProjects({ includeArchived: archived }), [archived]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader
        title="Projects"
        subtitle="Layouts and townships with their inventory and sales."
        crumbs={[{ label: 'Inventory' }, { label: 'Projects' }]}
        actions={
          <>
            {can('projects:write') && <Toggle label="Show archived" className="py-2" checked={archived} onChange={(e) => setArchived(e.target.checked)} />}
            {can('projects:write') && (
              <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
                Add new project
              </Button>
            )}
          </>
        }
      />
      {!data ? (
        <PageLoader />
      ) : data.length === 0 ? (
        <div className="card">
          <EmptyState title="No projects yet" description="Create your first project to start adding plots." action={can('projects:write') && <Button onClick={() => setOpen(true)}>Add project</Button>} />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => {
            const s = p.summary;
            const soldPct = s.totalPlots ? Math.round(((s.sold + s.booked) / s.totalPlots) * 100) : 0;
            return (
              <Link key={p.id} to={`/projects/${p.id}`} className="card flex flex-col p-5 transition hover:border-navy-200 hover:shadow-md">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-ink-3">{p.code}</p>
                    <h2 className="mt-0.5 truncate text-base font-semibold">{p.name}</h2>
                    <p className="mt-1 flex items-center gap-1 text-xs text-ink-3">
                      <MapPin className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{p.location}</span>
                    </p>
                  </div>
                  <StatusBadge status={p.status} />
                </div>
                <div className="mt-5 grid grid-cols-3 gap-3 border-y border-line py-4 text-center">
                  <div>
                    <p className="text-lg font-semibold tabular-nums">{s.totalPlots}</p>
                    <p className="text-[11px] text-ink-3">Plots</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold tabular-nums text-emerald-700">{s.available}</p>
                    <p className="text-[11px] text-ink-3">Available</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold tabular-nums">{formatINRCompact(s.salesValue)}</p>
                    <p className="text-[11px] text-ink-3">Sales value</p>
                  </div>
                </div>
                <div className="mt-4">
                  <div className="mb-1.5 flex justify-between text-xs text-ink-3">
                    <span>{soldPct}% booked or sold</span>
                    <span>{formatNumber(p.totalLandAreaSqFt)} sq ft</span>
                  </div>
                  <SegmentBar
                    parts={(['AVAILABLE', 'BOOKED', 'SOLD', 'BLOCKED'] as const).map((k) => ({ label: humanize(k), value: s[k.toLowerCase() as 'available'], color: CHART.status[k]! }))}
                  />
                </div>
              </Link>
            );
          })}
        </div>
      )}
      <ProjectFormModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
