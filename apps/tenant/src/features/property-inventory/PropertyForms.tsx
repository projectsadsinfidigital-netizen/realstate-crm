import { useQuery } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Loader2 } from 'lucide-react';
import {
  AREA_UNITS,
  PROPERTY_TYPES,
  SQFT_PER_UNIT,
  bulkPlotsSchema,
  humanize,
  propertySchema,
  type AreaUnit,
  type BuildingDto,
  type LayoutDto,
  type Paginated,
  type ProjectDto,
  type PropertyDto,
} from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Input } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { areaLabel, formatINR } from '@rems/utils/format';
import { api } from '@rems/ui/services/api';

/** Display-only estimate; the server computes the authoritative price. */
function estimate(area?: unknown, areaUnit?: AreaUnit, rate?: unknown, rateUnit?: AreaUnit) {
  const a = Number(area);
  const r = Number(rate);
  if (!a || !r || !areaUnit) return null;
  return (a * Number(SQFT_PER_UNIT[areaUnit])) / Number(SQFT_PER_UNIT[rateUnit ?? areaUnit]) * r;
}

export function useProjectsAndLayouts(projectId?: string) {
  const projects = useQuery({
    queryKey: ['projects', 'all'],
    queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100'),
  });
  const layouts = useQuery({
    queryKey: ['layouts', projectId],
    queryFn: () => api.get<{ data: LayoutDto[] }>(`/layouts?projectId=${projectId}&pageSize=100`),
    enabled: !!projectId,
  });
  const buildings = useQuery({
    queryKey: ['buildings', projectId],
    queryFn: () => api.get<{ data: BuildingDto[] }>(`/buildings?projectId=${projectId}&pageSize=100`),
    enabled: !!projectId,
  });
  return { projects: projects.data?.data ?? [], layouts: layouts.data?.data ?? [], buildings: buildings.data?.data ?? [] };
}

type In = z.input<typeof propertySchema>;
type Out = z.output<typeof propertySchema>;

const UnitSelect = (props: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <Select {...props}>
    {AREA_UNITS.map((u) => (
      <option key={u} value={u}>
        {areaLabel[u]}
      </option>
    ))}
  </Select>
);

export function PropertyFormDialog({
  open,
  onClose,
  property,
  defaultProjectId,
  defaultLayoutId,
}: {
  open: boolean;
  onClose: () => void;
  property?: PropertyDto;
  defaultProjectId?: string;
  defaultLayoutId?: string;
}) {
  const locked = property && ['RESERVED', 'BOOKED', 'SOLD'].includes(property.status);
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(propertySchema),
    values: property
      ? {
          projectId: property.projectId,
          layoutId: property.layoutId,
          buildingId: property.buildingId,
          propertyCode: property.propertyCode,
          propertyType: property.propertyType,
          plotNumber: property.plotNumber ?? '',
          unitNumber: property.unitNumber ?? '',
          block: property.block ?? '',
          floorNumber: property.floorNumber,
          area: property.area,
          areaUnit: property.areaUnit,
          carpetArea: property.carpetArea,
          builtUpArea: property.builtUpArea,
          ratePerUnit: property.ratePerUnit,
          rateUnit: property.rateUnit,
          facing: property.facing ?? '',
          commercialUsage: property.commercialUsage ?? '',
          description: property.description ?? '',
        }
      : {
          projectId: defaultProjectId ?? '',
          layoutId: defaultLayoutId ?? null,
          propertyCode: '',
          propertyType: 'PLOT',
          area: '',
          areaUnit: 'SQFT',
          ratePerUnit: '',
          rateUnit: 'SQFT',
        },
  });
  const [projectId, type, area, areaUnit, rate, rateUnit, buildingId] = useWatch({
    control: form.control,
    name: ['projectId', 'propertyType', 'area', 'areaUnit', 'ratePerUnit', 'rateUnit', 'buildingId'],
  });
  const { projects, layouts, buildings } = useProjectsAndLayouts(projectId || undefined);
  const est = estimate(area, areaUnit, rate, rateUnit);

  const m = useCrudMutation(
    (v: Out) => {
      if (!property) return api.post<PropertyDto>('/properties', v);
      const { projectId: _p, ...rest } = v;
      return api.patch<PropertyDto>(`/properties/${property.id}`, locked ? { ...rest, area: undefined, areaUnit: undefined, ratePerUnit: undefined, rateUnit: undefined } : rest);
    },
    {
      success: property ? 'Property updated.' : 'Property added.',
      invalidate: [['properties'], ['property'], ['project'], ['dashboard'], ['history']],
      onSuccess: () => {
        onClose();
        if (!property) form.reset();
      },
    },
  );
  const e = form.formState.errors;
  const isFlat = ['FLAT', 'APARTMENT'].includes(type);
  const isCommercial = ['COMMERCIAL_SHOP', 'OFFICE'].includes(type);
  const isLand = ['PLOT', 'LAND'].includes(type);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={property ? `Edit ${property.propertyCode}` : 'Add property'}
      size="lg"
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
      <form className="grid gap-4 sm:grid-cols-3" onSubmit={(ev) => ev.preventDefault()}>
        <FormField label="Project" required error={e.projectId?.message} className="sm:col-span-2">
          <Select {...form.register('projectId')} disabled={!!property}>
            <option value="">Select project…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName} ({p.projectCode})
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Layout">
          <Select {...form.register('layoutId', { setValueAs: (v) => v || null })} disabled={!projectId}>
            <option value="">No layout</option>
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.layoutName}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Property code" required error={e.propertyCode?.message} hint="Unique, e.g. SM-A-12">
          <Input {...form.register('propertyCode')} />
        </FormField>
        <FormField label="Type" required>
          <Select {...form.register('propertyType')}>
            {PROPERTY_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
        </FormField>
        {isLand && (
          <FormField label="Plot / survey no." required error={e.plotNumber?.message}>
            <Input {...form.register('plotNumber')} />
          </FormField>
        )}
        {(isFlat || isCommercial || type === 'OTHER') && (
          <FormField label={isCommercial ? 'Shop / office no.' : 'Unit no.'} required={type !== 'OTHER'} error={e.unitNumber?.message}>
            <Input {...form.register('unitNumber')} />
          </FormField>
        )}
        {(isFlat || isCommercial) && (
          <>
            {buildings.length > 0 && (
              <FormField label="Building" error={e.buildingId?.message}>
                <Select {...form.register('buildingId', { setValueAs: (v) => v || null })}>
                  <option value="">No building</option>
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
            {!buildingId && (
              <FormField label="Tower / block" error={e.block?.message} hint={buildings.length ? 'Only if it is not one of the buildings.' : undefined}>
                <Input {...form.register('block')} />
              </FormField>
            )}
            <FormField label="Floor" error={e.floorNumber?.message}>
              <Input type="number" {...form.register('floorNumber', { setValueAs: (v) => (v === '' || v === null ? null : Number(v)) })} />
            </FormField>
          </>
        )}

        <FormField label="Area" required error={e.area?.message} className={locked ? 'opacity-60' : ''}>
          <Input inputMode="decimal" {...form.register('area')} disabled={locked} />
        </FormField>
        <FormField label="Area unit" required>
          <UnitSelect {...form.register('areaUnit')} disabled={locked} />
        </FormField>
        <div />
        <FormField label="Rate (₹)" required error={e.ratePerUnit?.message}>
          <Input inputMode="decimal" {...form.register('ratePerUnit')} disabled={locked} />
        </FormField>
        <FormField label="Rate per" required>
          <UnitSelect {...form.register('rateUnit')} disabled={locked} />
        </FormField>
        <div className="flex flex-col justify-end rounded-md bg-muted px-3 py-2 text-sm">
          <span className="text-xs text-muted-foreground">Total price {locked ? '(locked)' : '(calculated)'}</span>
          <span className="font-semibold">{locked ? formatINR(property!.totalPrice) : est !== null ? formatINR(est) : '—'}</span>
        </div>

        {(isFlat || isCommercial) && (
          <>
            <FormField label="Carpet area" error={e.carpetArea?.message}>
              <Input inputMode="decimal" {...form.register('carpetArea', { setValueAs: (v) => v || null })} />
            </FormField>
            <FormField label="Built-up area" error={e.builtUpArea?.message}>
              <Input inputMode="decimal" {...form.register('builtUpArea', { setValueAs: (v) => v || null })} />
            </FormField>
          </>
        )}
        <FormField label="Facing" error={e.facing?.message}>
          <Input {...form.register('facing')} placeholder="East" />
        </FormField>
        {isCommercial && (
          <FormField label="Commercial usage" error={e.commercialUsage?.message}>
            <Input {...form.register('commercialUsage')} placeholder="Retail, clinic…" />
          </FormField>
        )}
        <FormField label="Description" className="sm:col-span-3" error={e.description?.message}>
          <Textarea {...form.register('description')} />
        </FormField>
      </form>
    </Dialog>
  );
}

type BIn = z.input<typeof bulkPlotsSchema>;
type BOut = z.output<typeof bulkPlotsSchema>;

export function BulkPlotsDialog({ open, onClose, defaultProjectId }: { open: boolean; onClose: () => void; defaultProjectId?: string }) {
  const form = useForm<BIn, unknown, BOut>({
    resolver: zodResolver(bulkPlotsSchema),
    defaultValues: { projectId: defaultProjectId ?? '', layoutId: null, codePrefix: '', from: 1, to: 10, area: '', areaUnit: 'SQFT', ratePerUnit: '', rateUnit: 'SQFT' },
  });
  const [projectId, from, to, prefix, area, areaUnit, rate, rateUnit] = useWatch({
    control: form.control,
    name: ['projectId', 'from', 'to', 'codePrefix', 'area', 'areaUnit', 'ratePerUnit', 'rateUnit'],
  });
  const { projects, layouts } = useProjectsAndLayouts(projectId || undefined);
  const est = estimate(area, areaUnit, rate, rateUnit);
  const count = Number(to) - Number(from) + 1;
  const m = useCrudMutation((v: BOut) => api.post<{ created: number }>('/properties/bulk', v), {
    invalidate: [['properties'], ['project'], ['dashboard']],
    onSuccess: () => onClose(),
    success: 'Plots created.',
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Generate plots"
      description="Creates a numbered series of plots with the same size and rate."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Create {count > 0 ? count : ''} plots
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="Project" required error={e.projectId?.message} className="sm:col-span-2">
          <Select {...form.register('projectId')}>
            <option value="">Select project…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Layout">
          <Select {...form.register('layoutId', { setValueAs: (v) => v || null })}>
            <option value="">No layout</option>
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.layoutName}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Code prefix" required error={e.codePrefix?.message} hint={prefix ? `Codes: ${String(prefix).toUpperCase()}-${from}…` : 'e.g. SM-A'}>
          <Input {...form.register('codePrefix')} />
        </FormField>
        <FormField label="From plot no." required error={e.from?.message}>
          <Input type="number" min={1} {...form.register('from', { valueAsNumber: true })} />
        </FormField>
        <FormField label="To plot no." required error={e.to?.message}>
          <Input type="number" min={1} {...form.register('to', { valueAsNumber: true })} />
        </FormField>
        <FormField label="Area per plot" required error={e.area?.message}>
          <Input inputMode="decimal" {...form.register('area')} />
        </FormField>
        <FormField label="Area unit">
          <UnitSelect {...form.register('areaUnit')} />
        </FormField>
        <FormField label="Facing">
          <Input {...form.register('facing')} />
        </FormField>
        <FormField label="Rate (₹)" required error={e.ratePerUnit?.message}>
          <Input inputMode="decimal" {...form.register('ratePerUnit')} />
        </FormField>
        <FormField label="Rate per">
          <UnitSelect {...form.register('rateUnit')} />
        </FormField>
        <div className="flex flex-col justify-end rounded-md bg-muted px-3 py-2 text-sm">
          <span className="text-xs text-muted-foreground">Price per plot</span>
          <span className="font-semibold">{est !== null ? formatINR(est) : '—'}</span>
        </div>
      </div>
    </Dialog>
  );
}
