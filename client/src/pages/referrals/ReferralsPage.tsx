import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { BadgeCheck, Banknote, Gift, Percent, Plus, Settings2, Trophy, XCircle } from 'lucide-react';
import { humanize, REFERRAL_STATUSES, referralSettingsSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi, useDebounced } from '@/hooks/useApi';
import { formatINR, paiseToInput, pctUnitsToString } from '@/lib/money';
import { formatDate, formatMobile } from '@/lib/format';
import { PageHeader, Toolbar } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput, SelectField, TextField, Toggle } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { ReferralFormModal } from '@/components/forms/ReferralFormModal';

type SettingsIn = z.input<typeof referralSettingsSchema>;
type Settings = Awaited<ReturnType<typeof api.referrals.listReferrals>>['settings'];

function RuleModal({ open, onClose, settings }: { open: boolean; onClose: () => void; settings: Settings }) {
  const { run, busy, fieldErrors } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<SettingsIn, unknown, z.output<typeof referralSettingsSchema>>({ resolver: zodResolver(referralSettingsSchema) });
  useEffect(() => {
    if (open)
      reset({
        enabled: settings.enabled,
        mode: settings.mode,
        percent: pctUnitsToString(settings.pctUnits),
        fixedAmount: settings.fixedPaise ? paiseToInput(settings.fixedPaise) : '',
        requiresApproval: settings.requiresApproval,
      });
  }, [open, settings, reset]);
  const mode = watch('mode');
  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    await run(() => api.referrals.updateReferralSettings(v), 'Referral rule saved', 'Applies to referrals that convert from now on.');
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Referral reward rule"
      description="Rewards are calculated when the referred customer’s booking is approved. Changing the rule never alters rewards already earned."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Save rule
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Toggle className="sm:col-span-2" label="Referral program active" description="When off, new referrals cannot be added and no new rewards are earned." {...register('enabled')} />
        <SelectField
          label="Reward type"
          options={[
            { value: 'PERCENT', label: 'Percentage of plot price' },
            { value: 'FIXED', label: 'Fixed amount per booking' },
          ]}
          error={err('mode')}
          {...register('mode')}
        />
        {mode === 'PERCENT' ? (
          <TextField label="Reward %" required suffix="% of price" inputMode="decimal" error={err('percent')} {...register('percent')} />
        ) : (
          <TextField label="Reward amount" required prefix="₹" inputMode="decimal" error={err('fixedAmount')} {...register('fixedAmount')} />
        )}
        <Toggle className="sm:col-span-2" label="Require admin approval" description="Rewards wait in “Converted” until an admin approves them for payout." {...register('requiresApproval')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function ReferralsPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const { run } = useAction();
  const approver = can('referrals:approve');
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<'add' | 'rule' | 'pay' | 'reject' | null>(null);
  const { data, error, loading, reload } = useApi(() => api.referrals.listReferrals({ status: status || undefined, search: q || undefined, page, pageSize: 15 }), [status, q, page]);
  const { data: top } = useApi(() => api.referrals.topReferrers(), []);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const s = data?.summary;
  const rows = data?.items ?? [];
  const sel = rows.filter((r) => selected.has(r.id));
  const toApprove = sel.filter((r) => r.status === 'CONVERTED');
  const toPay = sel.filter((r) => r.status === 'APPROVED');
  const clear = () => setSelected(new Set());

  return (
    <>
      <PageHeader
        title="Referrals"
        subtitle="Turn happy customers and partners into your best lead source."
        crumbs={[{ label: 'CRM' }, { label: 'Referrals' }]}
        actions={
          <>
            {approver && data && (
              <Button variant="secondary" icon={<Settings2 className="size-4" />} onClick={() => setModal('rule')}>
                Reward rule
              </Button>
            )}
            {can('referrals:write') && (
              <Button icon={<Plus className="size-4" />} onClick={() => setModal('add')}>
                Add referral
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Referrals" value={s?.total ?? '–'} icon={<Gift className="size-5" />} hint={s ? `${s.pending} still in pipeline` : undefined} />
        <StatCard label="Conversion" value={s ? `${s.conversionPct}%` : '–'} icon={<Percent className="size-5" />} tone="green" hint={s ? `${s.converted} booked` : undefined} />
        <StatCard label="Awaiting approval" value={s ? formatINR(s.awaitingApprovalPaise) : '–'} icon={<BadgeCheck className="size-5" />} tone="orange" hint={s ? `Payable: ${formatINR(s.payablePaise)}` : undefined} />
        <StatCard label="Rewards paid" value={s ? formatINR(s.paidPaise) : '–'} icon={<Banknote className="size-5" />} tone="blue" />
      </div>

      <div className="grid gap-4 xl:grid-cols-4">
        <Card className="xl:col-span-3">
          <Toolbar>
            <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Referrer, referred person, ID" className="w-full sm:w-72" />
            <FilterSelect label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); clear(); }} allLabel="All statuses" options={REFERRAL_STATUSES.map((x) => ({ value: x, label: humanize(x) }))} />
          </Toolbar>
          {approver && sel.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-navy-50/60 px-4 py-2.5 text-sm">
              <b>{sel.length}</b> selected
              {toApprove.length > 0 && (
                <>
                  <Button size="sm" variant="success" icon={<BadgeCheck className="size-3.5" />} onClick={() => run(() => api.referrals.decideReferrals({ ids: toApprove.map((r) => r.id), decision: 'APPROVED' }), (r) => `${r.updated} reward(s) approved`).then(clear)}>
                    Approve {toApprove.length}
                  </Button>
                  <Button size="sm" variant="secondary" icon={<XCircle className="size-3.5" />} onClick={() => setModal('reject')}>
                    Reject
                  </Button>
                </>
              )}
              {toPay.length > 0 && (
                <Button size="sm" icon={<Banknote className="size-3.5" />} onClick={() => setModal('pay')}>
                  Pay {toPay.length} · {formatINR(toPay.reduce((t, r) => t + (r.rewardPaise ?? 0), 0))}
                </Button>
              )}
            </div>
          )}
          <DataTable
            rows={data?.items}
            loading={loading}
            rowKey={(r) => r.id}
            onRowClick={(r) => nav(`/leads/${r.leadId}`)}
            selectable={approver}
            selected={selected}
            isSelectable={(r) => r.status === 'CONVERTED' || r.status === 'APPROVED'}
            onToggle={(id) => setSelected((x) => (x.has(id) ? (x.delete(id), new Set(x)) : new Set(x.add(id))))}
            onToggleAll={(ids, on) => setSelected(on ? new Set(ids) : new Set())}
            empty={<EmptyState title="No referrals yet" description="Ask your happy customers to refer friends – every referral becomes a lead." />}
            columns={[
              {
                key: 'ref',
                header: 'Referred by',
                cell: (r) => (
                  <span>
                    <span className="block font-medium">{r.referrerName}</span>
                    <span className="block text-xs text-ink-3">
                      {r.code} · {r.referrerType === 'CUSTOMER' ? 'Customer' : 'External'} · {formatMobile(r.referrerMobile)}
                    </span>
                  </span>
                ),
              },
              {
                key: 'lead',
                header: 'Referred',
                cell: (r) => (
                  <span>
                    <Link to={`/leads/${r.leadId}`} onClick={(e) => e.stopPropagation()} className="block font-medium text-navy-700 hover:underline">
                      {r.leadName}
                    </Link>
                    <span className="block text-xs text-ink-3">{r.leadStage ? `Lead ${humanize(r.leadStage).toLowerCase()}` : ''}</span>
                  </span>
                ),
              },
              { key: 'booking', header: 'Booking', cell: (r) => (r.bookingCode ? `${r.bookingCode} · ${r.plotNumber} · ${r.projectName}` : <span className="text-ink-3">{r.projectName ?? '—'}</span>) },
              { key: 'reward', header: 'Reward', align: 'right', cell: (r) => (r.rewardPaise !== undefined ? <span title={r.rewardRule}>{formatINR(r.rewardPaise)}</span> : '—') },
              { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} label={r.status === 'CONVERTED' ? 'Awaiting approval' : undefined} /> },
              { key: 'date', header: 'Referred on', cell: (r) => formatDate(r.createdAt) },
            ]}
          />
          {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </Card>

        <div className="space-y-4">
          {data && (
            <Card>
              <CardHeader title="Reward rule" actions={<Badge tone={data.settings.enabled ? 'green' : 'slate'}>{data.settings.enabled ? 'Active' : 'Off'}</Badge>} />
              <CardBody className="space-y-2 text-sm">
                <p className="text-lg font-semibold text-ink">{data.settings.ruleText}</p>
                <p className="text-ink-3">Earned when the referred customer’s booking is approved{data.settings.requiresApproval ? ', then approved by an admin before payout' : ' – approved automatically'}.</p>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Top referrers" actions={<Trophy className="size-4 text-amber-500" aria-hidden />} />
            {top?.length ? (
              <ol className="divide-y divide-line">
                {top.map((t, i) => (
                  <li key={t.mobile} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="w-4 text-xs font-bold text-ink-3">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{t.name}</span>
                      <span className="block text-xs text-ink-3">
                        {t.referrals} referred · {t.converted} booked
                      </span>
                    </span>
                    <span className="text-xs font-semibold text-emerald-700">{t.earnedPaise ? formatINR(t.earnedPaise) : ''}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-4 py-6 text-center text-sm text-ink-3">No referrers yet.</p>
            )}
          </Card>
        </div>
      </div>

      <ReferralFormModal open={modal === 'add'} onClose={() => setModal(null)} rewardText={data?.settings.ruleText} />
      {data && <RuleModal open={modal === 'rule'} onClose={() => setModal(null)} settings={data.settings} />}
      <ConfirmDialog
        open={modal === 'pay'}
        onClose={() => setModal(null)}
        title="Record referral payout"
        tone="success"
        confirmLabel="Mark paid"
        requireReason
        reasonLabel="Payout reference (UTR / cheque no.)"
        message={`Pay ${toPay.length} reward(s) totalling ${formatINR(toPay.reduce((t, r) => t + (r.rewardPaise ?? 0), 0))}.`}
        onConfirm={(ref) => run(() => api.referrals.payReferrals({ ids: toPay.map((r) => r.id), payoutReference: ref }), (r) => `${r.paid} reward(s) paid`).then(clear)}
      />
      <ConfirmDialog
        open={modal === 'reject'}
        onClose={() => setModal(null)}
        title="Reject referral rewards?"
        tone="danger"
        confirmLabel="Reject"
        requireReason
        message={`${toApprove.length} reward(s) will be rejected and won’t be paid.`}
        onConfirm={(remarks) => run(() => api.referrals.decideReferrals({ ids: toApprove.map((r) => r.id), decision: 'REJECTED', remarks }), (r) => `${r.updated} reward(s) rejected`).then(clear)}
      />
    </>
  );
}
