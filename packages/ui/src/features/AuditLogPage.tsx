import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { humanize, type AuditLogItem, type Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination } from '@rems/ui/components/common';
import { Badge, Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { formatDateTime } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

const PAGE_SIZE = 25;

/** Same page for both workspaces: the API returns company or platform entries by host. */
export function AuditLogPage() {
  const { me } = useAuth();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['audit-logs', page],
    queryFn: () => api.get<Paginated<AuditLogItem>>(`/audit-logs${qs({ page, pageSize: PAGE_SIZE })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Audit log"
        description={
          me?.context === 'PLATFORM'
            ? 'All platform activity, including Super Admin access to company data.'
            : 'Changes in this company, including any access by platform administrators.'
        }
      />
      <Card>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.data!.data.length === 0 ? (
          <EmptyState title="No audit entries yet" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Action</Th>
                  <Th>Entity</Th>
                  <Th>By</Th>
                </tr>
              </thead>
              <tbody>
                {query.data!.data.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(e.createdAt)}</Td>
                    <Td>
                      <span className="font-medium">{humanize(e.action)}</span>
                      {e.isCrossTenant && (
                        <Badge tone="amber" className="ml-2">
                          Platform access
                        </Badge>
                      )}
                    </Td>
                    <Td className="text-muted-foreground">
                      {e.entityType}
                      {e.entityId ? ` · ${e.entityId.slice(0, 8)}` : ''}
                    </Td>
                    <Td>{e.actorEmail ?? 'System'}</Td>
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
