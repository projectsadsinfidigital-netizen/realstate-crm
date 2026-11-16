import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, FileDown, FileText, IndianRupee, Plus, Receipt, Undo2, Wallet } from 'lucide-react';
import {
  PAYMENT_CATEGORIES,
  PAYMENT_METHODS,
  adjustmentSchema,
  cancellationDecisionSchema,
  cancellationRequestSchema,
  decisionSchema,
  generateScheduleSchema,
  humanize,
  installmentPaymentSchema,
  installmentSchema,
  payRefundSchema,
  recordPaymentSchema,
  refundTransactionSchema,
  reverseTransactionSchema,
  verifyTransactionSchema,
  type BookingDetailDto,
  type InstallmentDto,
  type ReceiptDto,
  type RefundDto,
  type TransactionDto,
} from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, StatCard, useToast } from '@rems/ui/components/common/feedback';
import { FieldsDialog, type FieldDef } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatINR } from '@rems/utils/format';
import { downloadAllotmentLetter, downloadReceipt } from '@rems/utils/pdf-lazy';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

const today = () => new Date().toISOString().slice(0, 10);
const inr = (v: string) => formatINR(v);
const methodOptions = PAYMENT_METHODS.map((m) => ({ value: m, label: humanize(m) }));
const paymentFields = (withCategory: boolean): FieldDef[] => [
  ...(withCategory ? [{ name: 'category', label: 'Category', type: 'select' as const, options: PAYMENT_CATEGORIES.map((c) => ({ value: c, label: humanize(c) })) }] : []),
  { name: 'amount', label: 'Amount (₹)', type: 'money', required: true },
  { name: 'paymentMethod', label: 'Method', type: 'select', options: methodOptions },
  { name: 'transactionReference', label: 'Reference (UTR / cheque no. / UPI ref)', hidden: (v) => v.paymentMethod === 'CASH', required: true },
  { name: 'paymentDate', label: 'Payment date', type: 'date', required: true },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

type Action =
  | { kind: 'pay' }
  | { kind: 'payInstallment'; inst: InstallmentDto }
  | { kind: 'verify'; tx: TransactionDto }
  | { kind: 'fail'; tx: TransactionDto }
  | { kind: 'reverse'; tx: TransactionDto }
  | { kind: 'refund'; tx: TransactionDto }
  | { kind: 'payRefund'; refund: RefundDto }
  | { kind: 'addInstallment' }
  | { kind: 'schedule' }
  | { kind: 'cancelInstallment'; inst: InstallmentDto }
  | { kind: 'adjust' }
  | { kind: 'decideAdjustment'; id: string; approve: boolean }
  | { kind: 'cancel' }
  | { kind: 'decideCancel'; approve: boolean }
  | { kind: 'confirm' }
  | { kind: 'complete' };

export function BookingDetailPage() {
  const { id = '' } = useParams();
  const { can, me } = useAuth();
  const toast = useToast();
  const [action, setAction] = useState<Action | null>(null);
  const close = () => setAction(null);
  const readOnly = me?.subscription?.access === 'READ_ONLY';
  const q = useQuery({ queryKey: ['booking', id], queryFn: () => api.get<BookingDetailDto>(`/bookings/${id}`) });

  const invalidate = [['booking', id], ['bookings'], ['dashboard'], ['transactions'], ['installments'], ['refunds'], ['commissions'], ['layout-grid'], ['notifications']];
  const m = useCrudMutation((fn: () => Promise<unknown>) => fn(), { invalidate, onSuccess: close });
  const run = (fn: () => Promise<unknown>, success: string) => m.mutate(fn, { onSuccess: () => toast.success(success) });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data!;
  const s = b.summary;
  const live = b.status !== 'CANCELLED';
  const manage = can('bookings:manage') && !readOnly;
  const money = can('transactions:manage') && !readOnly;
  const pendingCancel = b.cancellation?.status === 'PENDING';

  const receipt = async (txId: string) => {
    try {
      downloadReceipt(await api.get<ReceiptDto>(`/transactions/${txId}/receipt`));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <>
      <Link to="/bookings" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Bookings
      </Link>
      <PageHeader
        title={`Booking ${b.bookingNumber}`}
        description={`${b.property.propertyCode} · ${b.project.projectName} · ${b.customer.fullName} · booked ${formatDate(b.bookingDate)}`}
        actions={
          <>
            <StatusBadge status={b.status} />
            <StatusBadge status={b.paymentStatus} />
            {b.allotment && (
              <Button variant="outline" onClick={() => downloadAllotmentLetter(b)}>
                <FileDown /> Allotment letter
              </Button>
            )}
            {manage && b.status === 'PENDING' && (
              <Button onClick={() => setAction({ kind: 'confirm' })}>
                <CheckCircle2 /> Confirm
              </Button>
            )}
            {manage && b.status === 'CONFIRMED' && (
              <Button onClick={() => setAction({ kind: 'complete' })}>
                <CheckCircle2 /> Complete sale
              </Button>
            )}
            {can('bookings:cancel') && !readOnly && live && b.status !== 'COMPLETED' && !pendingCancel && (
              <Button variant="outline" onClick={() => setAction({ kind: 'cancel' })}>
                <Ban /> Request cancellation
              </Button>
            )}
          </>
        }
      />

      {pendingCancel && (
        <Card className="mb-6 border-amber-300 bg-amber-50">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
            <div>
              <p className="font-semibold">Cancellation requested · refund {inr(b.cancellation!.refundAmount)}</p>
              <p>{b.cancellation!.reason}</p>
            </div>
            {can('cancellations:approve') && !readOnly && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setAction({ kind: 'decideCancel', approve: false })}>
                  Reject
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setAction({ kind: 'decideCancel', approve: true })}>
                  Approve cancellation
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {b.cancellation && b.cancellation.status !== 'PENDING' && (
        <p className="mb-6 rounded-md bg-muted px-4 py-2 text-sm">
          Cancellation {b.cancellation.status.toLowerCase()} {b.cancellation.decidedAt && `on ${formatDate(b.cancellation.decidedAt)}`}
          {b.cancellation.decisionRemarks && ` – ${b.cancellation.decisionRemarks}`}
        </p>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Payable" value={inr(s.payable)} sub={Number(s.approvedAdjustments) ? `incl. adjustments ${inr(s.approvedAdjustments)}` : `booking amount ${inr(b.bookingAmount)}`} icon={IndianRupee} tone="blue" />
        <StatCard label="Received (verified)" value={inr(s.netCollected)} sub={Number(s.refunded) ? `${inr(s.collected)} received − ${inr(s.refunded)} refunded` : undefined} icon={Wallet} tone="green" />
        <StatCard label="Awaiting verification" value={inr(s.pendingVerification)} sub="Not counted until verified" icon={Receipt} tone="amber" />
        <StatCard label="Outstanding" value={inr(s.outstanding)} icon={FileText} tone={Number(s.outstanding) > 0 ? 'rose' : 'slate'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* ------------------------------------------------ payments */}
          <Section
            title="Payments & refunds"
            action={
              money &&
              live && (
                <Button size="sm" onClick={() => setAction({ kind: 'pay' })}>
                  <Plus /> Record payment
                </Button>
              )
            }
          >
            {b.transactions.length === 0 ? (
              <Empty text="No payments recorded yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Transaction</Th>
                    <Th>Method</Th>
                    <Th className="text-right">Amount</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {b.transactions.map((t) => (
                    <tr key={t.id}>
                      <Td>
                        <p className="font-medium">{t.transactionNumber}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDate(t.paymentDate)} · {humanize(t.category)}
                        </p>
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
                        {t.statusReason && <p className="mt-1 max-w-40 text-xs text-muted-foreground">{t.statusReason}</p>}
                      </Td>
                      <Td className="text-right">
                        <div className="flex justify-end gap-1">
                          {t.receiptNumber && (
                            <Button size="sm" variant="ghost" onClick={() => receipt(t.id)} title="Download receipt">
                              <FileDown /> {t.receiptNumber}
                            </Button>
                          )}
                          {money && t.type === 'PAYMENT' && t.status === 'PENDING' && (
                            <>
                              <Button size="sm" onClick={() => setAction({ kind: 'verify', tx: t })}>
                                Verify
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setAction({ kind: 'fail', tx: t })}>
                                Failed
                              </Button>
                            </>
                          )}
                          {money && t.type === 'PAYMENT' && t.status === 'SUCCESS' && (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'refund', tx: t })} title="Refund">
                                <Undo2 />
                              </Button>
                              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setAction({ kind: 'reverse', tx: t })}>
                                Reverse
                              </Button>
                            </>
                          )}
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Section>

          {b.refunds.length > 0 && (
            <Section title="Refunds">
              <Table>
                <thead>
                  <tr>
                    <Th>Refund</Th>
                    <Th>Reason</Th>
                    <Th className="text-right">Amount</Th>
                    <Th>Status</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {b.refunds.map((r) => (
                    <tr key={r.id}>
                      <Td className="font-medium">{r.refundNumber}</Td>
                      <Td className="text-sm">{r.reason}</Td>
                      <Td className="text-right">{inr(r.amount)}</Td>
                      <Td>
                        <StatusBadge status={r.status} />
                      </Td>
                      <Td className="text-right">
                        {money && r.status === 'PENDING' && (
                          <Button size="sm" onClick={() => setAction({ kind: 'payRefund', refund: r })}>
                            Pay refund
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Section>
          )}

          {/* ------------------------------------------------ installments */}
          <Section
            title="Payment schedule"
            action={
              can('installments:manage') &&
              !readOnly &&
              live && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAction({ kind: 'schedule' })}>
                    Generate schedule
                  </Button>
                  <Button size="sm" onClick={() => setAction({ kind: 'addInstallment' })}>
                    <Plus /> Installment
                  </Button>
                </div>
              )
            }
          >
            {b.installments.length === 0 ? (
              <Empty text="No installments. Generate a schedule or add installments one by one." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>#</Th>
                    <Th>Due</Th>
                    <Th className="text-right">Amount</Th>
                    <Th className="text-right">Paid</Th>
                    <Th>Status</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {b.installments.map((i) => (
                    <tr key={i.id}>
                      <Td>{i.installmentNumber}</Td>
                      <Td>
                        {formatDate(i.dueDate)}
                        {i.description && <p className="text-xs text-muted-foreground">{i.description}</p>}
                      </Td>
                      <Td className="text-right">{inr(i.dueAmount)}</Td>
                      <Td className="text-right">{inr(i.amountPaid)}</Td>
                      <Td>
                        <StatusBadge status={i.status} />
                      </Td>
                      <Td className="text-right">
                        <div className="flex justify-end gap-1">
                          {money && i.status !== 'PAID' && (
                            <Button size="sm" variant="outline" onClick={() => setAction({ kind: 'payInstallment', inst: i })}>
                              Record payment
                            </Button>
                          )}
                          {can('installments:manage') && !readOnly && i.status !== 'PAID' && Number(i.amountPaid) === 0 && (
                            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setAction({ kind: 'cancelInstallment', inst: i })}>
                              Remove
                            </Button>
                          )}
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Section>

          {/* ------------------------------------------------ adjustments */}
          <Section
            title="Price adjustments"
            action={
              manage &&
              live && (
                <Button size="sm" variant="outline" onClick={() => setAction({ kind: 'adjust' })}>
                  <Plus /> Adjustment
                </Button>
              )
            }
          >
            {b.adjustments.length === 0 ? (
              <Empty text="No adjustments. Discounts (negative) and extra charges (positive) need approval before they change the payable amount." />
            ) : (
              <div className="divide-y divide-border">
                {b.adjustments.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                    <div>
                      <p className={`font-medium ${Number(a.amount) < 0 ? 'text-emerald-700' : ''}`}>{inr(a.amount)}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.reason} · {formatDate(a.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={a.status} />
                      {a.status === 'PENDING' && can('adjustments:approve') && !readOnly && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => setAction({ kind: 'decideAdjustment', id: a.id, approve: false })}>
                            Reject
                          </Button>
                          <Button size="sm" onClick={() => setAction({ kind: 'decideAdjustment', id: a.id, approve: true })}>
                            Approve
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          {can('commissions:read') && b.broker && (
            <Section title="Broker commission">
              {b.commissions.length === 0 ? (
                <Empty text="No commission yet. It is generated on verified payments once the booking is confirmed (if the broker's level has a rate)." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Commission</Th>
                      <Th>Broker</Th>
                      <Th>Type</Th>
                      <Th className="text-right">Rate</Th>
                      <Th className="text-right">Amount</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.commissions.map((c) => (
                      <tr key={c.id}>
                        <Td className="font-medium">{c.commissionNumber}</Td>
                        <Td className="text-sm">{c.broker.fullName}</Td>
                        <Td>
                          <StatusBadge status={c.kind} />
                        </Td>
                        <Td className="text-right">{Number(c.rateSnapshot)}%</Td>
                        <Td className="text-right font-medium">{inr(c.amount)}</Td>
                        <Td>
                          <StatusBadge status={c.status} />
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Section>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Customer</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Link to={`/customers/${b.customer.id}`} className="font-medium text-primary hover:underline">
                {b.customer.fullName}
              </Link>
              <KV k="Code" v={b.customer.customerCode} />
              <KV k="Mobile" v={b.customer.mobile} />
              <KV k="Email" v={b.customer.email} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Property</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Link to={`/inventory/${b.property.id}`} className="font-medium text-primary hover:underline">
                {b.property.propertyCode}
              </Link>
              <KV k="Project" v={b.project.projectName} />
              <KV k="Layout" v={b.property.layoutName} />
              <KV k="Area" v={`${Number(b.property.area).toLocaleString('en-IN')} ${b.property.areaUnit.toLowerCase()}`} />
              <KV k="Status" v={<StatusBadge status={b.property.status} />} />
              <KV k="Allotment" v={b.allotment?.allotmentNumber} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Broker</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {b.broker ? (
                <>
                  {can('brokers:read') ? (
                    <Link to={`/brokers/${b.broker.id}`} className="font-medium text-primary hover:underline">
                      {b.broker.fullName}
                    </Link>
                  ) : (
                    <p className="font-medium">{b.broker.fullName}</p>
                  )}
                  <KV k="Code" v={b.broker.brokerCode} />
                </>
              ) : (
                <p className="text-muted-foreground">Direct sale</p>
              )}
            </CardContent>
          </Card>
          {(b.referenceNumber || b.notes) && (
            <Card>
              <CardContent className="space-y-2 text-sm">
                <KV k="Reference" v={b.referenceNumber} />
                {b.notes && <p className="text-muted-foreground">{b.notes}</p>}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* ------------------------------------------------ dialogs */}
      <FieldsDialog
        open={action?.kind === 'pay'}
        onClose={close}
        title="Record payment"
        description="Recorded as pending; it counts as received only after verification."
        fields={paymentFields(true)}
        initial={{ category: Number(s.netCollected) < Number(b.bookingAmount) ? 'BOOKING_AMOUNT' : 'INSTALLMENT', paymentMethod: 'UPI', paymentDate: today() }}
        schema={recordPaymentSchema}
        toInput={(v) => ({ ...v, bookingId: b.id })}
        pending={m.isPending}
        onSubmit={(v) => run(() => api.post('/transactions', v), 'Payment recorded – awaiting verification.')}
      />
      {action?.kind === 'payInstallment' && (
        <FieldsDialog
          open
          onClose={close}
          title={`Payment for installment #${action.inst.installmentNumber}`}
          fields={paymentFields(false)}
          initial={{ amount: action.inst.outstanding, paymentMethod: 'UPI', paymentDate: today() }}
          schema={installmentPaymentSchema}
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/installments/${action.inst.id}/payment`, v), 'Payment recorded – awaiting verification.')}
        />
      )}
      {action?.kind === 'verify' && (
        <ConfirmDialog
          open
          title={`Verify ${action.tx.transactionNumber}?`}
          message={`Confirm that ${inr(action.tx.amount)} was received${action.tx.transactionReference ? ` (ref ${action.tx.transactionReference})` : ''}. A receipt is issued and broker commission is calculated.`}
          confirmLabel="Mark as received"
          pending={m.isPending}
          onConfirm={() => run(() => api.post(`/transactions/${action.tx.id}/verify`, { outcome: 'SUCCESS' }), 'Payment verified. Receipt issued.')}
          onClose={close}
        />
      )}
      {action?.kind === 'fail' && (
        <FieldsDialog
          open
          onClose={close}
          title="Mark payment as failed"
          fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
          schema={verifyTransactionSchema}
          toInput={(v) => ({ outcome: 'FAILED', reason: v.reason })}
          submitLabel="Mark failed"
          destructive
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/transactions/${action.tx.id}/verify`, v), 'Payment marked as failed.')}
        />
      )}
      {action?.kind === 'reverse' && (
        <FieldsDialog
          open
          onClose={close}
          title={`Reverse ${action.tx.transactionNumber}`}
          description="Use for a bounced cheque or a chargeback. Commission from this payment is voided or clawed back."
          fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
          schema={reverseTransactionSchema}
          submitLabel="Reverse payment"
          destructive
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/transactions/${action.tx.id}/reverse`, v), 'Payment reversed.')}
        />
      )}
      {action?.kind === 'refund' && (
        <FieldsDialog
          open
          onClose={close}
          title={`Refund from ${action.tx.transactionNumber}`}
          description="Creates a refund to be paid out. Money held and commission change when the refund is paid."
          fields={[
            { name: 'amount', label: 'Refund amount (₹)', type: 'money', required: true },
            { name: 'reason', label: 'Reason', type: 'textarea', required: true },
          ]}
          initial={{ amount: action.tx.amount }}
          schema={refundTransactionSchema}
          submitLabel="Create refund"
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/transactions/${action.tx.id}/refund`, v), 'Refund created.')}
        />
      )}
      {action?.kind === 'payRefund' && (
        <FieldsDialog
          open
          onClose={close}
          title={`Pay refund ${action.refund.refundNumber}`}
          description={`${inr(action.refund.amount)} to ${b.customer.fullName}.`}
          fields={[
            { name: 'paymentMethod', label: 'Method', type: 'select', options: methodOptions },
            { name: 'transactionReference', label: 'Reference', required: true, hidden: (v) => v.paymentMethod === 'CASH' },
            { name: 'paymentDate', label: 'Paid on', type: 'date', required: true },
          ]}
          initial={{ paymentMethod: 'BANK_TRANSFER', paymentDate: today() }}
          schema={payRefundSchema}
          submitLabel="Record refund payment"
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/refunds/${action.refund.id}/pay`, v), 'Refund paid.')}
        />
      )}
      <FieldsDialog
        open={action?.kind === 'addInstallment'}
        onClose={close}
        title="Add installment"
        fields={[
          { name: 'dueDate', label: 'Due date', type: 'date', required: true },
          { name: 'dueAmount', label: 'Amount (₹)', type: 'money', required: true },
          { name: 'description', label: 'Description', placeholder: 'e.g. On registration' },
        ]}
        schema={installmentSchema}
        toInput={(v) => ({ ...v, bookingId: b.id })}
        pending={m.isPending}
        onSubmit={(v) => run(() => api.post('/installments', v), 'Installment added.')}
      />
      <FieldsDialog
        open={action?.kind === 'schedule'}
        onClose={close}
        title="Generate payment schedule"
        description={`Splits the unscheduled balance of ${inr(s.payable)} into equal installments (the booking amount is scheduled first).`}
        fields={[
          { name: 'count', label: 'Number of installments', type: 'number', required: true },
          { name: 'firstDueDate', label: 'First due date', type: 'date', required: true },
          { name: 'intervalMonths', label: 'Months between installments', type: 'number', required: true },
        ]}
        initial={{ count: '6', firstDueDate: today(), intervalMonths: '1' }}
        schema={generateScheduleSchema}
        toInput={(v) => ({ bookingId: b.id, count: Number(v.count), firstDueDate: v.firstDueDate, intervalMonths: Number(v.intervalMonths) })}
        submitLabel="Generate"
        pending={m.isPending}
        onSubmit={(v) => run(() => api.post('/installments/generate', v), 'Schedule generated.')}
      />
      {action?.kind === 'cancelInstallment' && (
        <ConfirmDialog
          open
          title={`Remove installment #${action.inst.installmentNumber}?`}
          message="The installment is cancelled (kept in history) and no longer expected."
          confirmLabel="Remove"
          destructive
          pending={m.isPending}
          onConfirm={() => run(() => api.post(`/installments/${action.inst.id}/cancel`, {}), 'Installment removed.')}
          onClose={close}
        />
      )}
      <FieldsDialog
        open={action?.kind === 'adjust'}
        onClose={close}
        title="Price adjustment"
        description="Negative = discount, positive = extra charge. Takes effect after approval."
        fields={[
          { name: 'amount', label: 'Amount (₹)', type: 'money', required: true, placeholder: '-25000' },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true },
        ]}
        schema={adjustmentSchema}
        pending={m.isPending}
        onSubmit={(v) => run(() => api.post(`/bookings/${b.id}/adjustments`, v), 'Adjustment submitted for approval.')}
      />
      {action?.kind === 'decideAdjustment' && (
        <FieldsDialog
          open
          onClose={close}
          title={action.approve ? 'Approve adjustment' : 'Reject adjustment'}
          fields={[{ name: 'remarks', label: 'Remarks', type: 'textarea' }]}
          schema={decisionSchema}
          toInput={(v) => ({ approve: action.approve, remarks: v.remarks })}
          submitLabel={action.approve ? 'Approve' : 'Reject'}
          destructive={!action.approve}
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/adjustments/${action.id}/decision`, v), action.approve ? 'Adjustment approved.' : 'Adjustment rejected.')}
        />
      )}
      <FieldsDialog
        open={action?.kind === 'cancel'}
        onClose={close}
        title="Request cancellation"
        description={`Money received so far: ${inr(s.netCollected)}. Enter the amount to refund – an approver confirms it.`}
        fields={[
          { name: 'refundAmount', label: 'Refund amount (₹)', type: 'money', required: true },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true },
        ]}
        initial={{ refundAmount: s.netCollected }}
        schema={cancellationRequestSchema}
        submitLabel="Submit request"
        destructive
        pending={m.isPending}
        onSubmit={(v) => run(() => api.post(`/bookings/${b.id}/cancel`, v), 'Cancellation requested.')}
      />
      {action?.kind === 'decideCancel' && (
        <FieldsDialog
          open
          onClose={close}
          title={action.approve ? 'Approve cancellation' : 'Reject cancellation'}
          description={
            action.approve
              ? 'The booking is cancelled, the property becomes available again, unpaid commission is voided and the refund is recorded as payable.'
              : undefined
          }
          fields={[
            ...(action.approve ? [{ name: 'refundAmount', label: 'Refund amount (₹)', type: 'money' as const, required: true }] : []),
            { name: 'remarks', label: 'Remarks', type: 'textarea', required: true },
          ]}
          initial={{ refundAmount: b.cancellation?.refundAmount ?? '0' }}
          schema={cancellationDecisionSchema}
          toInput={(v) => ({ approve: action.approve, remarks: v.remarks, ...(action.approve ? { refundAmount: v.refundAmount } : {}) })}
          submitLabel={action.approve ? 'Approve & cancel booking' : 'Reject request'}
          destructive={action.approve}
          pending={m.isPending}
          onSubmit={(v) => run(() => api.post(`/bookings/${b.id}/cancellation/decision`, v), action.approve ? 'Booking cancelled.' : 'Cancellation rejected.')}
        />
      )}
      {action?.kind === 'confirm' && (
        <ConfirmDialog
          open
          title="Confirm booking?"
          message={`Requires the booking amount (${inr(b.bookingAmount)}) to be received and verified. The property becomes BOOKED and an allotment letter is issued.`}
          confirmLabel="Confirm booking"
          pending={m.isPending}
          onConfirm={() => run(() => api.post(`/bookings/${b.id}/confirm`, {}), 'Booking confirmed. Allotment issued.')}
          onClose={close}
        />
      )}
      {action?.kind === 'complete' && (
        <ConfirmDialog
          open
          title="Complete the sale?"
          message="Requires full payment with nothing awaiting verification. The property becomes SOLD and the customer is recorded as 100 % owner."
          confirmLabel="Complete sale"
          pending={m.isPending}
          onConfirm={() => run(() => api.post(`/bookings/${b.id}/complete`, {}), 'Sale completed. Ownership recorded.')}
          onClose={close}
        />
      )}
    </>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{title}</CardTitle>
        {action}
      </CardHeader>
      {children}
    </Card>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="px-5 py-6 text-sm text-muted-foreground">{text}</p>;
}

function KV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v || '—'}</span>
    </div>
  );
}
