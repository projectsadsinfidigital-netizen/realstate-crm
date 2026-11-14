import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { referralSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

type FormIn = z.input<typeof referralSchema>;

/**
 * Staff record a referral from a customer or an outside person.
 * With `asCustomer`, the signed-in customer refers a friend (they are always the referrer).
 */
export function ReferralFormModal({ open, onClose, asCustomer, rewardText }: { open: boolean; onClose: () => void; asCustomer?: boolean; rewardText?: string }) {
  const { run, busy, fieldErrors } = useAction();
  const { data: customers } = useApi(() => (open && !asCustomer ? api.customers.customerOptions() : Promise.resolve([])), [open, asCustomer]);
  const { data: projects } = useApi(() => (open ? api.projects.listProjects() : Promise.resolve([])), [open]);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof referralSchema>>({ resolver: zodResolver(referralSchema) });
  useEffect(() => {
    if (open)
      reset({ referrerType: 'CUSTOMER', referrerCustomerId: '', referrerName: '', referrerMobile: '', leadName: '', leadMobile: '', leadEmail: '', interestedProjectId: '', notes: '' });
  }, [open, reset]);
  const type = watch('referrerType');
  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = asCustomer
    ? // The service fills in the referrer for customers; skip client-side referrer validation.
      async () => {
        const v = watch();
        await run(() => api.referrals.createReferral(v), 'Thank you for the referral!', 'Our team will contact your friend shortly.');
        onClose();
      }
    : handleSubmit(async (v) => {
        await run(() => api.referrals.createReferral(v), (r) => `Referral ${r.referral.code} added · ${r.lead.fullName} is now lead ${r.lead.code}`);
        onClose();
      });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={asCustomer ? 'Refer a friend' : 'Add referral'}
      description={rewardText ? `Reward: ${rewardText}, paid once your referral’s booking is approved.` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {asCustomer ? 'Send referral' : 'Add referral'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="grid gap-4 sm:grid-cols-2"
        noValidate
      >
        {!asCustomer && (
          <>
            <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase sm:col-span-2">Referred by</p>
            <SelectField
              label="Referrer is"
              options={[
                { value: 'CUSTOMER', label: 'An existing customer' },
                { value: 'EXTERNAL', label: 'Someone else (friend, CA, channel partner…)' },
              ]}
              error={err('referrerType')}
              {...register('referrerType')}
            />
            {type === 'CUSTOMER' ? (
              <SelectField label="Customer" required placeholder="Select customer" options={(customers ?? []).map((c) => ({ value: c.id, label: c.label }))} error={err('referrerCustomerId')} {...register('referrerCustomerId')} />
            ) : (
              <>
                <TextField label="Referrer name" required error={err('referrerName')} {...register('referrerName')} />
                <TextField label="Referrer mobile" required prefix="+91" inputMode="tel" error={err('referrerMobile')} {...register('referrerMobile')} />
              </>
            )}
            <p className="mt-2 text-xs font-semibold tracking-wide text-ink-3 uppercase sm:col-span-2">Person referred</p>
          </>
        )}
        <TextField label={asCustomer ? 'Friend’s name' : 'Name'} required error={err('leadName')} {...register('leadName')} />
        <TextField label="Mobile number" required prefix="+91" inputMode="tel" placeholder="98XXXXXXXX" error={err('leadMobile')} {...register('leadMobile')} />
        <TextField label="Email" type="email" error={err('leadEmail')} {...register('leadEmail')} />
        <SelectField label="Interested in" placeholder="Not sure yet" options={(projects ?? []).filter((p) => p.status === 'ACTIVE' || p.status === 'PLANNING').map((p) => ({ value: p.id, label: p.name }))} error={err('interestedProjectId')} {...register('interestedProjectId')} />
        <TextAreaField label="Notes" className="sm:col-span-2" placeholder="What are they looking for? Best time to call?" error={err('notes')} {...register('notes')} />
      </form>
    </Modal>
  );
}
