import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Archive, Grid2x2Plus, Pencil, Plus } from 'lucide-react';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, formatINRCompact, formatNumber } from '@/lib/money';
import { formatDate } from '@/lib/format';
import { PageHeader, SegmentedControl } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, StatCard, ProgressBar } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ErrorState, PageLoader } from '@/components/ui/States';
import { PlotLayout } from '@/components/plots/PlotLayout';
import { ProjectFormModal } from '@/components/forms/ProjectFormModal';
import { BulkPlotsModal, PlotFormModal } from '@/components/forms/PlotFormModal';
import { DocumentsCard } from '@/components/DocumentsCard';

export default function ProjectDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.projects.getProject(id), [id]);
  const { data: plots } = useApi(() => api.plots.listPlots({ projectId: id, pageSize: 200 }), [id]);
  const [view, setView] = useState<'layout' | 'table'>('layout');
  const [edit, setEdit] = useState(false);
  const [addPlot, setAddPlot] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [archive, setArchive] = useState(false);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { project, summary: s } = data;
  const canWrite = can('projects:write');

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {project.name} <StatusBadge status={project.status} />
          </span>
        }
        subtitle={`${project.code} · ${project.location} · created ${formatDate(project.createdAt)}`}
        crumbs={[{ label: 'Projects', to: '/projects' }, { label: project.name }]}
        actions={
          canWrite && (
            <>
              <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>
                Edit
              </Button>
              {project.status !== 'ARCHIVED' && (
                <Button variant="secondary" icon={<Archive className="size-4" />} onClick={() => setArchive(true)}>
                  Archive
                </Button>
              )}
            </>
          )
        }
      />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total plots" value={s.totalPlots} hint={`${s.available} available · ${s.blocked} blocked`} />
        <StatCard label="Booked / sold" value={`${s.booked} / ${s.sold}`} tone="orange" hint={`${s.totalPlots ? Math.round(((s.booked + s.sold) / s.totalPlots) * 100) : 0}% of inventory`} />
        <StatCard label="Sales value" value={formatINRCompact(s.salesValue)} tone="blue" hint={`Inventory ${formatINRCompact(s.inventoryValue)}`} />
        <StatCard label="Collected" value={formatINRCompact(s.received)} tone="green" hint={`${formatINRCompact(s.outstanding)} outstanding`} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Plot inventory"
            subtitle={`${formatNumber(project.totalLandAreaSqFt)} sq ft total land area`}
            actions={
              <>
                <SegmentedControl label="View" value={view} onChange={setView} options={[{ value: 'layout', label: 'Layout' }, { value: 'table', label: 'Table' }]} />
                {can('plots:write') && (
                  <>
                    <Button size="sm" variant="secondary" icon={<Grid2x2Plus className="size-4" />} onClick={() => setBulk(true)}>
                      Generate
                    </Button>
                    <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setAddPlot(true)}>
                      Add plot
                    </Button>
                  </>
                )}
              </>
            }
          />
          {view === 'layout' ? (
            <CardBody>{plots && <PlotLayout plots={plots.items} cols={project.layoutCols} onSelect={(p) => nav(`/plots/${p.id}`)} />}</CardBody>
          ) : (
            <DataTable
              rows={plots?.items}
              rowKey={(r) => r.id}
              onRowClick={(r) => nav(`/plots/${r.id}`)}
              columns={[
                { key: 'no', header: 'Plot', cell: (r) => <span className="font-semibold">{r.plotNumber}</span> },
                { key: 'area', header: 'Area', align: 'right', cell: (r) => `${r.areaSqFt} sq ft` },
                { key: 'price', header: 'Price', align: 'right', cell: (r) => formatINR(r.totalPricePaise) },
                { key: 'cust', header: 'Customer', cell: (r) => r.customerName ?? '—' },
                { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              ]}
            />
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Sales summary" />
            <CardBody className="space-y-4 text-sm">
              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-ink-3">Collection progress</span>
                  <span className="font-medium tabular-nums">{s.salesValue ? Math.round((s.received / s.salesValue) * 100) : 0}%</span>
                </div>
                <ProgressBar value={s.salesValue ? (s.received / s.salesValue) * 100 : 0} tone="green" label="Collection progress" />
              </div>
              <dl className="space-y-2">
                {[
                  ['Sales value (live bookings)', s.salesValue],
                  ['Collected (verified)', s.received],
                  ['Outstanding', s.outstanding],
                  ['Unsold inventory value', s.inventoryValue - s.salesValue],
                ].map(([l, v]) => (
                  <div key={l as string} className="flex justify-between gap-3">
                    <dt className="text-ink-3">{l}</dt>
                    <dd className="font-medium tabular-nums">{formatINR(v as number)}</dd>
                  </div>
                ))}
              </dl>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="About" />
            <CardBody className="text-sm leading-6 text-ink-2">{project.description ?? 'No description.'}</CardBody>
          </Card>
          <DocumentsCard entityType="PROJECT" entityId={project.id} documents={data.documents} canUpload={canWrite} categories={['Layout plan', 'Approval', 'Brochure', 'Title deed', 'Other']} />
        </div>
      </div>

      <ProjectFormModal open={edit} onClose={() => setEdit(false)} project={project} />
      <PlotFormModal open={addPlot} onClose={() => setAddPlot(false)} projectId={project.id} />
      <BulkPlotsModal open={bulk} onClose={() => setBulk(false)} projectId={project.id} />
      <ConfirmDialog
        open={archive}
        onClose={() => setArchive(false)}
        title="Archive project?"
        tone="danger"
        confirmLabel="Archive project"
        message={`${project.name} will be hidden from inventory and bookings. Projects with active bookings cannot be archived. Records are kept for reports and audit.`}
        onConfirm={() => run(() => api.projects.archiveProject(project.id), 'Project archived')}
      />
    </>
  );
}
