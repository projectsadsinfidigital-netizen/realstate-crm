import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { customerSchema, type CustomerDto } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Input } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { api } from '@rems/ui/services/api';

type In = z.input<typeof customerSchema>;
type Out = z.output<typeof customerSchema>;

export function CustomerFormDialog({
  open,
  onClose,
  customer,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  customer?: CustomerDto;
  onSaved?: (c: CustomerDto) => void;
}) {
  const { can } = useAuth();
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(customerSchema),
    values: customer
      ? {
          fullName: customer.fullName,
          mobile: customer.mobile,
          alternateMobile: customer.alternateMobile ?? '',
          email: customer.email ?? '',
          address: customer.address ?? '',
          city: customer.city ?? '',
          state: customer.state ?? '',
          pincode: customer.pincode ?? '',
          dateOfBirth: customer.dateOfBirth ?? '',
          // Masked values are not sent back unless the user types new ones.
          panNumber: can('kyc:read') ? (customer.panNumber ?? '') : undefined,
          aadhaarLast4: can('kyc:read') ? (customer.aadhaarLast4 ?? '') : undefined,
          notes: customer.notes ?? '',
        }
      : { fullName: '', mobile: '' },
  });
  const m = useCrudMutation(
    (v: Out) => (customer ? api.patch<CustomerDto>(`/customers/${customer.id}`, v) : api.post<CustomerDto>('/customers', v)),
    {
      success: customer ? 'Customer updated.' : 'Customer registered.',
      invalidate: [['customers'], ['customer'], ['dashboard'], ['history']],
      onSuccess: (c) => {
        onSaved?.(c);
        onClose();
        if (!customer) form.reset();
      },
    },
  );
  const e = form.formState.errors;
  const showKyc = !customer || can('kyc:read');
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={customer ? `Edit ${customer.fullName}` : 'Register customer'}
      description="A purchaser or registered prospective purchaser of a property."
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
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(ev) => ev.preventDefault()}>
        <FormField label="Full name" required error={e.fullName?.message} className="sm:col-span-2">
          <Input {...form.register('fullName')} />
        </FormField>
        <FormField label="Mobile" required error={e.mobile?.message}>
          <Input inputMode="tel" {...form.register('mobile')} placeholder="98765 43210" />
        </FormField>
        <FormField label="Alternate mobile" error={e.alternateMobile?.message}>
          <Input inputMode="tel" {...form.register('alternateMobile')} />
        </FormField>
        <FormField label="Email" error={e.email?.message}>
          <Input type="email" {...form.register('email')} />
        </FormField>
        <FormField label="Date of birth" error={e.dateOfBirth?.message}>
          <Input type="date" {...form.register('dateOfBirth')} />
        </FormField>
        <FormField label="Address" className="sm:col-span-2" error={e.address?.message}>
          <Input {...form.register('address')} />
        </FormField>
        <FormField label="City" error={e.city?.message}>
          <Input {...form.register('city')} />
        </FormField>
        <FormField label="State" error={e.state?.message}>
          <Input {...form.register('state')} />
        </FormField>
        <FormField label="PIN code" error={e.pincode?.message}>
          <Input inputMode="numeric" {...form.register('pincode')} />
        </FormField>
        <div />
        {showKyc && (
          <>
            <FormField label="PAN" error={e.panNumber?.message} hint="KYC reference">
              <Input {...form.register('panNumber')} placeholder="ABCDE1234F" />
            </FormField>
            <FormField label="Aadhaar – last 4 digits only" error={e.aadhaarLast4?.message} hint="Never enter the full number">
              <Input inputMode="numeric" maxLength={4} {...form.register('aadhaarLast4')} />
            </FormField>
          </>
        )}
        <FormField label="Notes" className="sm:col-span-2" error={e.notes?.message}>
          <Textarea {...form.register('notes')} />
        </FormField>
      </form>
    </Dialog>
  );
}
