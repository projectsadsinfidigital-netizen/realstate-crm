import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { BROKER_LEVELS, brokerSchema, LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { toDateInput } from '@/lib/format';
import type { Broker } from '@/mock/types';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

type FormIn = z.input<typeof brokerSchema>;

export function BrokerFormModal({ open, onClose, broker, defaultRole = 'BROKER' }: { open: boolean; onClose: () => void; broker?: Broker; defaultRole?: 'BROKER' | 'ASSISTANT' }) {
  const nav = useNavigate();
  const { run, busy, fieldErrors } = useAction();
  const { data: sponsors } = useApi(() => api.brokers.brokerOptions({ activeOnly: true, sponsorsOnly: true }), [open]);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof brokerSchema>>({ resolver: zodResolver(brokerSchema) });
  useEffect(() => {
    if (open)
      reset({
        fullName: broker?.fullName ?? '',
        mobile: broker?.mobile ?? '',
        email: broker?.email ?? '',
        address: broker?.address ?? '',
        role: broker?.role ?? defaultRole,
        level: broker?.level ?? 'P1',
        sponsorId: '',
        sponsorReferralCode: '',
        joiningDate: toDateInput(broker?.joiningDate ?? new Date().toISOString()),
      });
  }, [open, broker, defaultRole, reset]);
  const role = watch('role');
  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    if (broker) {
      await run(() => api.brokers.updateBroker(broker.id, v), 'Broker updated');
      onClose();
    } else {
      const b = await run(() => api.brokers.createBroker(v), (r) => `${r.fullName} added`, 'A login has been created and a unique referral code issued.');
      onClose();
      nav(`/brokers/${b.id}`);
    }
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={broker ? `Edit ${broker.fullName}` : role === 'ASSISTANT' ? 'Add assistant' : 'Add broker'}
      description={broker ? 'Level and sponsor are changed through Promotions and Assign sponsor.' : 'A unique referral code and login are created automatically.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {broker ? 'Save changes' : 'Add'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField label="Full name" required className="sm:col-span-2" error={err('fullName')} {...register('fullName')} />
        <TextField label="Mobile" required prefix="+91" inputMode="tel" error={err('mobile')} {...register('mobile')} />
        <TextField label="Email (login)" required type="email" error={err('email')} {...register('email')} />
        <SelectField
          label="Role"
          options={[
            { value: 'BROKER', label: 'Broker' },
            { value: 'ASSISTANT', label: 'Assistant (supports a broker)' },
          ]}
          {...register('role')}
        />
        <TextField label="Joining date" type="date" error={err('joiningDate')} {...register('joiningDate')} />
        {!broker && (
          <>
            <SelectField
              label="Starting level"
              disabled={role === 'ASSISTANT'}
              options={BROKER_LEVELS.map((l) => ({ value: l, label: `${l} – ${LEVEL_LABELS[l]}` }))}
              hint="Later changes happen through the promotion engine."
              {...register('level')}
            />
            <SelectField
              label={role === 'ASSISTANT' ? 'Supports broker' : 'Sponsor broker'}
              placeholder="None (reports to admin)"
              options={(sponsors ?? []).map((s) => ({ value: s.id, label: s.label }))}
              error={err('sponsorId')}
              {...register('sponsorId')}
            />
            <TextField label="…or sponsor referral code" placeholder="EPAMIT1234" className="sm:col-span-2" error={err('sponsorReferralCode')} {...register('sponsorReferralCode')} />
          </>
        )}
        <TextAreaField label="Address" className="sm:col-span-2" {...register('address')} />
        {!broker && <p className="rounded-lg bg-slate-50 p-3 text-xs text-ink-3 sm:col-span-2">Prototype: the new account signs in with the demo broker password shown on the login page.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function SponsorModal({ open, onClose, broker }: { open: boolean; onClose: () => void; broker: Broker }) {
  const { run, busy, fieldErrors } = useAction();
  const { data: options } = useApi(() => api.brokers.brokerOptions({ activeOnly: true, sponsorsOnly: true }), [open]);
  const [sponsorId, setSponsorId] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) {
      setSponsorId(broker.sponsorId ?? '');
      setReason('');
    }
  }, [open, broker]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Assign sponsor"
      description={`Move ${broker.fullName} within the hierarchy. Circular and self-referrals are rejected.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              await run(() => api.brokers.assignSponsor(broker.id, { sponsorId: sponsorId || null, reason }), 'Sponsor updated', 'The change is recorded in the hierarchy history and audit log.');
              onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SelectField
          label="New sponsor"
          value={sponsorId}
          onChange={(e) => setSponsorId(e.target.value)}
          placeholder="None (reports to admin)"
          options={(options ?? []).filter((o) => o.id !== broker.id).map((o) => ({ value: o.id, label: o.label }))}
          error={fieldErrors.sponsorId}
        />
        <TextAreaField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Team restructuring approved by management" />
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">Existing commission records are not changed. Future upline commission follows the new hierarchy.</p>
      </div>
    </Modal>
  );
}
