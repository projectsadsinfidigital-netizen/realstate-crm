import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { customerSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import type { Customer } from '@/mock/types';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField, Toggle } from '@/components/ui/Field';

type FormIn = z.input<typeof customerSchema>;

export function CustomerFormModal({ open, onClose, customer }: { open: boolean; onClose: () => void; customer?: Customer }) {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const nav = useNavigate();
  const { run, busy, fieldErrors } = useAction();
  const { data: brokers } = useApi(() => (isAdmin ? api.brokers.brokerOptions({ activeOnly: true, sponsorsOnly: true }) : Promise.resolve([])), [isAdmin]);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof customerSchema>>({ resolver: zodResolver(customerSchema) });

  useEffect(() => {
    if (!open) return;
    reset({
      fullName: customer?.fullName ?? '',
      mobile: customer?.mobile ?? '',
      email: customer?.email ?? '',
      address: customer?.address ?? '',
      panNumber: customer?.panNumber ?? '',
      assignedBrokerId: customer?.assignedBrokerId ?? '',
      createPortalLogin: false,
    });
  }, [open, customer, reset]);

  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    if (customer) {
      await run(() => api.customers.updateCustomer(customer.id, v), 'Customer updated');
      onClose();
    } else {
      const c = await run(() => api.customers.createCustomer(v), (r) => `${r.fullName} registered`, 'KYC verification is pending.');
      onClose();
      nav(`/customers/${c.id}`);
    }
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={customer ? `Edit ${customer.fullName}` : 'Register customer'}
      description={customer ? undefined : 'Mobile numbers must be unique – duplicate registrations are blocked.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {customer ? 'Save changes' : 'Register customer'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField label="Full name" required className="sm:col-span-2" autoComplete="name" error={err('fullName')} {...register('fullName')} />
        <TextField label="Mobile number" required prefix="+91" inputMode="tel" placeholder="98XXXXXXXX" error={err('mobile')} {...register('mobile')} />
        <TextField label="Email" type="email" autoComplete="email" error={err('email')} {...register('email')} />
        <TextField label="PAN" placeholder="ABCDE1234F" className="uppercase" error={err('panNumber')} {...register('panNumber')} />
        {isAdmin ? (
          <SelectField
            label="Assigned broker"
            placeholder="Direct (no broker)"
            options={(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))}
            error={err('assignedBrokerId')}
            {...register('assignedBrokerId')}
          />
        ) : (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-3">The customer will be assigned to you.</div>
        )}
        <TextAreaField label="Address" className="sm:col-span-2" error={err('address')} {...register('address')} />
        {!customer && <Toggle className="sm:col-span-2" label="Create customer portal login" description="Lets the customer view bookings, payments and download receipts. Requires an email." {...register('createPortalLogin')} />}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
