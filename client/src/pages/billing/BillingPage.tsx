import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, ExternalLink } from 'lucide-react';
import { GST_PCT, LIMIT_LABELS, LIMITS, planById, planPrice, PLANS, type BillingCycle, type Plan } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { applyPct, formatINR, toPctUnits } from '@/lib/money';
import { cn, formatDate } from '@/lib/format';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, ProgressBar } from '@/components/ui/Card';
import { Button, ButtonLink } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ErrorState, PageLoader } from '@/components/ui/States';
import { CoreFeatures, CycleToggle, PlanCards } from '@/components/PlanCards';

type Invoice = Awaited<ReturnType<typeof api.billing.listInvoices>>[number];

async function downloadInvoice(inv: Invoice, company: string) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const rs = (p: number) => `Rs. ${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  doc.setFont('helvetica', 'bold').setFontSize(20).text('EstatePro', 48, 64);
  doc.setFont('helvetica', 'normal').setFontSize(10).text('Real Estate CRM · Subscription invoice', 48, 80);
  doc.setFontSize(10).text([`Invoice: ${inv.number}`, `Date: ${formatDate(inv.issuedAt)}`, `Status: ${inv.status}`], 400, 64);
  doc.setFont('helvetica', 'bold').text('Billed to', 48, 130);
  doc.setFont('helvetica', 'normal').text(company, 48, 146);
  doc.setDrawColor(220).line(48, 176, 547, 176);
  doc.setFont('helvetica', 'bold').text('Description', 48, 196).text('Amount', 547, 196, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(doc.splitTextToSize(inv.description, 380), 48, 218);
  doc.text(`Period ${formatDate(inv.periodStart)} – ${formatDate(inv.periodEnd)}`, 48, 248);
  doc.text(rs(inv.amountPaise), 547, 218, { align: 'right' });
  doc.line(48, 270, 547, 270);
  doc.text(`GST @ ${GST_PCT}%`, 400, 290).text(rs(inv.gstPaise), 547, 290, { align: 'right' });
  doc.setFont('helvetica', 'bold').text('Total', 400, 312).text(rs(inv.totalPaise), 547, 312, { align: 'right' });
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(120);
  if (inv.paymentReference) doc.text(`Paid ${inv.paidAt ? formatDate(inv.paidAt) : ''} · Ref ${inv.paymentReference}`, 48, 360);
  doc.text('Prototype invoice – generated in the browser. Not a tax document.', 48, 790);
  doc.save(`${inv.number}.pdf`);
}

export default function BillingPage() {
  const [params] = useSearchParams();
  const { run } = useAction();
  const { data: info, error, reload } = useApi(() => api.billing.getSubscription(), []);
  const { data: invoices } = useApi(() => api.billing.listInvoices(), []);
  const { data: settings } = useApi(() => api.system.getSettings(), []);
  const { data: pending } = useApi(() => api.billing.pendingPlanRequest(), []);
  const [cycle, setCycle] = useState<BillingCycle | null>(null);
  const [choice, setChoice] = useState<Plan | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!info) return <PageLoader />;
  const sub = info.subscription;
  const c = cycle ?? sub.cycle;
  const focus = (params.get('upgrade') as Plan['id'] | null) ?? undefined;
  const rank = (id: Plan['id']) => PLANS.findIndex((p) => p.id === id);
  const price = choice ? planPrice(choice.id, c) : 0;
  const gst = applyPct(price, toPctUnits(String(GST_PCT)));
  const overLimit = choice ? LIMITS.filter((k) => choice.limits[k] !== null && info.usage[k] > choice.limits[k]!) : [];
  const cancelled = sub.status === 'CANCELLED';

  return (
    <>
      <PageHeader
        title="Billing & Plan"
        subtitle="Your EstatePro subscription, usage and invoices."
        crumbs={[{ label: 'Insights' }, { label: 'Billing & plan' }]}
        actions={
          <ButtonLink to="/" target="_blank" variant="secondary" icon={<ExternalLink className="size-4" />}>
            Public pricing page
          </ButtonLink>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Current plan" actions={<StatusBadge status={sub.cancelAtPeriodEnd && !cancelled ? 'ON_HOLD' : sub.status} label={sub.cancelAtPeriodEnd && !cancelled ? 'Ending' : undefined} />} />
          <CardBody className="space-y-4">
            <div>
              <p className="text-2xl font-bold tracking-tight text-ink">{info.plan.name}</p>
              <p className="text-sm text-ink-3">
                {formatINR(planPrice(sub.plan, sub.cycle))} / {sub.cycle === 'YEARLY' ? 'year' : 'month'} + GST
              </p>
            </div>
            <p className="text-sm text-ink-2">
              {cancelled ? (
                <>Ended on {formatDate(sub.currentPeriodEnd)}.</>
              ) : sub.cancelAtPeriodEnd ? (
                <>Access continues until <b>{formatDate(sub.currentPeriodEnd)}</b>, then the subscription ends.</>
              ) : (
                <>Renews automatically on <b>{formatDate(sub.currentPeriodEnd)}</b>.</>
              )}
            </p>
            <p className="text-xs text-ink-3">Customer since {formatDate(sub.startedAt)}</p>
            <div className="flex flex-wrap gap-2">
              {cancelled || sub.cancelAtPeriodEnd ? (
                <Button onClick={() => run(() => api.billing.resumeSubscription(), cancelled ? 'Subscription reactivated' : 'Auto-renewal turned back on')}>{cancelled ? 'Reactivate' : 'Keep my plan'}</Button>
              ) : (
                <Button variant="secondary" onClick={() => setConfirmCancel(true)}>
                  Cancel subscription
                </Button>
              )}
            </div>
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Usage" subtitle="Existing data is never deleted. Above a limit, new items can’t be added until you upgrade." />
          <CardBody className="grid gap-5 sm:grid-cols-3">
            {LIMITS.map((k) => {
              const limit = info.plan.limits[k];
              const used = info.usage[k];
              const pct = limit ? Math.round((used / limit) * 100) : 0;
              return (
                <div key={k}>
                  <p className="text-xs text-ink-3">{LIMIT_LABELS[k]}</p>
                  <p className={cn('mt-1 text-xl font-semibold tabular-nums', limit !== null && used > limit ? 'text-red-700' : 'text-ink')}>
                    {used.toLocaleString('en-IN')} <span className="text-sm font-normal text-ink-3">/ {limit === null ? 'Unlimited' : limit.toLocaleString('en-IN')}</span>
                  </p>
                  {limit !== null && <ProgressBar value={pct} size="sm" tone={pct >= 100 ? 'orange' : pct >= 80 ? 'orange' : 'navy'} label={`${LIMIT_LABELS[k]} usage`} />}
                </div>
              );
            })}
          </CardBody>
        </Card>
      </div>

      {pending && (
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          You requested the <b>{planById(pending.plan).name}</b> plan ({pending.cycle.toLowerCase()}) on {formatDate(pending.createdAt)}. Our team will contact you to confirm payment and activate it.
        </div>
      )}
      <div className="mt-8 mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">Plans</h2>
          <p className="text-sm text-ink-3">Pick a plan and send a request – our team confirms payment and activates it for you.</p>
        </div>
        <CycleToggle value={c} onChange={setCycle} />
      </div>
      <PlanCards
        cycle={c}
        current={sub.plan}
        focus={focus}
        cta={(p) => {
          const same = p.id === sub.plan && c === sub.cycle && !cancelled;
          return (
            <Button className="w-full" variant={same ? 'secondary' : rank(p.id) > rank(sub.plan) ? 'primary' : 'secondary'} disabled={same || !!pending} onClick={() => setChoice(p)}>
              {same ? 'Your current plan' : p.id === sub.plan ? `Request ${c.toLowerCase()} billing` : rank(p.id) > rank(sub.plan) ? `Request ${p.name}` : `Request switch to ${p.name}`}
            </Button>
          );
        }}
      />
      <Card className="mt-4">
        <CardBody>
          <p className="mb-3 text-sm font-semibold text-ink">Included in every plan</p>
          <CoreFeatures />
        </CardBody>
      </Card>

      <Card className="mt-8">
        <CardHeader title="Invoices" subtitle="Payments are simulated in this prototype." />
        <DataTable
          rows={invoices}
          rowKey={(r) => r.id}
          columns={[
            { key: 'no', header: 'Invoice', cell: (r) => <span className="font-medium">{r.number}</span> },
            { key: 'date', header: 'Date', cell: (r) => formatDate(r.issuedAt) },
            { key: 'desc', header: 'Description', cell: (r) => r.description },
            { key: 'period', header: 'Period', cell: (r) => `${formatDate(r.periodStart)} – ${formatDate(r.periodEnd)}` },
            { key: 'total', header: 'Total (incl. GST)', align: 'right', cell: (r) => formatINR(r.totalPaise) },
            { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
            {
              key: 'dl',
              header: '',
              align: 'right',
              cell: (r) =>
                r.status === 'DUE' ? (
                  <Button size="sm" onClick={() => run(() => api.billing.payInvoice(r.id), 'Invoice paid')}>
                    Pay now
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} onClick={() => downloadInvoice(r, settings?.companyName ?? 'Customer')}>
                    PDF
                  </Button>
                ),
            },
          ]}
        />
      </Card>

      <ConfirmDialog
        open={!!choice}
        onClose={() => setChoice(null)}
        title={choice ? `Request the ${choice.name} plan?` : ''}
        tone={choice && overLimit.length ? 'danger' : 'primary'}
        confirmLabel="Send request"
        message={
          choice && (
            <>
              <p>
                {planById(choice.id).name} · {c === 'YEARLY' ? 'yearly' : 'monthly'} billing. Our team will call you to confirm payment; the plan is activated once payment is received.
              </p>
              {overLimit.length > 0 && (
                <p className="mt-3 rounded-lg bg-red-50 p-3 text-red-800">
                  You are above this plan’s limits for {overLimit.map((k) => `${LIMIT_LABELS[k].toLowerCase()} (${info.usage[k]} of ${choice.limits[k]})`).join(', ')}. Nothing is deleted, but you won’t be able to add more.
                </p>
              )}
              {choice.features.length < info.plan.features.length && <p className="mt-3 text-ink-3">Features not in {choice.name} will be locked for your team.</p>}
            </>
          )
        }
        summary={
          choice && (
            <dl className="grid grid-cols-2 gap-y-1 text-sm">
              <dt>Plan price</dt>
              <dd className="text-right">{formatINR(price)}</dd>
              <dt>GST {GST_PCT}%</dt>
              <dd className="text-right">{formatINR(gst)}</dd>
              <dt className="font-semibold">Total</dt>
              <dd className="text-right font-semibold">{formatINR(price + gst)}</dd>
            </dl>
          )
        }
        onConfirm={() => run(() => api.billing.requestPlanChange({ plan: choice!.id, cycle: c }), 'Request sent', 'Our team will contact you shortly.')}
      />
      <ConfirmDialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel subscription?"
        tone="danger"
        confirmLabel="Cancel at period end"
        message={`Your team keeps full access until ${formatDate(sub.currentPeriodEnd)}. You can change your mind any time before then.`}
        onConfirm={() => run(() => api.billing.cancelSubscription(), 'Subscription will end at period end')}
      />
    </>
  );
}
