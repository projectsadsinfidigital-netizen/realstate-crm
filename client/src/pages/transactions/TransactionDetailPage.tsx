import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, Download, ShieldAlert, X } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, pctUnitsToString } from '@/lib/money';
import { formatDate, formatDateTime } from '@/lib/format';
import { downloadReceipt } from '@/lib/pdf';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, KeyValue } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ErrorState, PageLoader } from '@/components/ui/States';
import { DocumentsCard } from '@/components/DocumentsCard';

export default function TransactionDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { session, can } = useAuth();
  const role = session?.user.role;
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.transactions.getTransaction(id), [id]);
  const [decision, setDecision] = useState<'VERIFIED' | 'REJECTED' | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { transaction: t, booking, customer, plot, project, broker, receipts } = data;
  const refund = t.type === 'REFUND';

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {t.code} <StatusBadge status={t.verificationStatus} />
          </span>
        }
        subtitle={`${humanize(t.type)} · ${formatDate(t.transactionDate)} · recorded by ${t.recordedBy}`}
        crumbs={[{ label: role === 'CUSTOMER' ? 'Payments & Receipts' : 'Transactions', to: '/transactions' }, { label: t.code }]}
        actions={
          <>
            {t.verificationStatus === 'VERIFIED' && (
              <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => downloadReceipt(data)}>
                Download {refund ? 'voucher' : 'receipt'}
              </Button>
            )}
            {can('transactions:verify') && t.verificationStatus === 'PENDING' && (
              <>
                <Button variant="secondary" icon={<X className="size-4" />} onClick={() => setDecision('REJECTED')}>
                  Reject
                </Button>
                <Button variant="success" icon={<Check className="size-4" />} onClick={() => setDecision('VERIFIED')}>
                  Verify payment
                </Button>
              </>
            )}
          </>
        }
      />
      {t.verificationStatus === 'PENDING' && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>This payment has not been verified. It does not count towards the received amount, no receipt is issued and no commission is generated until an administrator verifies it.</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Transaction details" />
            <CardBody>
              <div className="mb-5">
                <p className="text-xs text-ink-3">Amount</p>
                <p className={`text-3xl font-semibold tracking-tight tabular-nums ${refund ? 'text-red-700' : ''}`}>
                  {refund ? '−' : ''}
                  {formatINR(t.amountPaise, { exact: true })}
                </p>
              </div>
              <KeyValue
                cols={3}
                items={[
                  { label: 'Transaction type', value: humanize(t.type) },
                  { label: 'Payment method', value: humanize(t.paymentMethod) },
                  { label: 'Payment reference', value: <span className="font-mono">{t.paymentReference}</span> },
                  { label: 'Transaction date', value: formatDate(t.transactionDate) },
                  { label: 'Receipt number', value: t.receiptNo ?? 'Issued on verification' },
                  { label: 'Verified by', value: t.verifiedBy ? `${t.verifiedBy}, ${formatDateTime(t.verifiedAt)}` : '—' },
                  { label: 'Booking', value: role === 'CUSTOMER' ? booking.code : <Link to={`/bookings/${booking.id}`} className="text-navy-700 hover:underline">{booking.code}</Link> },
                  { label: 'Customer', value: role === 'CUSTOMER' ? customer.fullName : <Link to={`/customers/${customer.id}`} className="text-navy-700 hover:underline">{customer.fullName}</Link> },
                  { label: 'Plot', value: `${plot.plotNumber}, ${project.name}` },
                ]}
              />
              {t.remarks && <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-ink-2">{t.remarks}</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Payment history for this booking" subtitle={`Partial payments and refunds on ${booking.code}`} />
            <DataTable
              rows={data.paymentHistory}
              rowKey={(x) => x.id}
              onRowClick={(x) => x.id !== t.id && nav(`/transactions/${x.id}`)}
              columns={[
                { key: 'code', header: 'Transaction', cell: (x) => <span className={x.id === t.id ? 'font-semibold text-navy-800' : 'font-medium'}>{x.code}{x.id === t.id ? ' (this)' : ''}</span> },
                { key: 'date', header: 'Date', cell: (x) => formatDate(x.transactionDate) },
                { key: 'type', header: 'Type', cell: (x) => humanize(x.type) },
                { key: 'amt', header: 'Amount', align: 'right', cell: (x) => <span className={x.type === 'REFUND' ? 'text-red-700' : ''}>{x.type === 'REFUND' ? '−' : ''}{formatINR(x.amountPaise)}</span> },
                { key: 'st', header: 'Status', cell: (x) => <StatusBadge status={x.verificationStatus} /> },
              ]}
              footer={
                <tfoot>
                  <tr className="bg-slate-50 text-sm">
                    <td className="td font-semibold" colSpan={3}>
                      Plot price {formatINR(booking.plotPricePaise)} · Received {formatINR(receipts.net)}
                    </td>
                    <td className="td text-right font-semibold" colSpan={2}>
                      Outstanding {formatINR(receipts.outstanding)}
                    </td>
                  </tr>
                </tfoot>
              }
            />
          </Card>

          {data.commissions.length > 0 && (
            <Card>
              <CardHeader title="Commission from this transaction" subtitle={t.commissionNote} />
              <DataTable
                rows={data.commissions}
                rowKey={(c) => c.id}
                columns={[
                  { key: 'who', header: 'Beneficiary', cell: (c) => <span className="flex items-center gap-2">{c.beneficiaryName} <LevelBadge level={c.beneficiaryLevel} /></span> },
                  { key: 'cat', header: 'Type', cell: (c) => <StatusBadge status={c.category} /> },
                  { key: 'calc', header: 'Calculation', cell: (c) => <span className="text-xs text-ink-2 tabular-nums">{formatINR(Math.abs(c.eligibleAmountPaise))} × {pctUnitsToString(c.pctUnits)}%</span> },
                  { key: 'amt', header: 'Amount', align: 'right', cell: (c) => <span className={c.amountPaise < 0 ? 'text-red-700' : 'font-medium'}>{formatINR(c.amountPaise, { exact: true })}</span> },
                  { key: 'st', header: 'Status', cell: (c) => <StatusBadge status={c.paymentStatus === 'PAID' ? 'PAID' : c.approvalStatus} /> },
                ]}
              />
            </Card>
          )}
          {data.commissions.length === 0 && t.commissionNote && role !== 'CUSTOMER' && (
            <p className="rounded-lg border border-line bg-white px-4 py-3 text-sm text-ink-2">
              <b>Commission engine:</b> {t.commissionNote}
            </p>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Outstanding balance" />
            <CardBody>
              <p className="text-2xl font-semibold tabular-nums">{formatINR(receipts.outstanding)}</p>
              <p className="mt-1 text-xs text-ink-3">
                of {formatINR(booking.plotPricePaise)} plot price · selling broker {broker.fullName}
              </p>
            </CardBody>
          </Card>
          {role === 'SUPER_ADMIN' && (
            <Card>
              <CardHeader title="Audit history" />
              <ul className="space-y-3 p-5 text-sm">
                {data.audit.map((a) => (
                  <li key={a.id}>
                    <p>{a.summary}</p>
                    <p className="text-xs text-ink-3">
                      {a.actorName} · {formatDateTime(a.at)}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {role === 'SUPER_ADMIN' && <DocumentsCard entityType="TRANSACTION" entityId={t.id} documents={data.documents} canUpload title="Payment proof" categories={['Bank statement', 'Cheque copy', 'UPI screenshot', 'Other']} />}
        </div>
      </div>
      <ConfirmDialog
        open={!!decision}
        onClose={() => setDecision(null)}
        title={decision === 'VERIFIED' ? `Verify ${t.code}?` : `Reject ${t.code}?`}
        tone={decision === 'VERIFIED' ? 'success' : 'danger'}
        confirmLabel={decision === 'VERIFIED' ? 'Verify payment' : 'Reject payment'}
        requireReason={decision === 'REJECTED'}
        reasonLabel="Verification remarks"
        summary={
          <KeyValue
            items={[
              { label: 'Amount', value: formatINR(t.amountPaise, { exact: true }) },
              { label: 'Method', value: humanize(t.paymentMethod) },
              { label: 'Reference', value: t.paymentReference },
              { label: 'Customer', value: customer.fullName },
            ]}
          />
        }
        message={
          decision === 'VERIFIED'
            ? refund
              ? 'Confirm the refund has left the company account. Commission on the refunded amount will be reversed.'
              : 'Confirm the funds are in the company account. A receipt will be issued and commission evaluated using the active rules.'
            : 'Use this when the cheque bounced or the reference could not be matched.'
        }
        onConfirm={(remarks) =>
          run(() => api.transactions.verifyTransaction(t.id, { decision: decision!, remarks }), (res) =>
            decision === 'VERIFIED' ? `Payment verified${res.commissionsCreated ? ` · ${res.commissionsCreated} commission record(s)` : ''}` : 'Payment rejected',
          )
        }
      />
    </>
  );
}
