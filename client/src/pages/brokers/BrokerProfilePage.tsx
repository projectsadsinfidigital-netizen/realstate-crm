import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Copy, GitBranch, Pencil, Power } from 'lucide-react';
import { humanize, LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, formatINRCompact, pctUnitsToString } from '@/lib/money';
import { formatDate, formatDateTime, formatMobile } from '@/lib/format';
import { downloadCommissionStatement } from '@/lib/pdf';
import { PageHeader, Tabs } from '@/components/ui/Page';
import { Avatar, Card, KeyValue, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge, LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BrokerFormModal, SponsorModal } from '@/components/forms/BrokerForms';
import { PromotionProgressCard } from '@/components/PromotionProgressCard';

type Tab = 'overview' | 'sales' | 'commission' | 'promotion' | 'hierarchy';

export default function BrokerProfilePage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'overview';
  const nav = useNavigate();
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const toast = useToast();
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.brokers.getBroker(id), [id]);
  const { data: overview } = useApi(() => api.promotions.promotionOverview(), [id]);
  const [edit, setEdit] = useState(false);
  const [sponsor, setSponsor] = useState(false);
  const [toggle, setToggle] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { broker: b, stats: s } = data;
  const progress = overview?.rows.find((r) => r.brokerId === b.id);

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <Avatar name={b.fullName} /> {b.fullName}
            {b.role === 'ASSISTANT' ? <Badge dot={false}>Assistant</Badge> : <LevelBadge level={b.level} />}
            <Badge tone={b.isActive ? 'green' : 'slate'}>{b.isActive ? 'Active' : 'Inactive'}</Badge>
          </span>
        }
        subtitle={`${b.code} · ${b.role === 'BROKER' ? LEVEL_LABELS[b.level] : 'Assistant'} · joined ${formatDate(b.joiningDate)}`}
        crumbs={isAdmin ? [{ label: 'Brokers & Assistants', to: '/brokers' }, { label: b.fullName }] : [{ label: 'My profile' }]}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() =>
                api.commissions.commissionStatement(b.id).then((st) => {
                  downloadCommissionStatement(st, 'All time');
                  toast.success('Statement downloaded');
                })
              }
            >
              Commission statement
            </Button>
            {isAdmin && (
              <>
                <Button variant="secondary" icon={<GitBranch className="size-4" />} onClick={() => setSponsor(true)}>
                  Assign sponsor
                </Button>
                <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>
                  Edit
                </Button>
                <Button variant={b.isActive ? 'danger' : 'success'} icon={<Power className="size-4" />} onClick={() => setToggle(true)}>
                  {b.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Personal sales" value={formatINRCompact(s.personalSalesPaise)} hint={`${s.plotsSold} plots · ${s.customers} customers`} />
        <StatCard label="Team sales" value={formatINRCompact(s.teamSalesPaise)} hint={`${s.teamSize} in downline`} tone="blue" />
        <StatCard label="Commission earned" value={formatINRCompact(s.commissionEarnedPaise)} tone="navy" />
        <StatCard label="Commission paid" value={formatINRCompact(s.commissionPaidPaise)} tone="green" />
        <StatCard label="Pending approval" value={formatINRCompact(s.commissionPendingPaise)} tone="orange" hint={`${formatINRCompact(s.commissionPayablePaise)} approved, unpaid`} />
      </div>

      <Card className="mt-4">
        <div className="px-4 pt-2">
          <Tabs
            value={tab}
            onChange={(t) => setParams(t === 'overview' ? {} : { tab: t }, { replace: true })}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'sales', label: 'Sales history', count: data.sales.length },
              { id: 'commission', label: 'Commission history', count: data.commissions.length },
              { id: 'promotion', label: 'Promotion history', count: data.promotionHistory.length },
              ...(isAdmin ? [{ id: 'hierarchy' as Tab, label: 'Hierarchy changes', count: data.sponsorChanges.length }] : []),
            ]}
          />
        </div>
        {tab === 'overview' && (
          <div className="grid gap-6 p-5 lg:grid-cols-3">
            <div>
              <h3 className="mb-3 text-sm font-semibold">Profile</h3>
              <KeyValue
                cols={1}
                items={[
                  { label: 'Mobile', value: formatMobile(b.mobile) },
                  { label: 'Email', value: b.email },
                  { label: 'Address', value: b.address },
                  {
                    label: 'Referral code',
                    value: (
                      <span className="inline-flex items-center gap-2 rounded-md bg-navy-50 px-2 py-1 font-mono text-navy-800">
                        {b.referralCode}
                        <button type="button" aria-label="Copy referral code" onClick={() => navigator.clipboard?.writeText(b.referralCode).then(() => toast.success('Referral code copied'))}>
                          <Copy className="size-3.5" />
                        </button>
                      </span>
                    ),
                  },
                  {
                    label: 'Sponsor',
                    value: data.sponsor ? (
                      <span className="flex items-center gap-2">
                        {isAdmin ? <Link to={`/brokers/${data.sponsor.id}`} className="text-navy-700 hover:underline">{data.sponsor.fullName}</Link> : data.sponsor.fullName}
                        <LevelBadge level={data.sponsor.level} />
                      </span>
                    ) : (
                      'Reports to admin'
                    ),
                  },
                  { label: 'Portal login', value: data.hasLogin ? 'Enabled' : 'None' },
                ]}
              />
            </div>
            <div>
              <h3 className="mb-3 text-sm font-semibold">Direct team ({data.directTeam.length})</h3>
              {data.directTeam.length === 0 ? (
                <p className="text-sm text-ink-3">No direct downline members.</p>
              ) : (
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {data.directTeam.map((m) => (
                    <li key={m.id}>
                      <button type="button" disabled={!isAdmin} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm enabled:hover:bg-slate-50" onClick={() => nav(`/brokers/${m.id}`)}>
                        <span>
                          {m.fullName} <span className="text-xs text-ink-3">{m.code}</span>
                        </span>
                        {m.role === 'ASSISTANT' ? <Badge dot={false}>Assistant</Badge> : <LevelBadge level={m.level} />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>{progress ? <PromotionProgressCard progress={progress} compact /> : <p className="text-sm text-ink-3">Promotion tracking applies to brokers.</p>}</div>
          </div>
        )}
        {tab === 'sales' && (
          <DataTable
            rows={data.sales}
            rowKey={(r) => r.id}
            onRowClick={(r) => nav(`/bookings/${r.id}`)}
            empty={<EmptyState title="No sales yet" />}
            columns={[
              { key: 'code', header: 'Booking', cell: (r) => <span className="font-medium">{r.code}</span> },
              { key: 'date', header: 'Date', cell: (r) => formatDate(r.bookingDate) },
              { key: 'customer', header: 'Customer', cell: (r) => r.customerName },
              { key: 'plot', header: 'Plot', cell: (r) => `${r.plotNumber} · ${r.projectName}` },
              { key: 'price', header: 'Plot price', align: 'right', cell: (r) => formatINR(r.plotPricePaise) },
              { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        )}
        {tab === 'commission' && (
          <DataTable
            rows={data.commissions}
            rowKey={(r) => r.id}
            onRowClick={() => nav(isAdmin ? `/commissions/ledger?broker=${b.id}` : '/commissions/ledger')}
            empty={<EmptyState title="No commission yet" />}
            columns={[
              { key: 'code', header: 'Commission', cell: (r) => <span className="font-medium">{r.code}</span> },
              { key: 'date', header: 'Date', cell: (r) => formatDate(r.createdAt) },
              { key: 'tx', header: 'Transaction', cell: (r) => r.txCode },
              { key: 'plot', header: 'Plot', cell: (r) => r.plotNumber },
              { key: 'cat', header: 'Type', cell: (r) => <StatusBadge status={r.category} /> },
              { key: 'rate', header: 'Rate', align: 'right', cell: (r) => `${pctUnitsToString(r.pctUnits)}%` },
              { key: 'amt', header: 'Amount', align: 'right', cell: (r) => <span className={r.amountPaise < 0 ? 'text-red-700' : 'font-medium'}>{formatINR(r.amountPaise, { exact: true })}</span> },
              { key: 'appr', header: 'Approval', cell: (r) => <StatusBadge status={r.approvalStatus} /> },
              { key: 'pay', header: 'Payment', cell: (r) => <StatusBadge status={r.paymentStatus} /> },
            ]}
          />
        )}
        {tab === 'promotion' && (
          <DataTable
            rows={data.promotionHistory}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No promotions yet" description={`${b.fullName} has been ${b.level} since joining.`} />}
            columns={[
              { key: 'date', header: 'Date', cell: (r) => formatDateTime(r.at) },
              { key: 'change', header: 'Change', cell: (r) => <span className="flex items-center gap-2"><LevelBadge level={r.fromLevel} /> → <LevelBadge level={r.toLevel} /></span> },
              { key: 'mode', header: 'Mode', cell: (r) => humanize(r.mode) },
              { key: 'by', header: 'By', cell: (r) => r.by },
            ]}
          />
        )}
        {tab === 'hierarchy' && (
          <DataTable
            rows={data.sponsorChanges}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No sponsor changes" />}
            columns={[
              { key: 'date', header: 'Date', cell: (r) => formatDateTime(r.changedAt) },
              { key: 'from', header: 'From', cell: (r) => r.fromName },
              { key: 'to', header: 'To', cell: (r) => r.toName },
              { key: 'by', header: 'By', cell: (r) => r.changedBy },
              { key: 'reason', header: 'Reason', cell: (r) => r.reason ?? '—' },
            ]}
          />
        )}
      </Card>

      {isAdmin && (
        <>
          <BrokerFormModal open={edit} onClose={() => setEdit(false)} broker={b} />
          <SponsorModal open={sponsor} onClose={() => setSponsor(false)} broker={b} />
          <ConfirmDialog
            open={toggle}
            onClose={() => setToggle(false)}
            title={b.isActive ? `Deactivate ${b.fullName}?` : `Activate ${b.fullName}?`}
            tone={b.isActive ? 'danger' : 'success'}
            confirmLabel={b.isActive ? 'Deactivate' : 'Activate'}
            requireReason={b.isActive}
            reasonLabel="Reason"
            message={b.isActive ? 'The broker loses access immediately. Existing commission records are kept.' : 'The broker regains access immediately.'}
            onConfirm={(reason) => run(() => api.brokers.setBrokerStatus(b.id, { isActive: !b.isActive, reason }), b.isActive ? 'Broker deactivated' : 'Broker activated')}
          />
        </>
      )}
    </>
  );
}
