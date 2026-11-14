import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { humanize, LEAD_SOURCES, LEAD_TEMPERATURES, leadSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { paiseToInput } from '@/lib/money';
import type { Lead } from '@/mock/types';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

type FormIn = z.input<typeof leadSchema>;

const SOURCE_LABEL = (s: string) => (s === 'FACEBOOK_ADS' ? 'Facebook / Instagram ads' : s === 'GOOGLE_ADS' ? 'Google ads' : s === 'PROPERTY_PORTAL' ? 'Property portal (99acres, MagicBricks…)' : humanize(s));

export function LeadFormModal({ open, onClose, lead }: { open: boolean; onClose: () => void; lead?: Lead }) {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const nav = useNavigate();
  const { run, busy, fieldErrors } = useAction();
  const { data: projects } = useApi(() => (open ? api.projects.listProjects() : Promise.resolve([])), [open]);
  const { data: brokers } = useApi(() => (open && isAdmin ? api.brokers.brokerOptions({ activeOnly: true }) : Promise.resolve([])), [open, isAdmin]);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof leadSchema>>({ resolver: zodResolver(leadSchema) });

  useEffect(() => {
    if (!open) return;
    reset({
      fullName: lead?.fullName ?? '',
      mobile: lead?.mobile ?? '',
      email: lead?.email ?? '',
      source: lead?.source ?? 'WALK_IN',
      temperature: lead?.temperature ?? 'WARM',
      budgetMin: lead?.budgetMinPaise ? paiseToInput(lead.budgetMinPaise) : '',
      budgetMax: lead?.budgetMaxPaise ? paiseToInput(lead.budgetMaxPaise) : '',
      interestedProjectId: lead?.interestedProjectId ?? '',
      preferredLocation: lead?.preferredLocation ?? '',
      requirement: lead?.requirement ?? '',
      assignedBrokerId: lead?.assignedBrokerId ?? '',
    });
  }, [open, lead, reset]);

  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    if (lead) {
      await run(() => api.leads.updateLead(lead.id, v), 'Lead updated');
      onClose();
    } else {
      const l = await run(() => api.leads.createLead(v), (r) => `${r.fullName} added`, 'Schedule the first follow-up from the lead page.');
      onClose();
      nav(`/leads/${l.id}`);
    }
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={lead ? `Edit ${lead.fullName}` : 'Add lead'}
      description={lead ? undefined : 'Duplicate open leads and existing customers are detected by mobile number.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {lead ? 'Save changes' : 'Add lead'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField label="Full name" required autoComplete="off" error={err('fullName')} {...register('fullName')} />
        <TextField label="Mobile number" required prefix="+91" inputMode="tel" placeholder="98XXXXXXXX" error={err('mobile')} {...register('mobile')} />
        <TextField label="Email" type="email" error={err('email')} {...register('email')} />
        <SelectField label="Lead source" required options={LEAD_SOURCES.filter((s) => s !== 'REFERRAL' || lead?.source === 'REFERRAL').map((s) => ({ value: s, label: SOURCE_LABEL(s) }))} error={err('source')} {...register('source')} />
        <SelectField label="Interested in project" placeholder="Not decided" options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} error={err('interestedProjectId')} {...register('interestedProjectId')} />
        <TextField label="Preferred location" placeholder="e.g. Wardha Road" error={err('preferredLocation')} {...register('preferredLocation')} />
        <TextField label="Budget from" prefix="₹" inputMode="decimal" placeholder="2500000" error={err('budgetMin')} {...register('budgetMin')} />
        <TextField label="Budget up to" prefix="₹" inputMode="decimal" placeholder="3500000" error={err('budgetMax')} {...register('budgetMax')} />
        <SelectField label="Temperature" options={LEAD_TEMPERATURES.map((t) => ({ value: t, label: `${humanize(t)}${t === 'HOT' ? ' – ready to buy soon' : t === 'COLD' ? ' – just exploring' : ''}` }))} error={err('temperature')} {...register('temperature')} />
        {isAdmin ? (
          <SelectField label="Assign to broker" placeholder="Unassigned" options={(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))} error={err('assignedBrokerId')} {...register('assignedBrokerId')} />
        ) : (
          <div className="self-end rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-ink-3">The lead will be assigned to you.</div>
        )}
        <TextAreaField label="Requirement & notes" className="sm:col-span-2" placeholder="Plot size, facing, timeline, loan needs…" error={err('requirement')} {...register('requirement')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export { SOURCE_LABEL };
