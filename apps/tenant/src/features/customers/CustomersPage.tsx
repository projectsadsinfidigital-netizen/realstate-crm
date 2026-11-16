import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileText, UserPlus } from 'lucide-react';
import { KYC_STATUSES, humanize, type CustomerDto, type Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';
import { CustomerFormDialog } from './CustomerForm';
import { PersonCell } from '@rems/ui/components/layout/BrandMark';

export function CustomersPage() {
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [kycStatus, setKyc] = useState('');
  const [creating, setCreating] = useState(false);
  const term = useDebounced(search);
  const canList = can('customers:read');
  const readOnly = me?.subscription?.access === 'READ_ONLY';

  const q = useQuery({
    queryKey: ['customers', page, term, kycStatus],
    queryFn: () => api.get<Paginated<CustomerDto>>(`/customers${qs({ page, pageSize: 25, search: term, kycStatus })}`),
    placeholderData: keepPreviousData,
    enabled: canList,
  });

  return (
    <>
      <PageHeader
        title="Customers"
        description="Property purchasers and registered prospective purchasers."
        actions={
          can('customers:create') && (
            <Button onClick={() => setCreating(true)} disabled={readOnly}>
              <UserPlus /> Register customer
            </Button>
          )
        }
      />
      {!canList ? (
        <Card>
          <EmptyState title="Register purchasers here" description="You can register purchaser details. Viewing the customer list needs additional permission." />
        </Card>
      ) : (
        <Card>
          <div className="flex flex-wrap gap-3 border-b border-border p-4">
            <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Name, code, mobile, email" />
            <Select className="w-44" value={kycStatus} onChange={(e) => (setKyc(e.target.value), setPage(1))}>
              <option value="">All KYC statuses</option>
              {KYC_STATUSES.map((s) => (
                <option key={s} value={s}>
                  KYC {humanize(s).toLowerCase()}
                </option>
              ))}
            </Select>
          </div>
          {q.isLoading ? (
            <LoadingSkeleton />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : q.data!.data.length === 0 ? (
            <EmptyState title="No customers found" />
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Customer</Th>
                    <Th>Mobile</Th>
                    <Th>Email</Th>
                    <Th>City</Th>
                    <Th>KYC</Th>
                    <Th>Registered</Th>
                    {can('transactions:read') && <Th />}
                  </tr>
                </thead>
                <tbody>
                  {q.data!.data.map((c) => (
                    <tr key={c.id} className="hover:bg-muted/40">
                      <Td>
                        <Link to={`/customers/${c.id}`} className="hover:[&_span]:text-primary">
                          <PersonCell name={c.fullName} sub={c.customerCode} />
                        </Link>
                      </Td>
                      <Td>{c.mobile}</Td>
                      <Td>{c.email ?? '—'}</Td>
                      <Td>{c.city ?? '—'}</Td>
                      <Td>
                        <StatusBadge status={c.kycStatus} />
                      </Td>
                      <Td>{formatDate(c.createdAt)}</Td>
                      {can('transactions:read') && (
                        <Td className="text-right">
                          <Link to={`/customers/${c.id}/statement`}>
                            <Button size="sm" variant="ghost">
                              <FileText /> Statement
                            </Button>
                          </Link>
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
            </>
          )}
        </Card>
      )}
      <CustomerFormDialog open={creating} onClose={() => setCreating(false)} onSaved={(c) => canList && navigate(`/customers/${c.id}`)} />
    </>
  );
}
