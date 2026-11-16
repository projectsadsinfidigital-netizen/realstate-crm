import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { humanize, type CompanyListItem, type Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Button } from '@rems/ui/components/ui/button';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { RegisterCompanyDialog } from './CompanyAdminPages';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

const PAGE_SIZE = 20;

export function CompaniesPage() {
  const { can } = useAuth();
  const [registering, setRegistering] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const term = useDebounced(search);

  const query = useQuery({
    queryKey: ['companies', page, term],
    queryFn: () => api.get<Paginated<CompanyListItem>>(`/companies${qs({ page, pageSize: PAGE_SIZE, search: term })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Companies"
        description="Registered real estate companies. Viewing company data is recorded in the audit log."
        actions={
          can('platform:companies:manage') && (
            <Button onClick={() => setRegistering(true)}>
              <Plus /> Register company
            </Button>
          )
        }
      />
      <RegisterCompanyDialog open={registering} onClose={() => setRegistering(false)} />
      <Card>
        <div className="border-b border-border p-4">
          <SearchBar
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search name or subdomain"
          />
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.data!.data.length === 0 ? (
          <EmptyState title="No companies found" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Company</Th>
                  <Th>Subdomain</Th>
                  <Th>Status</Th>
                  <Th>Subscription</Th>
                  <Th>Users</Th>
                  <Th>Registered</Th>
                </tr>
              </thead>
              <tbody>
                {query.data!.data.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/40">
                    <Td>
                      <Link to={`/companies/${c.id}`} className="font-medium text-primary hover:underline">
                        {c.name}
                      </Link>
                    </Td>
                    <Td className="font-mono text-xs">{c.slug}</Td>
                    <Td>
                      <StatusBadge status={c.status} />
                    </Td>
                    <Td>
                      {c.subscription ? (
                        <div className="flex items-center gap-2">
                          <StatusBadge status={c.subscription.status} />
                          <span className="text-xs text-muted-foreground">
                            {c.subscription.planCode} · {humanize(c.subscription.billingCycle)}
                          </span>
                        </div>
                      ) : (
                        '—'
                      )}
                    </Td>
                    <Td>{c.userCount}</Td>
                    <Td>{formatDate(c.createdAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={query.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
