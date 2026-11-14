import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { IndianRupee } from 'lucide-react';
import { humanize, TRANSACTION_TYPES, VERIFICATION_STATUSES } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi, useDebounced } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate } from '@/lib/format';
import { PageHeader, Tabs, Toolbar } from '@/components/ui/Page';
import { Card, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { TransactionFormModal } from '@/components/forms/TransactionFormModal';

export default function TransactionsPage() {
  const { session, can } = useAuth();
  const role = session?.user.role;
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [type, setType] = useState('');
  const [projectId, setProjectId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const { data: projects } = useApi(() => (role === 'CUSTOMER' ? Promise.resolve([]) : api.projects.listProjects()), [role]);
  const { data, error, loading, reload } = useApi(
    () => api.transactions.listTransactions({ status: status || undefined, type: type || undefined, projectId: projectId || undefined, from: from || undefined, to: to || undefined, search: q || undefined, page, pageSize: 15 }),
    [status, type, projectId, from, to, q, page],
  );
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const title = role === 'SUPER_ADMIN' ? 'Transactions' : role === 'CUSTOMER' ? 'Payments & Receipts' : 'Customer Payments';
  return (
    <>
      <PageHeader
        title={title}
        subtitle={role === 'SUPER_ADMIN' ? 'Record, verify and audit every rupee received or refunded.' : 'Payments recorded against your bookings. Receipts are issued after verification.'}
        crumbs={[{ label: 'Sales & Finance' }, { label: title }]}
        actions={
          can('transactions:write') && (
            <Button icon={<IndianRupee className="size-4" />} onClick={() => setOpen(true)}>
              Record payment
            </Button>
          )
        }
      />
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Verified (net)" value={formatINR(data.totals.verified)} tone="green" />
          <StatCard label="Awaiting verification" value={formatINR(data.totals.pending)} tone="orange" hint={`${data.totals.pendingCount} transaction(s)`} />
          <StatCard label="Refunds" value={formatINR(data.totals.refunds)} tone="red" />
          <StatCard label="Records" value={data.total} tone="slate" />
        </div>
      )}
      <Card>
        <div className="px-4 pt-2">
          <Tabs
            value={status as '' | (typeof VERIFICATION_STATUSES)[number]}
            onChange={(s) => {
              setParams(s ? { status: s } : {}, { replace: true });
              setPage(1);
            }}
            tabs={[{ id: '' as const, label: 'All' }, ...VERIFICATION_STATUSES.map((s) => ({ id: s, label: s === 'PENDING' ? 'Pending verification' : humanize(s) }))]}
          />
        </div>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Transaction, receipt, reference, customer" className="w-full sm:w-80" />
          <FilterSelect label="Type" value={type} onChange={(v) => { setType(v); setPage(1); }} allLabel="All types" options={TRANSACTION_TYPES.map((t) => ({ value: t, label: humanize(t) }))} />
          {role !== 'CUSTOMER' && <FilterSelect label="Project" value={projectId} onChange={(v) => { setProjectId(v); setPage(1); }} allLabel="All projects" options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} />}
          <input type="date" aria-label="From date" className="input h-10 w-auto" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          <input type="date" aria-label="To date" className="input h-10 w-auto" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
        </Toolbar>
        <DataTable
          rows={data?.items}
          loading={loading}
          rowKey={(r) => r.id}
          onRowClick={(r) => nav(`/transactions/${r.id}`)}
          empty={<EmptyState title="No transactions" description="Nothing matches the current filters." />}
          columns={[
            { key: 'code', header: 'Transaction ID', cell: (r) => <span className="font-medium">{r.code}</span> },
            ...(role !== 'CUSTOMER' ? [{ key: 'cust', header: 'Customer', cell: (r: NonNullable<typeof data>['items'][number]) => r.customerName }] : []),
            { key: 'plot', header: 'Plot', cell: (r) => r.plotNumber },
            { key: 'project', header: 'Project', cell: (r) => r.projectName },
            { key: 'type', header: 'Type', cell: (r) => humanize(r.type) },
            { key: 'amt', header: 'Amount', align: 'right', cell: (r) => <span className={r.type === 'REFUND' ? 'text-red-700' : 'font-medium'}>{r.type === 'REFUND' ? '−' : ''}{formatINR(r.amountPaise)}</span> },
            { key: 'method', header: 'Method', cell: (r) => humanize(r.paymentMethod) },
            { key: 'ref', header: 'Reference', cell: (r) => <span className="font-mono text-xs">{r.paymentReference}</span> },
            { key: 'date', header: 'Date', cell: (r) => formatDate(r.transactionDate) },
            { key: 'status', header: 'Verification', cell: (r) => <StatusBadge status={r.verificationStatus} /> },
          ]}
        />
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <TransactionFormModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
