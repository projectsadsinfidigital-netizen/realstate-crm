import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { humanize, PAYMENT_METHODS, TRANSACTION_TYPES, transactionSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, paiseToInput } from '@/lib/money';
import { toDateInput } from '@/lib/format';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

type FormIn = z.input<typeof transactionSchema>;

export function TransactionFormModal({ open, onClose, bookingId, refund }: { open: boolean; onClose: () => void; bookingId?: string; refund?: boolean }) {
  const { run, busy, fieldErrors } = useAction();
  const { data: bookings } = useApi(() => (open ? api.transactions.payableBookings() : Promise.resolve([])), [open]);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof transactionSchema>>({ resolver: zodResolver(transactionSchema) });
  useEffect(() => {
    if (open)
      reset({ bookingId: bookingId ?? '', type: refund ? 'REFUND' : 'PARTIAL_PAYMENT', amount: '', paymentMethod: 'BANK_TRANSFER', paymentReference: '', transactionDate: toDateInput(new Date().toISOString()), remarks: '' });
  }, [open, bookingId, refund, reset]);
  const b = bookings?.find((x) => x.id === watch('bookingId'));
  const type = watch('type');
  const due = b ? Math.max(0, b.plotPricePaise - b.net - b.pendingVerification) : 0;
  useEffect(() => {
    if (type === 'FULL_PAYMENT' && b) setValue('amount', paiseToInput(due));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, b?.id]);
  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    await run(() => api.transactions.recordTransaction(v), (t) => `${t.code} recorded`, 'It is pending verification – no receipt or commission until verified.');
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={refund ? 'Record refund' : 'Record payment'}
      description="Payments are recorded manually and verified by an administrator. No payment-gateway integration in this MVP."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Record {refund || type === 'REFUND' ? 'refund' : 'payment'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <SelectField
          label="Booking"
          required
          className="sm:col-span-2"
          disabled={!!bookingId}
          placeholder="Select booking"
          options={(bookings ?? []).map((x) => ({ value: x.id, label: `${x.label}${x.status === 'CANCELLED' ? ' (cancelled)' : ''}` }))}
          error={err('bookingId')}
          {...register('bookingId')}
        />
        {b && (
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-navy-50 p-4 text-sm sm:col-span-2 sm:grid-cols-4">
            <div>
              <p className="text-xs text-ink-3">Plot price</p>
              <p className="font-semibold tabular-nums">{formatINR(b.plotPricePaise)}</p>
            </div>
            <div>
              <p className="text-xs text-ink-3">Verified received</p>
              <p className="font-semibold tabular-nums">{formatINR(b.net)}</p>
            </div>
            <div>
              <p className="text-xs text-ink-3">Awaiting verification</p>
              <p className="font-semibold tabular-nums">{formatINR(b.pendingVerification)}</p>
            </div>
            <div>
              <p className="text-xs text-ink-3">Balance due</p>
              <p className="font-semibold tabular-nums text-navy-800">{formatINR(due)}</p>
            </div>
          </div>
        )}
        <SelectField
          label="Transaction type"
          required
          options={TRANSACTION_TYPES.filter((t) => (refund ? t === 'REFUND' : true)).map((t) => ({ value: t, label: humanize(t) }))}
          error={err('type')}
          {...register('type')}
        />
        <TextField label="Amount" required prefix="₹" inputMode="decimal" error={err('amount')} {...register('amount')} />
        <SelectField label="Payment method" required options={PAYMENT_METHODS.map((m) => ({ value: m, label: humanize(m) }))} error={err('paymentMethod')} {...register('paymentMethod')} />
        <TextField label="Payment reference" required placeholder="UTR / cheque no. / UPI ref" error={err('paymentReference')} {...register('paymentReference')} />
        <TextField label="Transaction date" type="date" required error={err('transactionDate')} {...register('transactionDate')} />
        <TextAreaField label="Remarks" className="sm:col-span-2" {...register('remarks')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
