import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { OwnershipDto, Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

export function OwnershipPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [activeOnly, setActiveOnly] = useState(true);
  const term = useDebounced(search);
  const q = useQuery({
    queryKey: ['ownership', 'list', page, term, activeOnly],
    queryFn: () => api.get<Paginated<OwnershipDto>>(`/ownership${qs({ page, pageSize: 25, search: term, activeOnly: String(activeOnly) })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title="Ownership"
        description="Who owns which property. Register owners and record transfers from the property page."
      />
      <Card>
        <div className="flex flex-wrap items-center gap-4 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Owner name or property code" />
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={!activeOnly} onChange={(e) => (setActiveOnly(!e.target.checked), setPage(1))} /> Include past owners
          </label>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No ownership records" description="Open a property and use “Register owner”." />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Property</Th>
                  <Th>Owner</Th>
                  <Th className="text-right">Share</Th>
                  <Th>From</Th>
                  <Th>Until</Th>
                  <Th>Verification</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((r) => (
                  <tr key={r.id} className={r.endDate ? 'text-muted-foreground' : ''}>
                    <Td>
                      <Link to={`/inventory/${r.propertyId}`} className="font-medium text-primary hover:underline">
                        {r.propertyCode}
                      </Link>
                      <p className="text-xs text-muted-foreground">{r.projectName}</p>
                    </Td>
                    <Td>
                      <Link to={`/customers/${r.customerId}`} className="hover:underline">
                        {r.customerName}
                      </Link>
                    </Td>
                    <Td className="text-right">{r.percentage}%</Td>
                    <Td>{formatDate(r.startDate)}</Td>
                    <Td>{r.endDate ? formatDate(r.endDate) : 'Current'}</Td>
                    <Td>
                      <StatusBadge status={r.verificationStatus} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
