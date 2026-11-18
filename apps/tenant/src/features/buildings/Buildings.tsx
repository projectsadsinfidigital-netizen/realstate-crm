import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Archive, ArrowLeft, Building2, Layers, Loader2, Pencil, Plus, RotateCcw } from 'lucide-react';
import {
  AREA_UNITS,
  UNIT_PROPERTY_TYPES,
  buildingSchema,
  bulkUnitsSchema,
  floorLabel,
  humanize,
  unitNumberFor,
  type BuildingDto,
  type BuildingGridDto,
  type BuildingUnitCell,
  type Paginated,
  type ProjectDto,
  type PropertyStatus,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, StatCard } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { cn } from '@rems/ui/lib/utils';
import { compactINR, formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';

/** Cell colours per unit status (same meaning as the plot grid). */
const CELL: Record<PropertyStatus, string> = {
  AVAILABLE: 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100',
  RESERVED: 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100',
  BOOKED: 'bg-blue-50 border-blue-300 text-blue-900 hover:bg-blue-100',
  SOLD: 'bg-slate-700 border-slate-700 text-white hover:bg-slate-800',
  BLOCKED: 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-slate-200',
  CANCELLED: 'bg-white border-dashed border-slate-300 text-slate-400',
};
const LEGEND: PropertyStatus[] = ['AVAILABLE', 'RESERVED', 'BOOKED', 'SOLD', 'BLOCKED'];

const useWritable = () => {
  const { can, me } = useAuth();
  return can('inventory:manage') && me?.subscription?.access !== 'READ_ONLY';
};

// ------------------------------------------------------------------ list (all buildings / one project)

function BuildingsTable({ rows }: { rows: BuildingDto[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Building</Th>
          <Th>Project</Th>
          <Th>Floors</Th>
          <Th className="text-right">Units</Th>
          <Th className="text-right">Available</Th>
          <Th className="text-right">Booked</Th>
          <Th className="text-right">Sold</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.id} className="hover:bg-muted/40">
            <Td>
              <Link to={`/buildings/${b.id}`} className="font-medium text-primary hover:underline">
                {b.name}
              </Link>
              <span className="ml-2 font-mono text-xs text-slate-500">{b.code}</span>
              {b.archivedAt && <StatusBadge status="ARCHIVED" />}
            </Td>
            <Td>{b.projectName}</Td>
            <Td className="whitespace-nowrap">
              G + {b.floorsAboveGround}
              {b.basements ? ` · ${b.basements} basement${b.basements > 1 ? 's' : ''}` : ''}
            </Td>
            <Td className="text-right tabular">{b.units.total}</Td>
            <Td className="text-right tabular text-emerald-700">{b.units.available}</Td>
            <Td className="text-right tabular text-blue-700">{b.units.booked}</Td>
            <Td className="text-right tabular">{b.units.sold}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** Card on the project page. */
export function BuildingsPanel({ project }: { project: ProjectDto }) {
  const writable = useWritable();
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ['buildings', project.id],
    queryFn: () => api.get<Paginated<BuildingDto>>(`/buildings?projectId=${project.id}&pageSize=100`),
  });
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Buildings &amp; towers</CardTitle>
        {writable && !project.archivedAt && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Building
          </Button>
        )}
      </CardHeader>
      {q.isLoading ? (
        <LoadingSkeleton rows={2} />
      ) : q.data?.data.length ? (
        <BuildingsTable rows={q.data.data} />
      ) : (
        <p className="px-5 py-6 text-sm text-muted-foreground">No buildings. Apartment and commercial projects usually have one per tower or block.</p>
      )}
      <BuildingDialog open={adding} onClose={() => setAdding(false)} projectId={project.id} />
    </Card>
  );
}

export function BuildingsPage() {
  const writable = useWritable();
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [projectId, setProjectId] = useState('');
  const [archived, setArchived] = useState(false);
  const term = useDebounced(search);
  const projects = useQuery({ queryKey: ['projects', 'all'], queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100') });
  const q = useQuery({
    queryKey: ['buildings', 'list', page, term, projectId, archived],
    queryFn: () => api.get<Paginated<BuildingDto>>(`/buildings${qs({ page, pageSize: 25, search: term, projectId, archived: archived ? 'true' : undefined })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title="Buildings"
        description="Towers and blocks with their floors and units. Open a building to see every unit floor by floor."
        actions={
          writable && (
            <Button onClick={() => setAdding(true)} disabled={!projects.data?.data.length}>
              <Plus /> New building
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search name or code" />
          <Select className="w-56" value={projectId} onChange={(e) => (setProjectId(e.target.value), setPage(1))} aria-label="Project">
            <option value="">All projects</option>
            {projects.data?.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={archived} onChange={(e) => (setArchived(e.target.checked), setPage(1))} /> Show archived
          </label>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data!.data.length ? (
          <EmptyState icon={Building2} title={archived ? 'No archived buildings' : 'No buildings yet'} description="Add a tower or block to a project, then create its units floor by floor." />
        ) : (
          <>
            <BuildingsTable rows={q.data!.data} />
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <BuildingDialog open={adding} onClose={() => setAdding(false)} projects={projects.data?.data.filter((p) => !p.archivedAt)} />
    </>
  );
}

// ------------------------------------------------------------------ create / edit building

type BIn = z.input<typeof buildingSchema>;
type BOut = z.output<typeof buildingSchema>;

function BuildingDialog({
  open,
  onClose,
  projectId,
  projects,
  building,
}: {
  open: boolean;
  onClose: () => void;
  projectId?: string;
  projects?: ProjectDto[];
  building?: BuildingDto;
}) {
  const defaults: BIn = building
    ? { projectId: building.projectId, name: building.name, code: building.code, floorsAboveGround: building.floorsAboveGround, basements: building.basements, description: building.description }
    : { projectId: projectId ?? '', name: '', code: '', floorsAboveGround: 10, basements: 0, description: '' };
  const form = useForm<BIn, unknown, BOut>({ resolver: zodResolver(buildingSchema), values: defaults });
  const m = useCrudMutation(
    (v: BOut) => (building ? api.patch(`/buildings/${building.id}`, { ...v, projectId: undefined }) : api.post('/buildings', v)),
    {
      success: building ? 'Building updated.' : 'Building added.',
      invalidate: [['buildings'], ['building-grid'], ['project']],
      onSuccess: () => (form.reset(), onClose()),
    },
  );
  const e = form.formState.errors;
  const num = { setValueAs: (v: string) => (v === '' ? undefined : Number(v)) };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={building ? 'Edit building' : 'New building'}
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
      <div className="grid gap-4 sm:grid-cols-2">
        {projects && !building && (
          <FormField label="Project" required error={e.projectId?.message} className="sm:col-span-2">
            <Select {...form.register('projectId')}>
              <option value="">Choose…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField label="Name" required error={e.name?.message}>
          <Input {...form.register('name')} placeholder="Tower A" />
        </FormField>
        <FormField label="Code" required error={e.code?.message} hint="Used in unit codes, e.g. TA-1201.">
          <Input {...form.register('code')} placeholder="TA" />
        </FormField>
        <FormField label="Floors above ground" required error={e.floorsAboveGround?.message} hint="12 means Ground + 12 floors.">
          <Input type="number" min={0} max={200} {...form.register('floorsAboveGround', num)} />
        </FormField>
        <FormField label="Basements" error={e.basements?.message}>
          <Input type="number" min={0} max={5} {...form.register('basements', num)} />
        </FormField>
        <FormField label="Description" className="sm:col-span-2">
          <Textarea rows={2} {...form.register('description')} />
        </FormField>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ tower view

export function BuildingDetailPage() {
  const { id = '' } = useParams();
  const { can, me } = useAuth();
  const writable = useWritable();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<BuildingUnitCell | null>(null);
  const [editing, setEditing] = useState(false);
  const [addingUnits, setAddingUnits] = useState(false);
  const [archiving, setArchiving] = useState<'archive' | 'restore' | null>(null);
  const q = useQuery({ queryKey: ['building-grid', id], queryFn: () => api.get<BuildingGridDto>(`/buildings/${id}/grid`) });
  const lifecycle = useCrudMutation((v: { kind: 'archive' | 'restore'; reason: string }) => api.post(`/buildings/${id}/${v.kind}`, { reason: v.reason }), {
    success: 'Saved.',
    invalidate: [['building-grid', id], ['buildings']],
    onSuccess: () => setArchiving(null),
  });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { building: b, floors } = q.data!;
  const current = selected ? (floors.flatMap((f) => f.units).find((u) => u.id === selected.id) ?? null) : null;
  const widest = Math.max(1, ...floors.map((f) => f.units.length));
  const canEdit = writable && !b.archivedAt;
  const readOnly = me?.subscription?.access === 'READ_ONLY';

  return (
    <>
      <Link to={`/projects/${b.projectId}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {b.projectName}
      </Link>
      <PageHeader
        title={b.name}
        description={`${b.code} · Ground + ${b.floorsAboveGround}${b.basements ? ` · ${b.basements} basement${b.basements > 1 ? 's' : ''}` : ''} · ${b.units.total} units`}
        actions={
          writable && (
            <>
              {b.archivedAt ? (
                <Button variant="outline" onClick={() => setArchiving('restore')}>
                  <RotateCcw /> Restore
                </Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setArchiving('archive')}>
                    <Archive /> Archive
                  </Button>
                  <Button variant="outline" onClick={() => setEditing(true)}>
                    <Pencil /> Edit
                  </Button>
                  <Button onClick={() => setAddingUnits(true)}>
                    <Layers /> Add units
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      {b.archivedAt && <p className="mb-4 rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-900">This building is archived. Restore it to add or change units.</p>}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Units" value={b.units.total} icon={Building2} tone="blue" />
        <StatCard label="Available" value={b.units.available} icon={Building2} tone="green" />
        <StatCard label="Reserved / booked" value={b.units.booked} icon={Building2} tone="amber" />
        <StatCard label="Sold" value={b.units.sold} icon={Building2} tone="slate" />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <Card className="min-w-0 p-4">
          <div className="mb-4 flex flex-wrap items-center gap-3 text-xs text-slate-600">
            {LEGEND.map((s) => (
              <span key={s} className="flex items-center gap-1.5">
                <span className={cn('size-3 rounded-sm border', CELL[s])} /> {humanize(s)}
              </span>
            ))}
          </div>
          {b.units.total === 0 ? (
            <EmptyState
              icon={Layers}
              title="No units yet"
              description="Create all units of a floor range in one go – numbers like 101, 102 … are generated for you."
              action={canEdit && <Button onClick={() => setAddingUnits(true)}><Plus /> Add units</Button>}
            />
          ) : (
            <div className="overflow-x-auto">
              <div className="min-w-fit space-y-1.5">
                {floors.map((f) => (
                  <div key={f.floor} className="flex items-stretch gap-1.5">
                    <div className="sticky left-0 z-10 flex w-24 shrink-0 items-center rounded-md bg-slate-100 px-2 text-xs font-medium text-slate-700">{f.label}</div>
                    <div className="grid flex-1 gap-1.5" style={{ gridTemplateColumns: `repeat(${widest}, minmax(4.25rem, 1fr))` }}>
                      {f.units.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => setSelected(u)}
                          title={`${u.propertyCode} · ${humanize(u.status)}`}
                          className={cn(
                            'rounded-md border px-1.5 py-1.5 text-left transition',
                            CELL[u.status],
                            current?.id === u.id && 'ring-2 ring-blue-600 ring-offset-1',
                          )}
                        >
                          <div className="text-[0.8rem] font-semibold leading-tight">{u.unitNumber ?? u.propertyCode}</div>
                          <div className="text-[0.68rem] leading-tight opacity-80">{compactINR(u.totalPrice)}</div>
                        </button>
                      ))}
                      {f.units.length === 0 && <div className="rounded-md border border-dashed border-slate-200 px-2 py-2 text-xs text-slate-400">No units</div>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
        <Card className="h-fit xl:sticky xl:top-4">
          <CardHeader>
            <CardTitle>{current ? `Unit ${current.unitNumber ?? current.propertyCode}` : 'Select a unit'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {current ? (
              <>
                <Row k="Code" v={current.propertyCode} />
                <Row k="Type" v={humanize(current.propertyType)} />
                <Row k="Status" v={<StatusBadge status={current.status} />} />
                <Row k="Area" v={`${Number(current.area).toLocaleString('en-IN')} ${current.areaUnit.toLowerCase()}`} />
                <Row k="Price" v={formatINR(current.totalPrice, { decimals: false })} />
                <div className="flex flex-col gap-2 pt-3">
                  <Link to={`/inventory/${current.id}`}>
                    <Button size="sm" variant="outline" className="w-full">
                      Unit details
                    </Button>
                  </Link>
                  {current.status === 'AVAILABLE' && can('bookings:manage') && !readOnly && (
                    <Button size="sm" onClick={() => navigate(`/bookings/new?propertyId=${current.id}`)}>
                      Book this unit
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">Click a unit to see its details or book it.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <BuildingDialog open={editing} onClose={() => setEditing(false)} building={b} />
      <UnitsDialog open={addingUnits} onClose={() => setAddingUnits(false)} building={b} />
      <ConfirmDialog
        open={!!archiving}
        title={archiving === 'archive' ? `Archive ${b.name}?` : `Restore ${b.name}?`}
        message={
          archiving === 'archive'
            ? 'The building is hidden from lists and no units can be added. Its units and their bookings are kept. Buildings with reserved or booked units cannot be archived.'
            : 'The building becomes active again.'
        }
        confirmLabel={archiving === 'archive' ? 'Archive' : 'Restore'}
        destructive={archiving === 'archive'}
        requireReason
        pending={lifecycle.isPending}
        onConfirm={(reason) => archiving && lifecycle.mutate({ kind: archiving, reason })}
        onClose={() => setArchiving(null)}
      />
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

// ------------------------------------------------------------------ bulk units

type UIn = z.input<typeof bulkUnitsSchema>;
type UOut = z.output<typeof bulkUnitsSchema>;

function UnitsDialog({ open, onClose, building }: { open: boolean; onClose: () => void; building: BuildingDto }) {
  const form = useForm<UIn, unknown, UOut>({
    resolver: zodResolver(bulkUnitsSchema),
    defaultValues: { floorFrom: 1, floorTo: building.floorsAboveGround, unitsPerFloor: 4, propertyType: 'FLAT', area: '', areaUnit: 'SQFT', ratePerUnit: '', codePrefix: building.code },
  });
  const m = useCrudMutation((v: UOut) => api.post<{ created: number }>(`/buildings/${building.id}/units`, v), {
    success: 'Units created.',
    invalidate: [['building-grid', building.id], ['buildings'], ['properties'], ['dashboard']],
    onSuccess: () => onClose(),
  });
  const v = form.watch();
  const e = form.formState.errors;
  const num = { setValueAs: (x: string) => (x === '' ? undefined : Number(x)) };
  const floors = Number(v.floorTo) - Number(v.floorFrom) + 1;
  const count = floors > 0 && Number(v.unitsPerFloor) > 0 ? floors * Number(v.unitsPerFloor) : 0;
  const prefix = (v.codePrefix || building.code).toUpperCase();
  const example =
    count > 0
      ? `${prefix}-${unitNumberFor(Number(v.floorFrom), 1)} … ${prefix}-${unitNumberFor(Number(v.floorTo), Number(v.unitsPerFloor))}`
      : '—';
  const floorOptions = Array.from({ length: building.floorsAboveGround + building.basements + 1 }, (_, i) => building.floorsAboveGround - i);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Add units to ${building.name}`}
      description="Creates every unit in the floor range with the same size and rate. You can edit individual units afterwards."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((x) => m.mutate(x))} disabled={m.isPending || count === 0}>
            {m.isPending && <Loader2 className="animate-spin" />} Create {count > 0 ? count : ''} units
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="From floor" required error={e.floorFrom?.message}>
          <Select {...form.register('floorFrom', num)}>
            {[...floorOptions].reverse().map((f) => (
              <option key={f} value={f}>
                {floorLabel(f)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="To floor" required error={e.floorTo?.message}>
          <Select {...form.register('floorTo', num)}>
            {floorOptions.map((f) => (
              <option key={f} value={f}>
                {floorLabel(f)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Units per floor" required error={e.unitsPerFloor?.message}>
          <Input type="number" min={1} max={50} {...form.register('unitsPerFloor', num)} />
        </FormField>
        <FormField label="Type" required>
          <Select {...form.register('propertyType')}>
            {UNIT_PROPERTY_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Area (each)" required error={e.area?.message}>
          <Input inputMode="decimal" {...form.register('area')} placeholder="1200" />
        </FormField>
        <FormField label="Area unit" required>
          <Select {...form.register('areaUnit')}>
            {AREA_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Carpet area" error={e.carpetArea?.message}>
          <Input inputMode="decimal" {...form.register('carpetArea', { setValueAs: (x: string) => (x === '' ? null : x) })} />
        </FormField>
        <FormField label="Rate (₹ per area unit)" required error={e.ratePerUnit?.message}>
          <Input inputMode="decimal" {...form.register('ratePerUnit')} placeholder="5500" />
        </FormField>
        <FormField label="Code prefix" error={e.codePrefix?.message}>
          <Input {...form.register('codePrefix')} />
        </FormField>
      </div>
      <p className="mt-4 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
        {count > 0 ? (
          <>
            <b>{count}</b> units · codes {example}
            {v.area && v.ratePerUnit && Number(v.area) > 0 && Number(v.ratePerUnit) > 0 && v.areaUnit && (
              <> · about {formatINR(String(Number(v.area) * Number(v.ratePerUnit)), { decimals: false })} each (rate in the same unit)</>
            )}
          </>
        ) : (
          'Choose a valid floor range.'
        )}
      </p>
    </Dialog>
  );
}
