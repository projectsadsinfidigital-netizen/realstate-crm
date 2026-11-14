import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, Download, IndianRupee, X } from 'lucide-react';
import { COMMISSION_BASE_LABELS, humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi, useDebounced } from '@/hooks/useApi';
import { formatINR, pctUnitsToString } from '@/lib/money';
import { formatDate, formatDateTime, toDateInput } from '@/lib/format';
import { downloadCommissionStatement } from '@/lib/pdf';
import type { CommissionRow } from '@/mock/services/commissions';
import { PageHeader, Toolbar } from '@/components/ui/Page';
import { Card, KeyValue, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput, TextField } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';

function Breakdown({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useApi(() => api.commissions.getCommission(id), [id]);
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  return (
    <Modal open onClose={onClose} size="lg" title={data ? `Commission ${data.record.code}` : 'Commission'} description={data ? `${humanize(data.record.category)} commission · configuration v${data.record.configVersion}` : undefined}>
      {!data ? (
        <PageLoader />
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl bg-navy-50 p-4">
            <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Calculation</p>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-medium tabular-nums">
              <span className="text-lg">{formatINR(Math.abs(data.record.eligibleAmountPaise), { exact: true })}</span>
              <span className="text-ink-3">×</span>
              <span className="text-lg">{pctUnitsToString(data.record.pctUnits)}%</span>
              <span className="text-ink-3">=</span>
              <span className={`text-2xl font-semibold ${data.record.amountPaise < 0 ? 'text-red-700' : 'text-navy-800'}`}>{formatINR(data.record.amountPaise, { exact: true })}</span>
            </div>
            <ul className="mt-3 space-y-1 text-xs text-ink-2">
              <li>Eligible amount: {data.record.category === 'REVERSAL' ? 'refunded / clawed-back amount' : COMMISSION_BASE_LABELS[data.config.base]}.</li>
              <li>
                Rate: {data.record.category === 'DIRECT' ? 'direct' : data.record.category === 'UPLINE' ? `upline (generation ${data.record.uplineGeneration})` : 'original'} rate for level {data.record.beneficiaryLevel} in configuration v{data.config.version} “{data.config.name}”.
              </li>
              <li>Rounded half-up to the nearest paisa.</li>
            </ul>
            {data.record.remarks && <p className="mt-2 text-xs text-ink-2">{data.record.remarks}</p>}
          </div>
          <KeyValue
            cols={3}
            items={[
              { label: 'Transaction', value: <Link to={`/transactions/${data.transaction.id}`} className="text-navy-700 hover:underline">{data.transaction.code}</Link> },
              { label: 'Payment', value: `${humanize(data.transaction.type)} ${formatINR(data.transaction.amountPaise)}` },
              { label: 'Verified', value: formatDateTime(data.transaction.verifiedAt) },
              { label: 'Plot', value: `${data.plot.plotNumber}` },
              { label: 'Customer', value: data.customer.fullName },
              { label: 'Booking', value: <Link to={`/bookings/${data.booking.id}`} className="text-navy-700 hover:underline">{data.booking.code}</Link> },
              { label: 'Selling broker', value: data.sellingBroker.fullName },
              { label: 'Beneficiary', value: <span className="flex items-center gap-2">{data.beneficiary.fullName} <LevelBadge level={data.record.beneficiaryLevel} /></span> },
              { label: 'Level at calculation', value: data.record.beneficiaryLevel },
              { label: 'Approval', value: <StatusBadge status={data.record.approvalStatus} /> },
              { label: 'Approved', value: data.record.approvedBy ? `${data.record.approvedBy}, ${formatDate(data.record.approvedAt)}` : '—' },
              { label: 'Payment', value: data.record.paymentStatus === 'PAID' ? `Paid ${formatDate(data.record.paidAt)} · ${data.record.payoutReference}` : 'Unpaid' },
            ]}
          />
          {isAdmin && data.siblings.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold">Other commission from the same transaction</p>
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {data.siblings.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="flex items-center gap-2">
                      <StatusBadge status={s.category} /> {s.beneficiaryName} <LevelBadge level={s.beneficiaryLevel} />
                    </span>
                    <span className="tabular-nums">
                      {pctUnitsToString(s.pctUnits)}% · <b>{formatINR(s.amountPaise, { exact: true })}</b>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {data.audit.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold">Audit</p>
              <ul className="space-y-1.5 text-xs text-ink-2">
                {data.audit.map((a) => (
                  <li key={a.id}>
                    {formatDateTime(a.at)} · {a.actorName}: {a.summary}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function CommissionLedgerPage() {
  const { session, can } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const approval = params.get('approval') ?? '';
  const payment = params.get('payment') ?? '';
  const brokerId = params.get('broker') ?? '';
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useDebounced(search);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<string | null>(null);
  const [action, setAction] = useState<'APPROVED' | 'REJECTED' | 'PAY' | null>(null);
  const [payoutRef, setPayoutRef] = useState('');
  const [payDate, setPayDate] = useState(toDateInput(new Date().toISOString()));
  const { run } = useAction();
  const { data: brokers } = useApi(() => (isAdmin ? api.brokers.brokerOptions() : Promise.resolve([])), [isAdmin]);
  const { data, error, loading, reload } = useApi(
    () =>
      api.commissions.listCommissions({
        approvalStatus: approval || undefined,
        paymentStatus: payment || undefined,
        brokerId: brokerId || undefined,
        category: category || undefined,
        search: q || undefined,
        from: from || undefined,
        to: to || undefined,
        page,
        pageSize: 20,
      }),
    [approval, payment, brokerId, category, q, from, to, page],
  );
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
    setPage(1);
    setSelected(new Set());
  };
  const rows = data?.items;
  const picked = useMemo(() => (rows ?? []).filter((r) => selected.has(r.id)), [rows, selected]);
  const pickedPending = picked.filter((r) => r.approvalStatus === 'PENDING');
  const pickedPayable = picked.filter((r) => r.approvalStatus === 'APPROVED' && r.paymentStatus === 'UNPAID');
  const sum = (xs: CommissionRow[]) => xs.reduce((s, r) => s + r.amountPaise, 0);
  const actionable = (r: CommissionRow) => isAdmin && (r.approvalStatus === 'PENDING' || (r.approvalStatus === 'APPROVED' && r.paymentStatus === 'UNPAID'));

  const statementBroker = isAdmin ? brokerId : session?.broker?.id;
  const downloadStatement = async () => {
    if (!statementBroker) return toast.info('Select a broker', 'Filter the ledger by broker to download their statement.');
    const st = await api.commissions.commissionStatement(statementBroker, from || undefined, to || undefined);
    downloadCommissionStatement(st, from || to ? `${from ? formatDate(from) : 'Start'} – ${to ? formatDate(to) : 'Today'}` : 'All time');
    toast.success('Statement downloaded');
  };

  if (error) return <ErrorState error={error} onRetry={reload} />;
  const s = data?.summary;
  return (
    <>
      <PageHeader
        title={isAdmin ? 'Commission Ledger' : 'My Commission'}
        subtitle={isAdmin ? 'Every commission, upline and reversal entry. Approve, reject and record payouts.' : 'Your commission entries, approval and payout status.'}
        crumbs={isAdmin ? [{ label: 'Commission', to: '/commissions' }, { label: 'Ledger' }] : [{ label: 'Earnings' }, { label: 'My Commission' }]}
        actions={
          <Button variant="secondary" icon={<Download className="size-4" />} onClick={downloadStatement}>
            Download statement
          </Button>
        }
      />
      {s && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Generated" value={formatINR(s.generated)} hint={`${formatINR(s.reversals)} reversals`} />
          <StatCard label="Pending approval" value={formatINR(s.pending)} tone="orange" hint={`${s.pendingCount} entries`} />
          <StatCard label="Approved, unpaid" value={formatINR(s.approvedUnpaid)} tone="blue" />
          <StatCard label="Paid" value={formatINR(s.paid)} tone="green" />
        </div>
      )}
      <Card>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Commission, transaction, plot, customer" className="w-full sm:w-72" />
          <FilterSelect label="Approval" value={approval} onChange={(v) => setParam('approval', v)} allLabel="Any approval" options={['PENDING', 'APPROVED', 'REJECTED'].map((x) => ({ value: x, label: humanize(x) }))} />
          <FilterSelect label="Payment" value={payment} onChange={(v) => setParam('payment', v)} allLabel="Any payment" options={['UNPAID', 'PAID'].map((x) => ({ value: x, label: humanize(x) }))} />
          <FilterSelect label="Type" value={category} onChange={(v) => { setCategory(v); setPage(1); }} allLabel="All types" options={['DIRECT', 'UPLINE', 'REVERSAL'].map((x) => ({ value: x, label: humanize(x) }))} />
          {isAdmin && <FilterSelect label="Beneficiary" value={brokerId} onChange={(v) => setParam('broker', v)} allLabel="All brokers" options={(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))} />}
          <input type="date" aria-label="From date" className="input h-10 w-auto" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          <input type="date" aria-label="To date" className="input h-10 w-auto" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
        </Toolbar>
        {isAdmin && selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-navy-50 px-4 py-2.5 text-sm">
            <span className="font-medium">
              {selected.size} selected · {formatINR(sum(picked), { exact: true })}
            </span>
            <span className="flex-1" />
            {can('commissions:approve') && pickedPending.length > 0 && (
              <>
                <Button size="sm" variant="success" icon={<Check className="size-3.5" />} onClick={() => setAction('APPROVED')}>
                  Approve {pickedPending.length}
                </Button>
                <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} onClick={() => setAction('REJECTED')}>
                  Reject {pickedPending.length}
                </Button>
              </>
            )}
            {can('commissions:pay') && pickedPayable.length > 0 && (
              <Button size="sm" icon={<IndianRupee className="size-3.5" />} onClick={() => { setPayoutRef(''); setAction('PAY'); }}>
                Mark {pickedPayable.length} as paid
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )}
        <DataTable
          rows={rows}
          loading={loading}
          rowKey={(r) => r.id}
          onRowClick={(r) => setDetail(r.id)}
          selectable={isAdmin}
          selected={selected}
          isSelectable={actionable}
          onToggle={(id) => setSelected((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
          onToggleAll={(ids, on) => setSelected((x) => { const n = new Set(x); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; })}
          empty={<EmptyState title="No commission entries" description="Commission appears here once payments are verified." />}
          columns={[
            { key: 'code', header: 'Commission', cell: (r) => <span className="font-medium">{r.code}</span> },
            { key: 'tx', header: 'Transaction ID', cell: (r) => r.txCode },
            { key: 'plot', header: 'Plot', cell: (r) => r.plotNumber },
            { key: 'cust', header: 'Customer', cell: (r) => r.customerName },
            ...(isAdmin ? [{ key: 'ben', header: 'Beneficiary', cell: (r: CommissionRow) => r.beneficiaryName }] : []),
            { key: 'seller', header: 'Selling broker', cell: (r) => r.sellingBrokerName },
            { key: 'lvl', header: 'Level', cell: (r) => <LevelBadge level={r.beneficiaryLevel} /> },
            { key: 'cat', header: 'Type', cell: (r) => <StatusBadge status={r.category} /> },
            { key: 'pct', header: 'Rate', align: 'right', cell: (r) => `${pctUnitsToString(r.pctUnits)}%` },
            { key: 'amt', header: 'Amount', align: 'right', cell: (r) => <span className={r.amountPaise < 0 ? 'text-red-700' : 'font-semibold'}>{formatINR(r.amountPaise, { exact: true })}</span> },
            { key: 'appr', header: 'Approval', cell: (r) => <StatusBadge status={r.approvalStatus} /> },
            { key: 'pay', header: 'Payment', cell: (r) => <StatusBadge status={r.paymentStatus} /> },
            { key: 'date', header: 'Created', cell: (r) => formatDate(r.createdAt) },
          ]}
        />
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => { setPage(p); setSelected(new Set()); }} />}
      </Card>

      {detail && <Breakdown id={detail} onClose={() => setDetail(null)} />}

      <ConfirmDialog
        open={action === 'APPROVED' || action === 'REJECTED'}
        onClose={() => setAction(null)}
        title={action === 'APPROVED' ? `Approve ${pickedPending.length} commission entr${pickedPending.length === 1 ? 'y' : 'ies'}?` : `Reject ${pickedPending.length} commission entr${pickedPending.length === 1 ? 'y' : 'ies'}?`}
        tone={action === 'APPROVED' ? 'success' : 'danger'}
        confirmLabel={action === 'APPROVED' ? 'Approve' : 'Reject'}
        requireReason={action === 'REJECTED'}
        reasonLabel="Remarks"
        summary={<p className="text-sm">Total: <b className="tabular-nums">{formatINR(sum(pickedPending), { exact: true })}</b></p>}
        message={action === 'APPROVED' ? 'Approved commission becomes payable to the beneficiaries.' : 'Rejected entries are kept in the ledger with your remarks and will not be paid.'}
        onConfirm={(remarks) =>
          run(() => api.commissions.decideCommissions({ ids: pickedPending.map((r) => r.id), decision: action as 'APPROVED' | 'REJECTED', remarks }), (r) => `${r.count} entr${r.count === 1 ? 'y' : 'ies'} ${action === 'APPROVED' ? 'approved' : 'rejected'}`).then(() => setSelected(new Set()))
        }
      />
      <Modal
        open={action === 'PAY'}
        onClose={() => setAction(null)}
        size="sm"
        title={`Mark ${pickedPayable.length} as paid`}
        description="Record the payout once the bank transfer has been made."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAction(null)}>
              Cancel
            </Button>
            <Button
              disabled={payoutRef.trim().length < 3}
              onClick={() =>
                run(() => api.commissions.payCommissions({ ids: pickedPayable.map((r) => r.id), payoutReference: payoutRef, paidDate: payDate }), (r) => `${r.count} payout(s) recorded`, formatINR(sum(pickedPayable), { exact: true })).then(() => {
                  setSelected(new Set());
                  setAction(null);
                })
              }
            >
              Confirm payout
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            Net payout <b className="tabular-nums">{formatINR(sum(pickedPayable), { exact: true })}</b> to {new Set(pickedPayable.map((r) => r.beneficiaryBrokerId)).size} broker(s). Reversal entries are netted.
          </div>
          <TextField label="Payout reference" required placeholder="NEFT / UTR number" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} />
          <TextField label="Paid on" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
        </div>
      </Modal>
    </>
  );
}
