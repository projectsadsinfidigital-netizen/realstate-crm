import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Paginated, UserListItem } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Badge, Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Button } from '@rems/ui/components/ui/button';
import { Crown, Pencil, UserPlus } from 'lucide-react';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { AddUserDialog, EditUserDialog } from './UserDialogs';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

const PAGE_SIZE = 20;

export function UsersPage() {
  const { can, me } = useAuth();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<UserListItem | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const term = useDebounced(search);

  const query = useQuery({
    queryKey: ['users', page, term],
    queryFn: () => api.get<Paginated<UserListItem>>(`/users${qs({ page, pageSize: PAGE_SIZE, search: term })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Team & users"
        description="People who can sign in to this company workspace."
        actions={
          can('users:manage') && (
            <Button onClick={() => setAdding(true)} disabled={me?.subscription?.access === 'READ_ONLY'}>
              <UserPlus /> Add user
            </Button>
          )
        }
      />
      <AddUserDialog open={adding} onClose={() => setAdding(false)} />
      {editing && <EditUserDialog user={editing} onClose={() => setEditing(null)} />}
      <Card>
        <div className="border-b border-border p-4">
          <SearchBar
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search name or email"
          />
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.data!.data.length === 0 ? (
          <EmptyState title="No users found" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Email</Th>
                  <Th>Roles</Th>
                  <Th>Status</Th>
                  <Th>Added</Th>
                  {can('users:manage') && <Th />}
                </tr>
              </thead>
              <tbody>
                {query.data!.data.map((u) => (
                  <tr key={u.id} className="hover:bg-muted/40">
                    <Td className="font-medium">{u.fullName}</Td>
                    <Td>{u.email}</Td>
                    <Td>
                      {u.isOwner ? (
                        <Badge tone="amber">
                          <Crown className="mr-1 inline size-3" /> Owner
                        </Badge>
                      ) : (
                        u.roles.map((r) => r.name).join(', ')
                      )}
                    </Td>
                    <Td>
                      <StatusBadge status={u.status} />
                    </Td>
                    <Td>{formatDate(u.createdAt)}</Td>
                    {can('users:manage') && (
                      <Td className="text-right">
                        {/* Only the owner may edit the owner account. */}
                        {(!u.isOwner || me?.isOwner) && (
                          <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>
                            <Pencil /> Edit
                          </Button>
                        )}
                      </Td>
                    )}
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
