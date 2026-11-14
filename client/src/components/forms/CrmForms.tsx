import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import {
  humanize,
  leadConvertSchema,
  leadLostSchema,
  LOST_REASONS,
  siteVisitOutcomeSchema,
  siteVisitSchema,
  TASK_PRIORITIES,
  TASK_TYPES,
  taskSchema,
  VISIT_INTEREST,
} from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { toDateTimeInput } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField, Toggle } from '@/components/ui/Field';

const errOf = (errors: object, fieldErrors: Record<string, string>) => (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];

/** Next sensible slot: 10 am tomorrow, or in two hours during working hours today. */
function defaultDue() {
  const d = new Date();
  if (d.getHours() < 16) {
    d.setHours(d.getHours() + 2, 0, 0, 0);
    return d;
  }
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return d;
}

const TASK_LABEL = (t: string) => (t === 'WHATSAPP' ? 'WhatsApp' : humanize(t));

// ---------------------------------------------------------------- follow-up
type TaskIn = z.input<typeof taskSchema>;

export function TaskFormModal({ open, onClose, leadId, customerId, defaultTitle }: { open: boolean; onClose: () => void; leadId?: string; customerId?: string; defaultTitle?: string }) {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const { run, busy, fieldErrors } = useAction();
  const pickLead = !leadId && !customerId;
  const { data: leads } = useApi(() => (open && pickLead ? api.leads.leadOptions() : Promise.resolve([])), [open, pickLead]);
  const { data: assignees } = useApi(() => (open && isAdmin ? api.tasks.assigneeOptions() : Promise.resolve([])), [open, isAdmin]);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<TaskIn, unknown, z.output<typeof taskSchema>>({ resolver: zodResolver(taskSchema) });
  useEffect(() => {
    if (open) reset({ title: defaultTitle ?? '', type: 'CALL', priority: 'MEDIUM', dueAt: toDateTimeInput(defaultDue()) as unknown as Date, leadId: leadId ?? '', customerId: customerId ?? '', assignedToUserId: '', notes: '' });
  }, [open, leadId, customerId, defaultTitle, reset]);
  const err = errOf(errors, fieldErrors);
  const submit = handleSubmit(async (v) => {
    await run(() => api.tasks.createTask(v), 'Follow-up scheduled');
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule follow-up"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Schedule
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField label="What needs to happen?" required className="sm:col-span-2" placeholder="e.g. Call to confirm Sunday site visit" error={err('title')} {...register('title')} />
        <SelectField label="Type" options={TASK_TYPES.map((t) => ({ value: t, label: TASK_LABEL(t) }))} error={err('type')} {...register('type')} />
        <SelectField label="Priority" options={TASK_PRIORITIES.map((t) => ({ value: t, label: humanize(t) }))} error={err('priority')} {...register('priority')} />
        <TextField label="Due" type="datetime-local" required error={err('dueAt')} {...register('dueAt')} />
        {isAdmin && <SelectField label="Assign to" placeholder="Lead's broker (or me)" options={(assignees ?? []).map((a) => ({ value: a.id, label: a.label }))} error={err('assignedToUserId')} {...register('assignedToUserId')} />}
        {pickLead && <SelectField label="Lead" placeholder="Not linked to a lead" className="sm:col-span-2" options={(leads ?? []).map((l) => ({ value: l.id, label: l.label }))} error={err('leadId')} {...register('leadId')} />}
        <TextAreaField label="Notes" className="sm:col-span-2" error={err('notes')} {...register('notes')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- site visit
type VisitIn = z.input<typeof siteVisitSchema>;

export function SiteVisitFormModal({ open, onClose, leadId, projectId }: { open: boolean; onClose: () => void; leadId?: string; projectId?: string }) {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const { run, busy, fieldErrors } = useAction();
  const { data: leads } = useApi(() => (open && !leadId ? api.leads.leadOptions() : Promise.resolve([])), [open, leadId]);
  const { data: projects } = useApi(() => (open ? api.projects.listProjects() : Promise.resolve([])), [open]);
  const { data: brokers } = useApi(() => (open && isAdmin ? api.brokers.brokerOptions({ activeOnly: true }) : Promise.resolve([])), [open, isAdmin]);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<VisitIn, unknown, z.output<typeof siteVisitSchema>>({ resolver: zodResolver(siteVisitSchema) });
  useEffect(() => {
    if (!open) return;
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(11, 0, 0, 0);
    reset({ leadId: leadId ?? '', projectId: projectId ?? '', scheduledAt: toDateTimeInput(d) as unknown as Date, assignedBrokerId: '', pickupRequired: false, pickupAddress: '', notes: '' });
  }, [open, leadId, projectId, reset]);
  // Picking a lead pre-fills the project they are interested in.
  const chosenLead = watch('leadId');
  useEffect(() => {
    const l = leads?.find((x) => x.id === chosenLead);
    if (l?.interestedProjectId && !watch('projectId')) setValue('projectId', l.interestedProjectId);
  }, [chosenLead, leads, setValue, watch]);
  const pickup = watch('pickupRequired');
  const err = errOf(errors, fieldErrors);
  const submit = handleSubmit(async (v) => {
    await run(() => api.visits.scheduleVisit(v), 'Site visit scheduled', 'The lead moved to the Site visit stage.');
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule site visit"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Schedule visit
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {!leadId && <SelectField label="Lead" required placeholder="Select lead" className="sm:col-span-2" options={(leads ?? []).map((l) => ({ value: l.id, label: l.label }))} error={err('leadId')} {...register('leadId')} />}
        <SelectField label="Project" required placeholder="Select project" options={(projects ?? []).filter((p) => p.status !== 'ARCHIVED').map((p) => ({ value: p.id, label: p.name }))} error={err('projectId')} {...register('projectId')} />
        <TextField label="Date & time" type="datetime-local" required error={err('scheduledAt')} {...register('scheduledAt')} />
        {isAdmin && <SelectField label="Accompanying broker" placeholder="Lead's broker" className="sm:col-span-2" options={(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))} error={err('assignedBrokerId')} {...register('assignedBrokerId')} />}
        <Toggle className="sm:col-span-2" label="Pickup required" description="Arrange a car from the visitor’s location." {...register('pickupRequired')} />
        {pickup && <TextField label="Pickup address" required className="sm:col-span-2" error={err('pickupAddress')} {...register('pickupAddress')} />}
        <TextAreaField label="Notes for the visit" className="sm:col-span-2" placeholder="Plots to show, family members joining…" error={err('notes')} {...register('notes')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- visit outcome
type OutcomeIn = z.input<typeof siteVisitOutcomeSchema>;

export function VisitOutcomeModal({ open, onClose, visit }: { open: boolean; onClose: () => void; visit?: { id: string; code: string; leadName: string; projectName: string } }) {
  const { run, busy, fieldErrors } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<OutcomeIn, unknown, z.output<typeof siteVisitOutcomeSchema>>({ resolver: zodResolver(siteVisitOutcomeSchema) });
  useEffect(() => {
    if (open) reset({ status: 'COMPLETED', interest: 'INTERESTED', feedback: '', plotsShown: '' });
  }, [open, reset]);
  const status = watch('status');
  const err = errOf(errors, fieldErrors);
  if (!visit) return null;
  const submit = handleSubmit(async (v) => {
    await run(() => api.visits.recordVisitOutcome(visit.id, v), 'Visit outcome saved');
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Visit outcome · ${visit.code}`}
      description={`${visit.leadName} at ${visit.projectName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Save outcome
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <SelectField
          label="What happened?"
          options={[
            { value: 'COMPLETED', label: 'Visit completed' },
            { value: 'NO_SHOW', label: 'Visitor did not show up' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
          error={err('status')}
          {...register('status')}
        />
        {status === 'COMPLETED' && <SelectField label="Interest level" options={VISIT_INTEREST.map((v) => ({ value: v, label: humanize(v) }))} error={err('interest')} {...register('interest')} />}
        {status === 'COMPLETED' && <TextField label="Plots shown" className="sm:col-span-2" placeholder="A-3, A-4, B-2" error={err('plotsShown')} {...register('plotsShown')} />}
        <TextAreaField label="Feedback" className="sm:col-span-2" placeholder="Likes, objections, next step…" error={err('feedback')} {...register('feedback')} />
        {status === 'COMPLETED' && <p className="text-xs text-ink-3 sm:col-span-2">“Very interested” moves the lead to Negotiation and marks it Hot.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- mark lost
type LostIn = z.input<typeof leadLostSchema>;

export function LostLeadModal({ open, onClose, leadId, leadName }: { open: boolean; onClose: () => void; leadId: string; leadName: string }) {
  const { run, busy, fieldErrors } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<LostIn, unknown, z.output<typeof leadLostSchema>>({ resolver: zodResolver(leadLostSchema) });
  useEffect(() => {
    if (open) reset({ reason: 'NOT_INTERESTED', remarks: '' });
  }, [open, reset]);
  const err = errOf(errors, fieldErrors);
  const submit = handleSubmit(async (v) => {
    await run(() => api.leads.markLeadLost(leadId, v), (r) => `Lead marked lost${r.cancelled ? ` · ${r.cancelled} open follow-up(s)/visit(s) cancelled` : ''}`);
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={`Mark ${leadName} as lost?`}
      description="Open follow-ups and scheduled visits are cancelled. You can reopen the lead later."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={submit} loading={busy}>
            Mark lost
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <SelectField label="Reason" options={LOST_REASONS.map((r) => ({ value: r, label: humanize(r) }))} error={err('reason')} {...register('reason')} />
        <TextAreaField label="Remarks" error={err('remarks')} {...register('remarks')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- convert
type ConvertIn = z.input<typeof leadConvertSchema>;

export function ConvertLeadModal({ open, onClose, lead }: { open: boolean; onClose: () => void; lead: { id: string; fullName: string; mobile: string; email?: string } }) {
  const nav = useNavigate();
  const { run, busy, fieldErrors } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ConvertIn, unknown, z.output<typeof leadConvertSchema>>({ resolver: zodResolver(leadConvertSchema) });
  useEffect(() => {
    if (open) reset({ address: '', panNumber: '', createPortalLogin: false });
  }, [open, reset]);
  const err = errOf(errors, fieldErrors);
  const submit = handleSubmit(async (v) => {
    const r = await run(
      () => api.leads.convertLead(lead.id, v),
      (x) => (x.linked ? `Linked to existing customer ${x.customer.code}` : `${x.customer.fullName} is now a customer`),
      'Create the booking from the customer page.',
    );
    onClose();
    nav(`/customers/${r.customer.id}`);
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Convert ${lead.fullName} to customer`}
      description="Creates the customer record (KYC pending) and closes the lead as Won. Open follow-ups move to the customer."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="success" onClick={submit} loading={busy}>
            Convert to customer
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField label="Name" value={lead.fullName} readOnly disabled />
        <TextField label="Mobile" value={lead.mobile} readOnly disabled prefix="+91" />
        <TextField label="PAN" placeholder="ABCDE1234F" className="uppercase" error={err('panNumber')} {...register('panNumber')} />
        <TextField label="Email" value={lead.email ?? '—'} readOnly disabled />
        <TextAreaField label="Address" className="sm:col-span-2" error={err('address')} {...register('address')} />
        {lead.email && <Toggle className="sm:col-span-2" label="Create customer portal login" description="Lets the customer view bookings and download receipts." {...register('createPortalLogin')} />}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- reschedule (follow-up or visit)
export function RescheduleModal({ open, onClose, title, current, onSave }: { open: boolean; onClose: () => void; title: string; current?: string; onSave: (dueAt: string) => Promise<unknown> }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setValue(toDateTimeInput(current ?? defaultDue()));
  }, [open, current]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!value}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(value);
                onClose();
              } catch {
                /* toast shown */
              } finally {
                setBusy(false);
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <TextField label="New date & time" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
    </Modal>
  );
}
