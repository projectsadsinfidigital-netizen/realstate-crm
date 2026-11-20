import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Loader2, Printer } from 'lucide-react';
import {
  humanize,
  type BillingCycle,
  type BillingOverview,
  type CheckoutResponse,
  type InvoiceDto,
  type PlanDto,
  type PublicPricing,
  type SubscriptionPaymentDto,
} from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog } from '@rems/ui/components/ui/form';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatINR } from '@rems/utils/format';
import { formatDate, formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { CycleToggle, PlanCards } from '@rems/ui/features/PlanCards';
import { UsageBars } from '@rems/ui/features/UsageBars';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { Handshake, Mail, MessageCircle, Phone } from 'lucide-react';
import type { ManagedByReseller } from '@rems/shared-types';

/** A company provided by a partner is billed by that partner – no platform checkout here. */
function ProvidedByPartner({ partner }: { partner: ManagedByReseller }) {
  const usage = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingOverview>('/subscriptions') });
  return (
    <>
      <PageHeader title="Subscription & billing" />
      <Card>
        <CardContent className="flex flex-col gap-5 p-6 sm:flex-row sm:items-start">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Handshake className="size-6" />
          </div>
          <div className="flex-1">
            <p className="text-lg font-semibold">Provided by {partner.resellerName}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Your plan and invoices are handled by {partner.resellerName}. For billing questions, plan changes or more users, contact them directly.
            </p>
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {partner.supportEmail && (
                <a href={`mailto:${partner.supportEmail}`} className="flex items-center gap-1.5 text-primary hover:underline">
                  <Mail className="size-4" /> {partner.supportEmail}
                </a>
              )}
              {partner.supportPhone && (
                <a href={`tel:${partner.supportPhone.replace(/\s/g, '')}`} className="flex items-center gap-1.5 text-primary hover:underline">
                  <Phone className="size-4" /> {partner.supportPhone}
                </a>
              )}
              {partner.supportWhatsapp && (
                <a href={`https://wa.me/${partner.supportWhatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-primary hover:underline">
                  <MessageCircle className="size-4" /> WhatsApp
                </a>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
      {usage.data?.usage && (
        <Card className="mt-5">
          <CardHeader>
            <CardTitle>Usage</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageBars usage={usage.data.usage} />
          </CardContent>
        </Card>
      )}
    </>
  );
}

export function BillingPage() {
  const { me } = useAuth();
  const managedBy = me?.subscription?.managedBy;
  return managedBy ? <ProvidedByPartner partner={managedBy} /> : <PlatformBillingPage />;
}

function PlatformBillingPage() {
  const qc = useQueryClient();
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [order, setOrder] = useState<SubscriptionPaymentDto | null>(null);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const overview = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingOverview>('/subscriptions') });
  const pricing = useQuery({ queryKey: ['pricing'], queryFn: () => api.get<PublicPricing>('/plans') });

  const checkout = useCrudMutation((p: PlanDto) => api.post<CheckoutResponse>('/subscriptions/checkout', { planCode: p.code, billingCycle: cycle }), {
    onSuccess: (r) => setOrder(r.payment),
  });
  const cancel = useCrudMutation(() => api.post(`/subscriptions/${overview.data!.current!.id}/cancel`, {}), {
    success: 'Subscription cancelled. Access continues until the end of the paid period.',
    invalidate: [['billing'], ['me']],
    onSuccess: () => setCancelling(false),
  });

  if (overview.isLoading || pricing.isLoading) return <LoadingSkeleton rows={6} />;
  if (overview.isError) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />;
  const o = overview.data!;
  const cur = o.current;

  const label = (p: PlanDto) => {
    if (!cur || !['ACTIVE', 'PAST_DUE'].includes(cur.status)) return `Choose ${p.name}`;
    if (cur.plan.code === p.code && cur.billingCycle === cycle) return 'Renew';
    return `Switch to ${p.name}`;
  };

  return (
    <>
      <PageHeader
        title="Subscription & billing"
        actions={
          cur && ['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(cur.status) && (
            <Button variant="outline" onClick={() => setCancelling(true)}>
              Cancel subscription
            </Button>
          )
        }
      />
      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>{cur ? `${cur.plan.name} plan` : 'No active plan'}</CardTitle>
            <div className="flex gap-2">
              {cur && <StatusBadge status={cur.status} />}
              <StatusBadge status={o.access} />
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {cur ? (
              <>
                <Row k="Billing" v={humanize(cur.billingCycle)} />
                <Row k="Price" v={`${formatINR(cur.priceSnapshot)} + GST`} />
                <Row k={cur.status === 'TRIAL' ? 'Trial ends' : 'Current period ends'} v={formatDate(cur.trialEndsAt ?? cur.currentPeriodEnd)} />
                {cur.graceEndsAt && <Row k="Grace period until" v={formatDate(cur.graceEndsAt)} />}
                {cur.cancelledAt && <Row k="Cancelled on" v={formatDate(cur.cancelledAt)} />}
              </>
            ) : (
              <p className="text-muted-foreground">Choose a plan below to activate your account.</p>
            )}
            {o.access === 'READ_ONLY' && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">Your data is safe but read-only until you pay for a plan.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Plan usage</CardTitle>
            <CardDescription>What your plan includes and how much you use. Need more? Pick a bigger plan below.</CardDescription>
          </CardHeader>
          <CardContent>
            <UsageBars usage={o.usage} />
          </CardContent>
        </Card>
      </div>

      {pricing.data && (
        <>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Plans</h2>
            <CycleToggle value={cycle} onChange={setCycle} />
          </div>
          <PlanCards pricing={pricing.data} cycle={cycle} currentPlanCode={cur?.plan.code} actionLabel={label} onChoose={(p) => checkout.mutate(p)} disabled={checkout.isPending} />
        </>
      )}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Payment history</CardTitle>
        </CardHeader>
        {o.payments.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Plan</Th>
                <Th>Type</Th>
                <Th className="text-right">Total</Th>
                <Th>Status</Th>
                <Th>Invoice</Th>
              </tr>
            </thead>
            <tbody>
              {o.payments.map((p) => (
                <tr key={p.id}>
                  <Td>{formatDateTime(p.createdAt)}</Td>
                  <Td>
                    {p.planName} · {humanize(p.billingCycle)}
                  </Td>
                  <Td>{humanize(p.purpose)}</Td>
                  <Td className="text-right">{formatINR(p.totalAmount)}</Td>
                  <Td>
                    <StatusBadge status={p.status} />
                  </Td>
                  <Td>
                    {p.invoiceNumber ? (
                      <Button size="sm" variant="ghost" onClick={() => setInvoiceId(p.id)}>
                        <FileText /> {p.invoiceNumber}
                      </Button>
                    ) : p.status === 'CREATED' ? (
                      <Button size="sm" variant="ghost" onClick={() => setOrder(p)}>
                        Pay
                      </Button>
                    ) : (
                      '—'
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {order && (
        <PayDialog
          order={order}
          onClose={() => {
            setOrder(null);
            void qc.invalidateQueries({ queryKey: ['billing'] });
            void qc.invalidateQueries({ queryKey: ['me'] });
          }}
        />
      )}
      {invoiceId && <InvoiceDialog id={invoiceId} onClose={() => setInvoiceId(null)} />}
      <ConfirmDialog
        open={cancelling}
        title="Cancel subscription?"
        message="You keep full access until the end of the current paid period. Your data is never deleted; you can subscribe again at any time."
        confirmLabel="Cancel subscription"
        destructive
        pending={cancel.isPending}
        onConfirm={() => cancel.mutate(undefined)}
        onClose={() => setCancelling(false)}
      />
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{k}</span>
      <span>{v}</span>
    </div>
  );
}


/** Test-mode payment: simulates the provider's callback. Real Razorpay checkout arrives in Phase 7. */
function PayDialog({ order, onClose }: { order: SubscriptionPaymentDto; onClose: () => void }) {
  const pay = useCrudMutation(
    (outcome: 'SUCCESS' | 'FAILED') => api.post<{ payment: SubscriptionPaymentDto }>(`/payments/mock/${order.id}/complete`, { outcome }),
    { invalidate: [['billing'], ['me']], onSuccess: () => onClose() },
  );
  return (
    <Dialog open onClose={onClose} title="Confirm payment" description={`${order.planName} · ${humanize(order.billingCycle)} · ${humanize(order.purpose)}`} size="sm">
      <div className="space-y-2 text-sm">
        <Row k="Plan price" v={formatINR(order.amount)} />
        <Row k={`GST ${Number(order.gstRate)}%${order.gstInclusive ? ' (included)' : ''}`} v={formatINR(order.taxAmount)} />
        <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
          <span>Total payable</span>
          <span>{formatINR(order.totalAmount)}</span>
        </div>
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Test mode – no money is charged. Online payment (Razorpay) is connected in Phase 7.
        </p>
        <div className="flex gap-2 pt-2">
          <Button className="flex-1" onClick={() => pay.mutate('SUCCESS')} disabled={pay.isPending}>
            {pay.isPending && <Loader2 className="animate-spin" />} Pay {formatINR(order.totalAmount)} (test)
          </Button>
          <Button variant="outline" onClick={() => pay.mutate('FAILED')} disabled={pay.isPending}>
            Simulate failure
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function InvoiceDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDto>(`/subscriptions/invoices/${id}`) });
  const inv = q.data;
  return (
    <Dialog
      open
      onClose={onClose}
      title={inv ? `Invoice ${inv.invoiceNumber}` : 'Invoice'}
      size="lg"
      footer={
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Print / save as PDF
        </Button>
      }
    >
      {q.isLoading ? (
        <LoadingSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : inv ? (
        <div id="invoice" className="space-y-5 text-sm">
          <div className="flex justify-between">
            <div>
              <p className="font-semibold">{inv.seller.name || 'Seller details not configured'}</p>
              {inv.seller.gstin && <p>GSTIN: {inv.seller.gstin}</p>}
              <p className="whitespace-pre-line text-muted-foreground">{inv.seller.address}</p>
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold">Tax invoice</p>
              <p>{inv.invoiceNumber}</p>
              <p className="text-muted-foreground">{formatDate(inv.issuedAt)}</p>
            </div>
          </div>
          <div>
            <p className="text-xs uppercase text-muted-foreground">Billed to</p>
            <p className="font-medium">{inv.buyer.legalName ?? inv.buyer.name}</p>
            {inv.buyer.gstin && <p>GSTIN: {inv.buyer.gstin}</p>}
            {inv.buyer.address && <p className="text-muted-foreground">{inv.buyer.address}</p>}
          </div>
          <Table>
            <thead>
              <tr>
                <Th>Description</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <Td>
                  {inv.line.description}
                  {inv.line.periodStart && (
                    <p className="text-xs text-muted-foreground">
                      Service period {formatDate(inv.line.periodStart)} – {inv.line.periodEnd && formatDate(inv.line.periodEnd)}
                    </p>
                  )}
                </Td>
                <Td className="text-right">{formatINR(inv.amount)}</Td>
              </tr>
              <tr>
                <Td>GST @ {Number(inv.gstRate)}%</Td>
                <Td className="text-right">{formatINR(inv.taxAmount)}</Td>
              </tr>
              <tr>
                <Td className="font-semibold">Total</Td>
                <Td className="text-right font-semibold">{formatINR(inv.totalAmount)}</Td>
              </tr>
            </tbody>
          </Table>
          <p className="text-xs text-muted-foreground">
            GST split (CGST/SGST or IGST) depends on the seller's and buyer's states and is shown once the seller GSTIN is configured.
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
