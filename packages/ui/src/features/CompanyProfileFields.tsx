import type { useForm } from 'react-hook-form';
import type { z } from 'zod';
import type { CompanyDetailDto, updateCompanySchema } from '@rems/shared-types';
import { Input } from '../components/ui/primitives';
import { FormField } from '../components/ui/form';

export type CompanyFormIn = z.input<typeof updateCompanySchema>;
export type CompanyFormOut = z.output<typeof updateCompanySchema>;

/** Company profile form fields – used by the company's own settings and by the Super Admin. */
export function CompanyProfileFields({ form }: { form: ReturnType<typeof useForm<CompanyFormIn, unknown, CompanyFormOut>> }) {
  const e = form.formState.errors;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label="Display name" required error={e.name?.message}>
        <Input {...form.register('name')} />
      </FormField>
      <FormField label="Legal name" error={e.legalName?.message}>
        <Input {...form.register('legalName')} />
      </FormField>
      <FormField label="Email" error={e.email?.message}>
        <Input type="email" {...form.register('email')} />
      </FormField>
      <FormField label="Phone" error={e.phone?.message}>
        <Input {...form.register('phone')} />
      </FormField>
      <FormField label="GSTIN" error={e.gstin?.message} hint="Shown on subscription invoices">
        <Input {...form.register('gstin')} />
      </FormField>
      <div />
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
        <Input {...form.register('pincode')} />
      </FormField>
    </div>
  );
}

export const companyFormValues = (c: CompanyDetailDto): CompanyFormIn => ({
  name: c.name,
  legalName: c.legalName ?? '',
  email: c.email ?? '',
  phone: c.phone ?? '',
  gstin: c.gstin ?? '',
  address: c.address ?? '',
  city: c.city ?? '',
  state: c.state ?? '',
  pincode: c.pincode ?? '',
});
