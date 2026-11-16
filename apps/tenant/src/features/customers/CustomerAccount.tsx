import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BellRing, FileText } from 'lucide-react';
import { humanize, type CustomerStatementDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { formatINR } from '@rems/utils/format';
import { cn, formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { ReminderLog, RemindButton, useCanRemind } from '@/features/finance/Reminders';
import { StatementDownloads } from './StatementView';

/** Money overview of one customer: totals, next installment, all transactions, and the statement downloads. */
export function CustomerAccountCard({ customerId }: { customerId: string }) {
  const canRemind = useCanRemind();
  const q = useQuery({ queryKey: ['customer-statement', customerId], queryFn: () => api.get<CustomerStatementDto>(`/customers/${customerId}/statement`) });
  const s = q.data;
  const next = s?.bookings
    .flatMap((b) => b.installments.filter((i) => i.status !== 'PAID').map((i) => ({ ...i, booking: b })))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Payments &amp; statement</CardTitle>
          <CardDescription>Every payment and refund of this customer. Only verified payments are counted.</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/customers/${customerId}/statement`}>
            <Button variant="outline">
              <FileText /> View statement
            </Button>
          </Link>
          <StatementDownloads statement={s} csvPath={`/customers/${customerId}/statement?format=csv`} />
        </div>
      </CardHeader>
      {q.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 divide-x divide-y divide-border border-b border-border sm:grid-cols-4 sm:divide-y-0">
            {(
              [
                ['Total payable', s!.totals.payable, ''],
                ['Received', s!.totals.netCollected, 'text-emerald-700'],
                ['Outstanding', s!.totals.outstanding, Number(s!.totals.outstanding) > 0 ? 'text-amber-700' : ''],
                ['Overdue', s!.totals.overdue, Number(s!.totals.overdue) > 0 ? 'text-red-700' : ''],
              ] as const
            ).map(([label, value, tone]) => (
              <div key={label} className="px-5 py-3.5">
                <p className="text-xs font-medium text-slate-500">{label}</p>
                <p className={cn('tabular mt-0.5 text-lg font-semibold text-slate-900', tone)}>{formatINR(value, { decimals: false })}</p>
              </div>
            ))}
          </div>

          {next && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-slate-50 px-5 py-3 text-sm">
              <p>
                <span className="text-slate-500">Next installment: </span>
                <span className="font-medium text-slate-900">
                  {formatINR(next.outstanding)} due {formatDate(next.dueDate)}
                </span>
                <span className="text-slate-500">
                  {' '}
                  · {next.booking.bookingNumber} #{next.installmentNumber}
                </span>{' '}
                <StatusBadge status={next.status} />
              </p>
              {canRemind && next.booking.status === 'CONFIRMED' && <RemindButton installmentId={next.id} label="Send reminder" />}
            </div>
          )}

          {s!.transactions.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">{s!.bookings.length ? 'No payments recorded yet.' : 'No bookings yet.'}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Transaction</Th>
                  <Th>Booking</Th>
                  <Th>Type</Th>
                  <Th>Method</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Amount</Th>
                </tr>
              </thead>
              <tbody>
                {[...s!.transactions].reverse().map((t) => (
                  <tr key={t.id}>
                    <Td className="whitespace-nowrap">{formatDate(t.paymentDate)}</Td>
                    <Td className="whitespace-nowrap font-medium text-slate-900">
                      {t.transactionNumber}
                      {t.receiptNumber && <span className="block text-xs font-normal text-slate-500">{t.receiptNumber}</span>}
                    </Td>
                    <Td className="whitespace-nowrap">
                      <Link to={`/bookings/${t.bookingId}`} className="text-primary hover:underline">
                        {t.bookingNumber}
                      </Link>
                    </Td>
                    <Td>
                      {humanize(t.type)} <span className="text-xs text-slate-500">· {humanize(t.category)}</span>
                    </Td>
                    <Td>{t.paymentMethod === 'UPI' ? 'UPI' : humanize(t.paymentMethod)}</Td>
                    <Td>
                      <StatusBadge status={t.status} />
                    </Td>
                    <Td className={cn('text-right font-semibold', t.type === 'REFUND' ? 'text-red-700' : 'text-slate-900')}>
                      {t.type === 'REFUND' ? '− ' : ''}
                      {formatINR(t.amount)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </>
      )}
    </Card>
  );
}

export function CustomerRemindersCard({ customerId }: { customerId: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4 text-slate-500" /> Payment reminders
        </CardTitle>
        <CardDescription>Sent automatically before and after due dates.</CardDescription>
      </CardHeader>
      <ReminderLog customerId={customerId} compact />
    </Card>
  );
}
