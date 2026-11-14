import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { UserPlus } from 'lucide-react';
import { humanize, KYC_STATUSES } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi, useDebounced } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate, formatMobile } from '@/lib/format';
import { PageHeader, Toolbar } from '@/components/ui/Page';
import { Avatar, Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { CustomerFormModal } from '@/components/forms/CustomerFormModal';

export default function CustomersPage() {
  const { session, can } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const kyc = params.get('kyc') ?? '';
  const brokerId = params.get('broker') ?? '';
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const { data: brokers } = useApi(() => (isAdmin ? api.brokers.brokerOptions({ sponsorsOnly: true }) : Promise.resolve([])), [isAdmin]);
  const { data, error, loading, reload } = useApi(
    () => api.customers.listCustomers({ search: q || undefined, kycStatus: kyc || undefined, brokerId: brokerId || undefined, page, pageSize: 15 }),
    [q, kyc, brokerId, page],
  );
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
    setPage(1);
  };
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader
        title={isAdmin ? 'Customers' : 'My Customers'}
        subtitle={isAdmin ? 'Every registered buyer with KYC, plots and payment position.' : 'Customers you registered or that are assigned to you.'}
        crumbs={[{ label: 'People' }, { label: 'Customers' }]}
        actions={
          can('customers:write') && (
            <Button icon={<UserPlus className="size-4" />} onClick={() => setOpen(true)}>
              Register customer
            </Button>
          )
        }
      />
      <Card>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Name, ID, mobile or email" className="w-full sm:w-72" />
          <FilterSelect label="KYC status" value={kyc} onChange={(v) => setParam('kyc', v)} allLabel="All KYC" options={KYC_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
          {isAdmin && <FilterSelect label="Broker" value={brokerId} onChange={(v) => setParam('broker', v)} allLabel="All brokers" options={(brokers ?? []).map((b) => ({ value: b.id, label: b.label }))} />}
        </Toolbar>
        <DataTable
          rows={data?.items}
          loading={loading}
          rowKey={(r) => r.id}
          onRowClick={(r) => nav(`/customers/${r.id}`)}
          empty={<EmptyState title="No customers found" description="Register a customer to get started." />}
          columns={[
            {
              key: 'name',
              header: 'Customer',
              cell: (r) => (
                <span className="flex items-center gap-3">
                  <Avatar name={r.fullName} size="sm" />
                  <span>
                    <span className="block font-medium">{r.fullName}</span>
                    <span className="block text-xs text-ink-3">{r.code}</span>
                  </span>
                </span>
              ),
            },
            { key: 'mobile', header: 'Mobile', cell: (r) => formatMobile(r.mobile) },
            { key: 'email', header: 'Email', cell: (r) => r.email ?? '—' },
            { key: 'kyc', header: 'KYC', cell: (r) => <StatusBadge status={r.kycStatus} /> },
            { key: 'plots', header: 'Plots', align: 'right', cell: (r) => r.plotCount },
            ...(isAdmin ? [{ key: 'broker', header: 'Assigned broker', cell: (r: NonNullable<typeof data>['items'][number]) => r.brokerName ?? <span className="text-ink-3">Direct</span> }] : []),
            { key: 'paid', header: 'Total paid', align: 'right', cell: (r) => formatINR(r.totalPaid) },
            { key: 'out', header: 'Outstanding', align: 'right', cell: (r) => <span className={r.outstanding > 0 ? 'font-medium text-amber-700' : 'text-ink-3'}>{formatINR(r.outstanding)}</span> },
            { key: 'reg', header: 'Registered', cell: (r) => formatDate(r.registeredAt) },
          ]}
        />
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <CustomerFormModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
