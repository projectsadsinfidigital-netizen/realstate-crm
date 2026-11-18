import { Link } from 'react-router-dom';
import { AlertTriangle, FileDown, FileSpreadsheet } from 'lucide-react';
import { humanize, type CustomerStatementDto } from '@rems/shared-types';
import { StatusBadge } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { formatINR } from '@rems/utils/format';
import { downloadCustomerStatement } from '@rems/utils/pdf-lazy';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { RemindButton } from '@/features/finance/Reminders';
import { cn } from '@rems/ui/lib/utils';

const money = (v: string) => formatINR(v);
/** "UPI" stays an acronym; other values are humanised ("BANK_TRANSFER" → "Bank transfer"). */
const methodLabel = (m: string) => (m === 'UPI' ? 'UPI' : humanize(m));

/** Download buttons: PDF is built in the browser from the same data; Excel (CSV) comes from the server. */
export function StatementDownloads({ statement, csvPath }: { statement: CustomerStatementDto | undefined; csvPath: string }) {
  const toast = useToast();
  return (
    <>
      <Button variant="outline" disabled={!statement} onClick={() => statement && downloadCustomerStatement(statement)}>
        <FileDown /> Download PDF
      </Button>
      <Button
        variant="outline"
        disabled={!statement}
        onClick={() =>
          statement &&
          api.download(csvPath, `Statement_${statement.customer.customerCode}_${statement.generatedAt.slice(0, 10)}.csv`).catch(toast.error)
        }
      >
        <FileSpreadsheet /> Export to Excel
      </Button>
    </>
  );
}

function Total({ label, value, tone }: { label: string; value: string; tone?: 'green' | 'red' | 'amber' }) {
  return (
    <div className="px-5 py-4">
      <p className="text-[0.82rem] font-medium text-slate-600">{label}</p>
      <p
        className={cn(
          'tabular mt-1 text-xl font-semibold tracking-tight',
          tone === 'green' ? 'text-emerald-700' : tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : 'text-slate-900',
        )}
      >
        {money(value)}
      </p>
    </div>
  );
}

/** On-screen statement. `linkBookings` adds links to booking pages (staff view only). */
export function StatementView({ s, linkBookings, canRemind }: { s: CustomerStatementDto; linkBookings?: boolean; canRemind?: boolean }) {
  const t = s.totals;
  return (
    <div className="space-y-6">
      <Card className="grid divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
        <Total label="Total payable" value={t.payable} />
        <Total label="Received (verified)" value={t.netCollected} tone="green" />
        <Total label="Refunded" value={t.refunded} />
        <Total label="Outstanding" value={t.outstanding} tone={Number(t.outstanding) > 0 ? 'amber' : undefined} />
        <Total label="Overdue" value={t.overdue} tone={Number(t.overdue) > 0 ? 'red' : undefined} />
      </Card>

      {Number(t.pendingVerification) > 0 && (
        <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0" />
          {money(t.pendingVerification)} has been received but is still being verified. It is not counted until verified.
        </p>
      )}

      {s.bookings.length === 0 && (
        <Card className="px-5 py-10 text-center text-sm text-slate-600">No bookings yet, so there is nothing to show.</Card>
      )}

      {s.bookings.map((b) => (
        <Card key={b.id}>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>
                {linkBookings ? (
                  <Link to={`/bookings/${b.id}`} className="text-primary hover:underline">
                    {b.bookingNumber}
                  </Link>
                ) : (
                  b.bookingNumber
                )}{' '}
                <span className="font-normal text-slate-600">
                  · {b.projectName} / {b.propertyCode} · booked {formatDate(b.bookingDate)}
                </span>
              </CardTitle>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge status={b.status} />
              <StatusBadge status={b.paymentStatus} />
            </div>
          </CardHeader>
          <div className="grid grid-cols-3 border-b border-border text-sm">
            {(
              [
                ['Payable', b.summary.payable],
                ['Received', b.summary.netCollected],
                ['Outstanding', b.summary.outstanding],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="px-5 py-3">
                <p className="text-xs text-slate-600">{k}</p>
                <p className="tabular font-semibold text-slate-900">{money(v)}</p>
              </div>
            ))}
          </div>
          {b.installments.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-600">{b.status === 'CANCELLED' ? 'Booking cancelled.' : 'No installment schedule for this booking.'}</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th className="w-12">#</Th>
                  <Th>Due date</Th>
                  <Th>Description</Th>
                  <Th className="text-right">Due</Th>
                  <Th className="text-right">Paid</Th>
                  <Th className="text-right">Balance</Th>
                  <Th>Status</Th>
                  {canRemind && <Th />}
                </tr>
              </thead>
              <tbody>
                {b.installments.map((i) => (
                  <tr key={i.id}>
                    <Td>{i.installmentNumber}</Td>
                    <Td>{formatDate(i.dueDate)}</Td>
                    <Td>{i.description ?? '—'}</Td>
                    <Td className="text-right">{money(i.dueAmount)}</Td>
                    <Td className="text-right text-emerald-700">{money(i.amountPaid)}</Td>
                    <Td className="text-right font-medium text-slate-900">{money(i.outstanding)}</Td>
                    <Td>
                      <StatusBadge status={i.status} />
                    </Td>
                    {canRemind && (
                      <Td className="text-right">{i.status !== 'PAID' && b.status === 'CONFIRMED' && <RemindButton installmentId={i.id} />}</Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle>Payments and refunds</CardTitle>
        </CardHeader>
        {s.transactions.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-600">No payments yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Transaction</Th>
                <Th>Booking</Th>
                <Th>Type</Th>
                <Th>Method</Th>
                <Th>Receipt</Th>
                <Th>Status</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <tbody>
              {s.transactions.map((x) => (
                <tr key={x.id}>
                  <Td className="whitespace-nowrap">{formatDate(x.paymentDate)}</Td>
                  <Td className="whitespace-nowrap font-medium text-slate-900">{x.transactionNumber}</Td>
                  <Td className="whitespace-nowrap">{x.bookingNumber}</Td>
                  <Td>
                    {humanize(x.type)} <span className="text-xs text-slate-600">· {humanize(x.category)}</span>
                  </Td>
                  <Td>
                    {methodLabel(x.paymentMethod)}
                    {x.transactionReference && <span className="block text-xs text-slate-600">{x.transactionReference}</span>}
                  </Td>
                  <Td className="whitespace-nowrap">{x.receiptNumber ?? '—'}</Td>
                  <Td>
                    <StatusBadge status={x.status} />
                  </Td>
                  <Td className={cn('text-right font-semibold', x.type === 'REFUND' ? 'text-red-700' : 'text-slate-900')}>
                    {x.type === 'REFUND' ? '− ' : ''}
                    {money(x.amount)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
