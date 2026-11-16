import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import {
  PAYMENT_METHODS,
  REFUND_STATUSES,
  TRANSACTION_STATUSES,
  humanize,
  payRefundSchema,
  type InstallmentDto,
  type Paginated,
  type ReceiptDto,
  type RefundDto,
  type TransactionDto,
} from '@rems/shared-types';
import { DateRange, EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatINR } from '@rems/utils/format';
import { downloadReceipt } from '@rems/utils/pdf-lazy';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';
import { ReminderLog, ReminderSettingsButton, RemindButton, useCanRemind } from './Reminders';

const inr = (v: string) => formatINR(v);

// ------------------------------------------------------------------ payments
export function TransactionsPage() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const term = useDebounced(search);
  const q = useQuery({
    queryKey: ['transactions', page, term, status, method, from, to],
    queryFn: () => api.get<Paginated<TransactionDto>>(`/transactions${qs({ page, pageSize: 25, search: term, status, paymentMethod: method, from, to })}`),
    placeholderData: keepPreviousData,
  });
  const receipt = async (id: string) => {
    try {
      downloadReceipt(await api.get<ReceiptDto>(`/transactions/${id}/receipt`));
    } catch (e) {
      toast.error(e);
    }
  };
  const reset = <T,>(fn: (v: T) => void) => (v: T) => (fn(v), setPage(1));

  return (
    <>
      <PageHeader title="Payments" description="Every payment and refund across bookings. Pending payments are verified from the booking page." />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border/70 bg-slate-50/60 p-4">
          <SearchBar value={search} onChange={reset(setSearch)} placeholder="Search payment, booking or customer" />
          <Select className="w-40" value={status} onChange={(e) => reset(setStatus)(e.target.value)}>
            <option value="">All statuses</option>
            {TRANSACTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select className="w-40" value={method} onChange={(e) => reset(setMethod)(e.target.value)}>
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <DateRange from={from} to={to} onFrom={reset(setFrom)} onTo={reset(setTo)} />
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No payments found" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Transaction</Th>
                  <Th>Booking</Th>
                  <Th>Method</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Status</Th>
                  <Th>Receipt</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((t) => (
                  <tr key={t.id} className="hover:bg-muted/40">
                    <Td>
                      <p className="font-medium">{t.transactionNumber}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(t.paymentDate)} · {humanize(t.category)}
                      </p>
                    </Td>
                    <Td>
                      <Link to={`/bookings/${t.bookingId}`} className="text-primary hover:underline">
                        {t.bookingNumber}
                      </Link>
                      <p className="text-xs text-muted-foreground">{t.customerName}</p>
                    </Td>
                    <Td className="text-sm">
                      {humanize(t.paymentMethod)}
                      {t.transactionReference && <p className="font-mono text-xs text-muted-foreground">{t.transactionReference}</p>}
                    </Td>
                    <Td className={`text-right font-medium ${t.type === 'REFUND' ? 'text-rose-700' : ''}`}>
                      {t.type === 'REFUND' ? '−' : ''}
                      {inr(t.amount)}
                    </Td>
                    <Td>
                      <StatusBadge status={t.status} />
                    </Td>
                    <Td>
                      {t.receiptNumber ? (
                        <Button size="sm" variant="ghost" onClick={() => receipt(t.id)}>
                          <FileDown /> {t.receiptNumber}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ installments
export function InstallmentsPage() {
  const [page, setPage] = useState(1);
  const [due, setDue] = useState<'all' | 'upcoming' | 'overdue' | 'reminders'>('upcoming');
  const canRemind = useCanRemind();
  const q = useQuery({
    queryKey: ['installments', page, due],
    queryFn: () => api.get<Paginated<InstallmentDto>>(`/installments${qs({ page, pageSize: 25, due })}`),
    placeholderData: keepPreviousData,
    enabled: due !== 'reminders',
  });
  return (
    <>
      <PageHeader
        title="EMIs"
        description="Installment (EMI) schedules of all live bookings. Payments are applied to the oldest EMI first. Customers are reminded automatically."
        actions={canRemind ? <ReminderSettingsButton /> : undefined}
      />
      <Card>
        <div className="flex gap-2 border-b border-border p-4">
          {(['upcoming', 'overdue', 'all', 'reminders'] as const).map((d) => (
            <Button key={d} size="sm" variant={due === d ? 'default' : 'outline'} onClick={() => (setDue(d), setPage(1))}>
              {d === 'reminders' ? 'Reminders sent' : humanize(d)}
            </Button>
          ))}
        </div>
        {due === 'reminders' ? (
          <ReminderLog />
        ) : q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title={due === 'overdue' ? 'Nothing overdue' : 'No installments'} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Due date</Th>
                  <Th>Booking</Th>
                  <Th>#</Th>
                  <Th className="text-right">Amount</Th>
                  <Th className="text-right">Outstanding</Th>
                  <Th>Status</Th>
                  {canRemind && <Th />}
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((i) => (
                  <tr key={i.id} className="hover:bg-muted/40">
                    <Td>{formatDate(i.dueDate)}</Td>
                    <Td>
                      <Link to={`/bookings/${i.bookingId}`} className="text-primary hover:underline">
                        {i.bookingNumber ?? 'Booking'}
                      </Link>
                      {i.customerName &&
                        (i.customerId ? (
                          <Link to={`/customers/${i.customerId}/statement`} className="block text-xs text-muted-foreground hover:text-primary hover:underline" title="Open statement">
                            {i.customerName}
                          </Link>
                        ) : (
                          <p className="text-xs text-muted-foreground">{i.customerName}</p>
                        ))}
                    </Td>
                    <Td>
                      {i.installmentNumber}
                      {i.description && <p className="text-xs text-muted-foreground">{i.description}</p>}
                    </Td>
                    <Td className="text-right">{inr(i.dueAmount)}</Td>
                    <Td className="text-right font-medium">{inr(i.outstanding)}</Td>
                    <Td>
                      <StatusBadge status={i.status} />
                    </Td>
                    {canRemind && (
                      <Td className="text-right">
                        {i.status !== 'PAID' && i.bookingStatus === 'CONFIRMED' && <RemindButton installmentId={i.id} />}
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ refunds
type RefundRow = RefundDto & { bookingNumber: string; customerName: string };

export function RefundsPage() {
  const { can, me } = useAuth();
  const [status, setStatus] = useState('PENDING');
  const [paying, setPaying] = useState<RefundRow | null>(null);
  const q = useQuery({ queryKey: ['refunds', status], queryFn: () => api.get<{ data: RefundRow[] }>(`/refunds${qs({ status })}`) });
  const pay = useCrudMutation((v: { id: string; body: unknown }) => api.post(`/refunds/${v.id}/pay`, v.body), {
    success: 'Refund paid.',
    invalidate: [['refunds'], ['transactions'], ['booking'], ['dashboard'], ['commissions']],
    onSuccess: () => setPaying(null),
  });
  const canPay = can('transactions:manage') && me?.subscription?.access !== 'READ_ONLY';
  return (
    <>
      <PageHeader title="Refunds" description="Refunds from approved cancellations or individual payments. Paying a refund records a refund transaction and adjusts commission." />
      <Card>
        <div className="flex gap-3 border-b border-border p-4">
          <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {REFUND_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No refunds" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Refund</Th>
                <Th>Booking</Th>
                <Th>Reason</Th>
                <Th className="text-right">Amount</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data!.data.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <p className="font-medium">{r.refundNumber}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</p>
                  </Td>
                  <Td>
                    <Link to={`/bookings/${r.bookingId}`} className="text-primary hover:underline">
                      {r.bookingNumber}
                    </Link>
                    <p className="text-xs text-muted-foreground">{r.customerName}</p>
                  </Td>
                  <Td className="max-w-xs text-sm">{r.reason}</Td>
                  <Td className="text-right font-medium">{inr(r.amount)}</Td>
                  <Td>
                    <StatusBadge status={r.status} />
                    {r.paidAt && <p className="text-xs text-muted-foreground">{formatDate(r.paidAt)}</p>}
                  </Td>
                  <Td className="text-right">
                    {canPay && r.status === 'PENDING' && (
                      <Button size="sm" onClick={() => setPaying(r)}>
                        Pay refund
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {paying && (
        <FieldsDialog
          open
          onClose={() => setPaying(null)}
          title={`Pay refund ${paying.refundNumber}`}
          description={`${inr(paying.amount)} to ${paying.customerName}.`}
          fields={[
            { name: 'paymentMethod', label: 'Method', type: 'select', options: PAYMENT_METHODS.map((m) => ({ value: m, label: humanize(m) })) },
            { name: 'transactionReference', label: 'Reference', required: true, hidden: (v) => v.paymentMethod === 'CASH' },
            { name: 'paymentDate', label: 'Paid on', type: 'date', required: true },
          ]}
          initial={{ paymentMethod: 'BANK_TRANSFER', paymentDate: new Date().toISOString().slice(0, 10) }}
          schema={payRefundSchema}
          submitLabel="Record refund payment"
          pending={pay.isPending}
          onSubmit={(body) => pay.mutate({ id: paying.id, body })}
        />
      )}
    </>
  );
}
