import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Gift, MapPin, Phone } from 'lucide-react';
import { usePlan } from '@/auth/PlanContext';
import { ReferralFormModal } from '@/components/forms/ReferralFormModal';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useApi } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate, formatMobile } from '@/lib/format';
import { downloadReceipt } from '@/lib/pdf';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, KeyValue, ProgressBar, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';

/** Customers refer friends straight from their portal (Commercial plan and above). */
function ReferAndEarn() {
  const { has } = usePlan();
  const [open, setOpen] = useState(false);
  const { data } = useApi(() => (has('referrals') ? api.referrals.listReferrals({ pageSize: 10 }) : Promise.resolve(undefined)), [has('referrals')]);
  if (!data || !data.settings.enabled) return null;
  const earned = data.items.reduce((t, r) => t + (r.status === 'PAID' || r.status === 'APPROVED' || r.status === 'CONVERTED' ? (r.rewardPaise ?? 0) : 0), 0);
  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-navy-900 to-navy-700 p-5 text-white">
        <div className="flex items-center gap-4">
          <span className="flex size-11 items-center justify-center rounded-xl bg-white/10">
            <Gift className="size-5 text-emerald-300" aria-hidden />
          </span>
          <div>
            <p className="font-semibold">Refer a friend, earn {data.settings.ruleText.toLowerCase()}</p>
            <p className="text-sm text-navy-200">Paid once your friend’s booking is approved.{earned > 0 ? ` You have earned ${formatINR(earned)} so far.` : ''}</p>
          </div>
        </div>
        <Button variant="success" onClick={() => setOpen(true)}>
          Refer a friend
        </Button>
      </div>
      {data.items.length > 0 && (
        <ul className="divide-y divide-line">
          {data.items.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
              <span>
                <span className="font-medium">{r.leadName}</span> <span className="text-xs text-ink-3">· referred {formatDate(r.createdAt)}</span>
              </span>
              <span className="flex items-center gap-2">
                {r.rewardPaise !== undefined && r.status !== 'LOST' && <span className="font-semibold text-emerald-700">{formatINR(r.rewardPaise)}</span>}
                <StatusBadge status={r.status} label={r.status === 'PENDING' ? 'In progress' : r.status === 'CONVERTED' || r.status === 'APPROVED' ? 'Reward confirmed' : r.status === 'LOST' ? 'Not converted' : undefined} />
              </span>
            </li>
          ))}
        </ul>
      )}
      <ReferralFormModal open={open} onClose={() => setOpen(false)} asCustomer rewardText={data.settings.ruleText} />
    </Card>
  );
}

export default function CustomerPortalPage() {
  const { data, error, reload } = useApi(() => api.dashboard.customerDashboard(), []);
  const nav = useNavigate();
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { customer: c, financials: f } = data;
  return (
    <>
      <PageHeader title={`Welcome, ${c.fullName.split(' ')[0]}`} subtitle={`Customer ID ${c.code} · KYC ${humanize(c.kycStatus).toLowerCase()}`} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="My plots" value={f.plotCount} hint={`${f.bookingCount} booking(s)`} />
        <StatCard label="Total paid (verified)" value={formatINR(f.totalPaid)} tone="green" />
        <StatCard label="Outstanding balance" value={formatINR(f.outstanding)} tone={f.outstanding > 0 ? 'orange' : 'slate'} />
      </div>

      <ReferAndEarn />

      <h2 className="mt-8 mb-3 text-base font-semibold">My bookings</h2>
      {data.bookings.length === 0 ? (
        <div className="card">
          <EmptyState title="No bookings yet" description="Your broker will create a booking once you select a plot." />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.bookings.map((b) => {
            const pct = (b.receipts.net / b.plotPricePaise) * 100;
            return (
              <Card key={b.id}>
                <CardHeader
                  title={`Plot ${b.plot.plotNumber} · ${b.projectName}`}
                  subtitle={
                    <span className="flex items-center gap-1">
                      <MapPin className="size-3.5" aria-hidden /> {b.projectLocation}
                    </span>
                  }
                  actions={<StatusBadge status={b.status} />}
                />
                <CardBody className="space-y-4">
                  <KeyValue
                    cols={3}
                    items={[
                      { label: 'Booking ID', value: <Link to={`/bookings/${b.id}`} className="text-navy-700 hover:underline">{b.code}</Link> },
                      { label: 'Booked on', value: formatDate(b.bookingDate) },
                      { label: 'Area', value: `${b.plot.areaSqFt.toLocaleString('en-IN')} sq ft` },
                      { label: 'Plot price', value: formatINR(b.plotPricePaise) },
                      { label: 'Paid', value: formatINR(b.receipts.net) },
                      { label: 'Outstanding', value: formatINR(b.receipts.outstanding) },
                    ]}
                  />
                  <div>
                    <ProgressBar value={pct} tone={pct >= 100 ? 'green' : 'navy'} label="Payment progress" />
                    <p className="mt-1 text-xs text-ink-3">
                      {Math.round(pct)}% paid{b.receipts.pendingVerification > 0 ? ` · ${formatINR(b.receipts.pendingVerification)} awaiting verification` : ''}
                    </p>
                  </div>
                  <p className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-ink-2">
                    <Phone className="size-4 text-ink-3" aria-hidden /> Your broker: <b>{b.brokerName}</b> {b.brokerMobile && formatMobile(b.brokerMobile)}
                  </p>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      <Card className="mt-6">
        <CardHeader title="Payment history" subtitle="Receipts are available once a payment is verified by our accounts team." />
        <DataTable
          rows={data.transactions}
          rowKey={(t) => t.id}
          onRowClick={(t) => nav(`/transactions/${t.id}`)}
          empty={<EmptyState title="No payments yet" />}
          columns={[
            { key: 'date', header: 'Date', cell: (t) => formatDate(t.transactionDate) },
            { key: 'code', header: 'Transaction', cell: (t) => t.code },
            { key: 'plot', header: 'Plot', cell: (t) => `${t.plotNumber} · ${t.projectName}` },
            { key: 'type', header: 'Type', cell: (t) => humanize(t.type) },
            { key: 'amt', header: 'Amount', align: 'right', cell: (t) => <span className={t.type === 'REFUND' ? 'text-red-700' : 'font-medium'}>{t.type === 'REFUND' ? '−' : ''}{formatINR(t.amountPaise)}</span> },
            { key: 'st', header: 'Status', cell: (t) => <StatusBadge status={t.verificationStatus} /> },
            {
              key: 'rcpt',
              header: 'Receipt',
              cell: (t) =>
                t.receiptNo ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Download className="size-3.5" />}
                    onClick={(e) => {
                      e.stopPropagation();
                      api.transactions.getTransaction(t.id).then(downloadReceipt);
                    }}
                  >
                    {t.receiptNo}
                  </Button>
                ) : (
                  <span className="text-xs text-ink-3">Pending</span>
                ),
            },
          ]}
        />
      </Card>
    </>
  );
}
