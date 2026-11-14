import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { bookingSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { toDateInput } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

type FormIn = z.input<typeof bookingSchema>;

export function BookingFormModal({ open, onClose, plotId, customerId }: { open: boolean; onClose: () => void; plotId?: string; customerId?: string }) {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const nav = useNavigate();
  const { run, busy, fieldErrors } = useAction();
  const [projectId, setProjectId] = useState('');
  const { data: customers } = useApi(() => api.customers.customerOptions(), [open]);
  const { data: projects } = useApi(() => api.projects.listProjects(), []);
  const { data: plots } = useApi(() => (projectId ? api.plots.listPlots({ projectId, status: 'AVAILABLE', pageSize: 200 }) : Promise.resolve(undefined)), [projectId, open]);
  const { data: brokers } = useApi(() => (isAdmin ? api.brokers.brokerOptions({ activeOnly: true, sponsorsOnly: true }) : Promise.resolve([])), [isAdmin]);
  const { data: presetPlot } = useApi(() => (plotId ? api.plots.getPlot(plotId) : Promise.resolve(undefined)), [plotId]);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof bookingSchema>>({ resolver: zodResolver(bookingSchema) });

  useEffect(() => {
    if (!open) return;
    reset({ customerId: customerId ?? '', plotId: plotId ?? '', brokerId: undefined, bookingAmount: '', bookingDate: toDateInput(new Date().toISOString()), remarks: '' });
    if (!plotId) setProjectId('');
  }, [open, plotId, customerId, reset]);

  useEffect(() => {
    if (presetPlot) setProjectId(presetPlot.plot.projectId);
  }, [presetPlot]);

  const selectedPlotId = watch('plotId');
  const selectedCustomer = watch('customerId');
  const plot = selectedPlotId ? (plots?.items.find((p) => p.id === selectedPlotId) ?? (presetPlot && presetPlot.plot.id === selectedPlotId ? presetPlot.plot : undefined)) : undefined;
  const cust = customers?.find((c) => c.id === selectedCustomer);

  useEffect(() => {
    if (plot && !watch('bookingAmount')) setValue('bookingAmount', String(Math.round(plot.totalPricePaise / 100 / 10 / 10000) * 10000));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plot?.id]);

  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    const b = await run(() => api.bookings.createBooking(v), (r) => `Booking ${r.code} created`, 'The plot is now on hold pending admin approval.');
    onClose();
    nav(`/bookings/${b.id}`);
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="New booking"
      description="The plot is placed on hold immediately; an administrator approves the booking."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Create booking
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <SelectField
          label="Customer"
          required
          className="sm:col-span-2"
          placeholder="Select customer"
          options={(customers ?? []).map((c) => ({ value: c.id, label: c.label }))}
          error={err('customerId')}
          hint={cust && cust.kycStatus !== 'VERIFIED' ? `KYC is ${cust.kycStatus.toLowerCase()} – commission will only be generated after KYC verification.` : undefined}
          {...register('customerId')}
        />
        <SelectField
          label="Project"
          required
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setValue('plotId', '');
            setValue('bookingAmount', '');
          }}
          placeholder="Select project"
          options={(projects ?? []).filter((p) => p.status === 'ACTIVE').map((p) => ({ value: p.id, label: p.name }))}
        />
        <SelectField
          label="Available plot"
          required
          disabled={!projectId}
          placeholder={projectId ? `${plots?.items.length ?? 0} available` : 'Choose a project first'}
          options={[
            ...(presetPlot && presetPlot.plot.status === 'AVAILABLE' && !plots?.items.some((p) => p.id === presetPlot.plot.id) ? [presetPlot.plot] : []),
            ...(plots?.items ?? []),
          ].map((p) => ({ value: p.id, label: `${p.plotNumber} · ${p.areaSqFt} sq ft · ${formatINR(p.totalPricePaise)}` }))}
          error={err('plotId')}
          {...register('plotId')}
        />
        {isAdmin && (
          <SelectField
            label="Selling broker"
            className="sm:col-span-2"
            placeholder="Customer's assigned broker"
            options={(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))}
            error={err('brokerId')}
            {...register('brokerId', { setValueAs: (v) => (v === '' ? undefined : v) })}
          />
        )}
        {plot && (
          <div className="grid grid-cols-3 gap-3 rounded-lg bg-navy-50 p-4 text-sm sm:col-span-2">
            <div>
              <p className="text-xs text-ink-3">Area</p>
              <p className="font-semibold">{plot.areaSqFt} sq ft</p>
            </div>
            <div>
              <p className="text-xs text-ink-3">Rate</p>
              <p className="font-semibold">{formatINR(plot.pricePerSqFtPaise)}/sq ft</p>
            </div>
            <div>
              <p className="text-xs text-ink-3">Plot price</p>
              <p className="font-semibold text-navy-800">{formatINR(plot.totalPricePaise)}</p>
            </div>
          </div>
        )}
        <TextField label="Booking amount" required prefix="₹" inputMode="decimal" error={err('bookingAmount')} hint="Record the actual payment separately under Transactions." {...register('bookingAmount')} />
        <TextField label="Booking date" type="date" required error={err('bookingDate')} {...register('bookingDate')} />
        <TextAreaField label="Remarks" className="sm:col-span-2" {...register('remarks')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
