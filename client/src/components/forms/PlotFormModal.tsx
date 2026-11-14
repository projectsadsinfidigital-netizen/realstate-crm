import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { plotSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, multiplyArea, paiseToInput, toPaise } from '@/lib/money';
import type { Plot } from '@/mock/types';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

const formSchema = plotSchema.extend({ status: z.enum(['AVAILABLE', 'BLOCKED']).optional() });
type FormIn = z.input<typeof formSchema>;

export function PlotFormModal({ open, onClose, plot, projectId, onSaved }: { open: boolean; onClose: () => void; plot?: Plot; projectId?: string; onSaved?: (p: Plot) => void }) {
  const { data: projects } = useApi(() => api.projects.listProjects(), []);
  const { run, busy, fieldErrors } = useAction();
  const committed = plot && (plot.status === 'BOOKED' || plot.status === 'SOLD');
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof formSchema>>({ resolver: zodResolver(formSchema) });

  useEffect(() => {
    if (!open) return;
    reset(
      plot
        ? {
            projectId: plot.projectId,
            plotNumber: plot.plotNumber,
            areaSqFt: String(plot.areaSqFt),
            pricePerSqFt: paiseToInput(plot.pricePerSqFtPaise),
            facing: plot.facing ?? '',
            notes: plot.notes ?? '',
            status: plot.status === 'BLOCKED' ? 'BLOCKED' : plot.status === 'AVAILABLE' ? 'AVAILABLE' : undefined,
          }
        : { projectId: projectId ?? '', plotNumber: '', areaSqFt: '', pricePerSqFt: '', facing: '', notes: '' },
    );
  }, [open, plot, projectId, reset]);

  const area = watch('areaSqFt');
  const rate = watch('pricePerSqFt');
  let preview: string | null = null;
  try {
    if (area && rate && Number(area) > 0) preview = formatINR(multiplyArea(Number(area), toPaise(String(rate))), { exact: true });
  } catch {
    preview = null;
  }

  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];

  const submit = handleSubmit(async (v) => {
    const saved = await run(() => (plot ? api.plots.updatePlot(plot.id, v) : api.plots.createPlot(v)), plot ? 'Plot updated' : 'Plot added', `Plot ${v.plotNumber} saved.`);
    onSaved?.(saved);
    onClose();
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={plot ? `Edit plot ${plot.plotNumber}` : 'Add plot'}
      description={plot ? undefined : 'New plots are created as Available.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {plot ? 'Save changes' : 'Add plot'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <SelectField
          label="Project"
          required
          className="sm:col-span-2"
          disabled={!!plot}
          placeholder="Select project"
          options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))}
          error={err('projectId')}
          {...register('projectId')}
        />
        <TextField label="Plot number" required placeholder="e.g. C-7" error={err('plotNumber')} {...register('plotNumber')} />
        <SelectField label="Facing" placeholder="Not specified" options={['East', 'West', 'North', 'South', 'North-East', 'North-West', 'South-East', 'South-West'].map((f) => ({ value: f, label: f }))} {...register('facing')} />
        <TextField label="Plot area" required suffix="sq ft" inputMode="decimal" disabled={committed} error={err('areaSqFt')} {...register('areaSqFt')} />
        <TextField label="Price per sq ft" required prefix="₹" inputMode="decimal" disabled={committed} error={err('pricePerSqFt')} {...register('pricePerSqFt')} />
        <div className="rounded-lg bg-navy-50 px-4 py-3 sm:col-span-2">
          <p className="text-xs text-ink-3">Total plot price (area × rate, calculated on save)</p>
          <p className="text-lg font-semibold tabular-nums text-navy-800">{preview ?? '—'}</p>
          {committed && <p className="mt-1 text-xs text-amber-700">Area and price are locked because this plot is {plot!.status.toLowerCase()}.</p>}
        </div>
        {plot && !committed && (
          <SelectField
            label="Availability"
            className="sm:col-span-2"
            options={[
              { value: 'AVAILABLE', label: 'Available for booking' },
              { value: 'BLOCKED', label: 'Blocked (not for sale)' },
            ]}
            {...register('status')}
          />
        )}
        <TextAreaField label="Notes" className="sm:col-span-2" placeholder="Corner plot, near garden…" {...register('notes')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const bulkSchema = z.object({
  prefix: z.string().max(6),
  startNumber: z.coerce.number<string>().int().min(1, 'Min 1'),
  count: z.coerce.number<string>().int().min(1, 'Min 1').max(500, 'Max 500'),
  areaSqFt: plotSchema.shape.areaSqFt,
  pricePerSqFt: plotSchema.shape.pricePerSqFt,
});

export function BulkPlotsModal({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  const { run, busy, fieldErrors } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<z.input<typeof bulkSchema>, unknown, z.output<typeof bulkSchema>>({ resolver: zodResolver(bulkSchema) });
  useEffect(() => {
    if (open) reset({ prefix: 'P-', startNumber: '1', count: '10', areaSqFt: '1500', pricePerSqFt: '' });
  }, [open, reset]);
  const submit = handleSubmit(async (v) => {
    await run(() => api.plots.bulkCreatePlots({ ...v, projectId }), (r) => `${r.length} plots generated`);
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Generate plots"
      description="Create a series of plots with the same area and rate. You can edit individual plots afterwards."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Generate
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3" noValidate>
        <TextField label="Prefix" {...register('prefix')} error={errors.prefix?.message} />
        <TextField label="Start number" inputMode="numeric" {...register('startNumber')} error={errors.startNumber?.message} />
        <TextField label="Number of plots" inputMode="numeric" {...register('count')} error={errors.count?.message} />
        <TextField label="Area" suffix="sq ft" className="sm:col-span-1" {...register('areaSqFt')} error={errors.areaSqFt?.message ?? fieldErrors.areaSqFt} />
        <TextField label="Rate per sq ft" prefix="₹" className="sm:col-span-2" {...register('pricePerSqFt')} error={errors.pricePerSqFt?.message ?? fieldErrors.pricePerSqFt} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
