import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Ban, Check, IndianRupee, Undo2, X } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, pctUnitsToString } from '@/lib/money';
import { formatDate, formatDateTime, formatMobile } from '@/lib/format';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, KeyValue, ProgressBar } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { TransactionFormModal } from '@/components/forms/TransactionFormModal';

const STEPS = ['Booking created', 'Admin approval', 'Payments', 'Fully paid'];

export default function BookingDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { session, can } = useAuth();
  const role = session?.user.role;
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.bookings.getBooking(id), [id]);
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [cancel, setCancel] = useState(false);
  const [pay, setPay] = useState<'payment' | 'refund' | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { booking: b, customer, plot, project, broker, receipts: r } = data;
  const paidPct = (r.net / b.plotPricePaise) * 100;
  const live = b.status === 'PENDING' || b.status === 'APPROVED';
  const stepIdx = b.status === 'PENDING' ? 1 : b.status === 'APPROVED' ? (r.net >= b.plotPricePaise ? 4 : 2) : 0;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            Booking {b.code} <StatusBadge status={b.status} />
          </span>
        }
        subtitle={`${project.name} · Plot ${plot.plotNumber} · booked ${formatDate(b.bookingDate)}`}
        crumbs={[{ label: 'Bookings', to: '/bookings' }, { label: b.code }]}
        actions={
          <>
            {can('bookings:approve') && b.status === 'PENDING' && (
              <>
                <Button variant="secondary" icon={<X className="size-4" />} onClick={() => setDecision('REJECTED')}>
                  Reject
                </Button>
                <Button variant="success" icon={<Check className="size-4" />} onClick={() => setDecision('APPROVED')}>
                  Approve booking
                </Button>
              </>
            )}
            {can('transactions:write') && live && (
              <Button icon={<IndianRupee className="size-4" />} onClick={() => setPay('payment')}>
                Record payment
              </Button>
            )}
            {can('transactions:write') && !live && r.net > 0 && (
              <Button variant="secondary" icon={<Undo2 className="size-4" />} onClick={() => setPay('refund')}>
                Record refund
              </Button>
            )}
            {can('bookings:approve') && live && (
              <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setCancel(true)}>
                Cancel booking
              </Button>
            )}
          </>
        }
      />

      {live && (
        <Card className="mb-4">
          <ol className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-3 bg-white px-5 py-3.5">
                <span className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${i < stepIdx ? 'bg-emerald-600 text-white' : i === stepIdx ? 'bg-amber-500 text-white' : 'bg-slate-100 text-ink-3'}`}>
                  {i < stepIdx ? <Check className="size-3.5" /> : i + 1}
                </span>
                <span className={`text-sm ${i <= stepIdx ? 'font-medium text-ink' : 'text-ink-3'}`}>{s}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}
      {b.status === 'CANCELLED' && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Cancelled on {formatDate(b.cancelledAt)} – {b.cancelReason}. {r.net > 0 ? `${formatINR(r.net)} received is refundable.` : 'No balance held.'}
        </div>
      )}
      {b.status === 'REJECTED' && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Rejected by {b.decidedBy} on {formatDate(b.decidedAt)}{b.decisionRemarks ? ` – ${b.decisionRemarks}` : ''}.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Payment information" />
            <CardBody>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[
                  ['Plot price', b.plotPricePaise],
                  ['Booking amount', b.bookingAmountPaise],
                  ['Received (verified)', r.net],
                  ['Outstanding', r.outstanding],
                ].map(([l, v]) => (
                  <div key={l as string}>
                    <p className="text-xs text-ink-3">{l}</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums">{formatINR(v as number)}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4">
                <ProgressBar value={paidPct} tone={paidPct >= 100 ? 'green' : 'navy'} label="Payment progress" />
                <div className="mt-1.5 flex justify-between text-xs text-ink-3">
                  <span>{Math.round(paidPct)}% paid</span>
                  {r.pendingVerification > 0 && <span className="text-amber-700">{formatINR(r.pendingVerification)} awaiting verification</span>}
                  {r.refunded > 0 && <span className="text-red-700">{formatINR(r.refunded)} refunded</span>}
                </div>
              </div>
            </CardBody>
            <DataTable
              rows={data.transactions}
              rowKey={(t) => t.id}
              onRowClick={(t) => nav(`/transactions/${t.id}`)}
              empty={<EmptyState title="No payments recorded yet" />}
              columns={[
                { key: 'code', header: 'Transaction', cell: (t) => <span className="font-medium">{t.code}</span> },
                { key: 'date', header: 'Date', cell: (t) => formatDate(t.transactionDate) },
                { key: 'type', header: 'Type', cell: (t) => humanize(t.type) },
                { key: 'method', header: 'Method', cell: (t) => humanize(t.paymentMethod) },
                { key: 'ref', header: 'Reference', cell: (t) => <span className="font-mono text-xs">{t.paymentReference}</span> },
                { key: 'amt', header: 'Amount', align: 'right', cell: (t) => <span className={t.type === 'REFUND' ? 'text-red-700' : 'font-medium'}>{t.type === 'REFUND' ? '−' : ''}{formatINR(t.amountPaise)}</span> },
                { key: 'status', header: 'Verification', cell: (t) => <StatusBadge status={t.verificationStatus} /> },
              ]}
            />
          </Card>

          {data.commissions.length > 0 && (
            <Card>
              <CardHeader title="Commission generated" subtitle="Only from verified payments, using the configuration version in force at the time" />
              <DataTable
                rows={data.commissions}
                rowKey={(c) => c.id}
                columns={[
                  { key: 'code', header: 'Commission', cell: (c) => c.code },
                  { key: 'who', header: 'Beneficiary', cell: (c) => <span className="flex items-center gap-2">{c.beneficiaryName} <LevelBadge level={c.beneficiaryLevel} /></span> },
                  { key: 'cat', header: 'Type', cell: (c) => <StatusBadge status={c.category} /> },
                  { key: 'rate', header: 'Rate', align: 'right', cell: (c) => `${pctUnitsToString(c.pctUnits)}%` },
                  { key: 'amt', header: 'Amount', align: 'right', cell: (c) => <span className={c.amountPaise < 0 ? 'text-red-700' : 'font-medium'}>{formatINR(c.amountPaise, { exact: true })}</span> },
                  { key: 'v', header: 'Config', cell: (c) => `v${c.configVersion}` },
                  { key: 'st', header: 'Status', cell: (c) => <StatusBadge status={c.paymentStatus === 'PAID' ? 'PAID' : c.approvalStatus} /> },
                ]}
              />
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Customer" />
            <CardBody>
              <KeyValue
                cols={1}
                items={[
                  { label: 'Name', value: role === 'CUSTOMER' ? customer.fullName : <Link to={`/customers/${customer.id}`} className="text-navy-700 hover:underline">{customer.fullName}</Link> },
                  { label: 'Customer ID', value: customer.code },
                  { label: 'Mobile', value: formatMobile(customer.mobile) },
                  { label: 'KYC', value: <StatusBadge status={customer.kycStatus} /> },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Plot" />
            <CardBody>
              <KeyValue
                cols={1}
                items={[
                  { label: 'Plot', value: role === 'CUSTOMER' ? `${plot.plotNumber}` : <Link to={`/plots/${plot.id}`} className="text-navy-700 hover:underline">Plot {plot.plotNumber}</Link> },
                  { label: 'Project', value: `${project.name}, ${project.location}` },
                  { label: 'Area', value: `${plot.areaSqFt.toLocaleString('en-IN')} sq ft @ ${formatINR(plot.pricePerSqFtPaise)}` },
                  { label: 'Plot status', value: <StatusBadge status={plot.bookingId === b.id ? plot.status : 'AVAILABLE'} /> },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Broker" />
            <CardBody>
              <KeyValue
                cols={1}
                items={[
                  { label: 'Selling broker', value: <span className="flex items-center gap-2">{broker.fullName} <LevelBadge level={broker.level} /></span> },
                  { label: 'Broker ID', value: broker.code },
                  { label: 'Contact', value: formatMobile(broker.mobile) },
                ]}
              />
            </CardBody>
          </Card>
          {data.activity.length > 0 && (
            <Card>
              <CardHeader title="Audit trail" />
              <ul className="space-y-3 p-5 text-sm">
                {data.activity.map((a) => (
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
        </div>
      </div>

      <ConfirmDialog
        open={!!decision}
        onClose={() => setDecision(null)}
        title={decision === 'APPROVED' ? `Approve ${b.code}?` : `Reject ${b.code}?`}
        tone={decision === 'APPROVED' ? 'success' : 'danger'}
        confirmLabel={decision === 'APPROVED' ? 'Approve' : 'Reject booking'}
        requireReason={decision === 'REJECTED'}
        reasonLabel="Remarks"
        summary={
          <KeyValue
            items={[
              { label: 'Customer', value: customer.fullName },
              { label: 'Plot', value: `${plot.plotNumber}, ${project.name}` },
              { label: 'Plot price', value: formatINR(b.plotPricePaise) },
              { label: 'Verified received', value: formatINR(r.net) },
            ]}
          />
        }
        message={decision === 'APPROVED' ? 'Approval confirms the sale. Commission becomes eligible on verified payments (subject to KYC rules).' : 'The plot will be released back to Available. Record a refund for any money received.'}
        onConfirm={(remarks) =>
          run(() => api.bookings.decideBooking(b.id, { decision: decision!, remarks }), (res) => (decision === 'APPROVED' ? `Booking approved${res.commissionsGenerated ? ` · ${res.commissionsGenerated} commission record(s) generated` : ''}` : 'Booking rejected'))
        }
      />
      <ConfirmDialog
        open={cancel}
        onClose={() => setCancel(false)}
        title={`Cancel ${b.code}?`}
        tone="danger"
        confirmLabel="Cancel booking"
        requireReason
        reasonLabel="Cancellation reason"
        message="The plot returns to inventory. Unpaid commission on this booking is voided and any commission already paid is clawed back through reversal entries. This cannot be undone."
        onConfirm={(reason) => run(() => api.bookings.cancelBooking(b.id, { reason }), (res) => (res.refundableAmountPaise > 0 ? `Booking cancelled – ${formatINR(res.refundableAmountPaise)} to refund` : 'Booking cancelled'))}
      />
      <TransactionFormModal open={!!pay} onClose={() => setPay(null)} bookingId={b.id} refund={pay === 'refund'} />
    </>
  );
}
