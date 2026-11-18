import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Archive, ArrowLeft, LandPlot, Loader2, Pencil, Plus, RotateCcw } from 'lucide-react';
import { LAYOUT_STATUSES, humanize, layoutSchema, type LayoutDto, type ProjectDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, StatCard } from '@rems/ui/components/common/feedback';
import { HistoryPanel } from '@rems/ui/components/common/HistoryPanel';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select } from '@rems/ui/components/ui/form';
import { DocumentsPanel } from '@/features/documents/DocumentsPanel';
import { BuildingsPanel } from '@/features/buildings/Buildings';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { compactINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { ProjectFormDialog } from './ProjectForm';

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [addLayout, setAddLayout] = useState(false);
  const q = useQuery({ queryKey: ['project', id], queryFn: () => api.get<ProjectDto>(`/projects/${id}`) });
  const layouts = useQuery({
    queryKey: ['layouts', id],
    queryFn: () => api.get<{ data: LayoutDto[] }>(`/layouts?projectId=${id}&pageSize=100`),
    enabled: can('inventory:read'),
  });
  const archive = useCrudMutation(() => api.delete(`/projects/${id}`), {
    success: 'Project archived.',
    invalidate: [['project', id], ['projects'], ['dashboard']],
    onSuccess: () => setArchiving(false),
  });
  const restore = useCrudMutation(() => api.post(`/projects/${id}/restore`, {}), {
    success: 'Project restored.',
    invalidate: [['project', id], ['projects']],
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data!;
  const manage = can('projects:manage');

  return (
    <>
      <Link to="/projects" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Projects
      </Link>
      <PageHeader
        title={p.projectName}
        description={`${p.projectCode} · ${humanize(p.projectType)}${p.city ? ` · ${p.city}` : ''}`}
        actions={
          manage && (
            <>
              {p.archivedAt ? (
                <Button variant="outline" onClick={() => restore.mutate(undefined)} disabled={restore.isPending}>
                  <RotateCcw /> Restore
                </Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setArchiving(true)}>
                    <Archive /> Archive
                  </Button>
                  <Button onClick={() => setEditing(true)}>
                    <Pencil /> Edit
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      {p.archivedAt && (
        <p className="mb-4 rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-900">Archived on {formatDate(p.archivedAt)}. Restore it to make changes.</p>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Properties" value={p.inventory.total - p.inventory.CANCELLED} sub={`${p.layoutCount} layouts`} icon={LandPlot} tone="violet" />
        <StatCard label="Available" value={p.inventory.AVAILABLE} sub={`${p.inventory.BLOCKED} blocked`} icon={LandPlot} tone="green" />
        <StatCard label="Reserved / booked / sold" value={p.inventory.RESERVED + p.inventory.BOOKED + p.inventory.SOLD} icon={LandPlot} tone="amber" />
        <StatCard label="Inventory value" value={compactINR(p.inventory.totalValue)} icon={LandPlot} tone="blue" />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Layouts</CardTitle>
              <div className="flex gap-2">
                <Link to={`/inventory?projectId=${p.id}`}>
                  <Button size="sm" variant="outline">View inventory</Button>
                </Link>
                {can('inventory:manage') && !p.archivedAt && (
                  <Button size="sm" onClick={() => setAddLayout(true)}>
                    <Plus /> Layout
                  </Button>
                )}
              </div>
            </CardHeader>
            {layouts.isLoading ? (
              <LoadingSkeleton rows={2} />
            ) : layouts.data?.data.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Layout</Th>
                    <Th>Code</Th>
                    <Th className="text-right">Planned plots</Th>
                    <Th className="text-right">Properties</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {layouts.data.data.map((l) => (
                    <tr key={l.id}>
                      <Td>
                        <Link to={`/inventory?projectId=${p.id}&layoutId=${l.id}`} className="font-medium text-primary hover:underline">
                          {l.layoutName}
                        </Link>
                      </Td>
                      <Td className="font-mono text-xs">
                        {l.layoutCode}
                        <Link to={`/layouts/${l.id}/grid`} className="ml-2 font-sans text-primary hover:underline">
                          Plot grid
                        </Link>
                      </Td>
                      <Td className="text-right">{l.totalPlots ?? '—'}</Td>
                      <Td className="text-right">{l.propertyCount}</Td>
                      <Td>
                        <StatusBadge status={l.status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className="px-5 py-6 text-sm text-muted-foreground">No layouts. Plotted developments usually have one per phase.</p>
            )}
          </Card>
          {can('inventory:read') && <BuildingsPanel project={p} />}
          <DocumentsPanel entityType="project" entityId={p.id} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row k="Status" v={<StatusBadge status={p.status} />} />
              <Row k="Developer" v={p.developerName} />
              <Row k="Location" v={p.location} />
              <Row k="Address" v={[p.address, p.city, p.state, p.pincode].filter(Boolean).join(', ')} />
              <Row k="Start" v={p.startDate && formatDate(p.startDate)} />
              <Row k="Completion" v={p.completionDate && formatDate(p.completionDate)} />
              {p.description && <p className="pt-2 text-muted-foreground">{p.description}</p>}
            </CardContent>
          </Card>
          <HistoryPanel path={`/projects/${p.id}/history`} />
        </div>
      </div>

      <ProjectFormDialog open={editing} onClose={() => setEditing(false)} project={p} />
      <LayoutDialog open={addLayout} onClose={() => setAddLayout(false)} projectId={p.id} />
      <ConfirmDialog
        open={archiving}
        title="Archive project?"
        message="The project is hidden from lists and cannot be edited. Nothing is deleted; you can restore it later."
        confirmLabel="Archive"
        destructive
        pending={archive.isPending}
        onConfirm={() => archive.mutate(undefined)}
        onClose={() => setArchiving(false)}
      />
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v || '—'}</span>
    </div>
  );
}

type LIn = z.input<typeof layoutSchema>;
type LOut = z.output<typeof layoutSchema>;

function LayoutDialog({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  const form = useForm<LIn, unknown, LOut>({
    resolver: zodResolver(layoutSchema),
    defaultValues: { projectId, layoutName: '', layoutCode: '', status: 'ACTIVE' },
  });
  const m = useCrudMutation((v: LOut) => api.post('/layouts', v), {
    success: 'Layout added.',
    invalidate: [['layouts', projectId], ['project', projectId]],
    onSuccess: () => (form.reset({ projectId, layoutName: '', layoutCode: '', status: 'ACTIVE' }), onClose()),
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New layout"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <FormField label="Layout name" required error={e.layoutName?.message}>
          <Input {...form.register('layoutName')} placeholder="Phase A" />
        </FormField>
        <FormField label="Layout code" required error={e.layoutCode?.message}>
          <Input {...form.register('layoutCode')} placeholder="A" />
        </FormField>
        <FormField label="Planned number of plots" error={e.totalPlots?.message}>
          <Input type="number" min={0} {...form.register('totalPlots', { setValueAs: (v) => (v === '' ? null : Number(v)) })} />
        </FormField>
        <FormField label="Status">
          <Select {...form.register('status')}>
            {LAYOUT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
    </Dialog>
  );
}
