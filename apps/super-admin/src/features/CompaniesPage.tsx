import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Building2, DoorClosed, Plus, Trash2 } from 'lucide-react';
import { humanize, type ClosureRequestDto, type CompanyListItem, type Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Button } from '@rems/ui/components/ui/button';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { TabBar, TabPanel, type TabItem } from '@rems/ui/components/common/Tabs';
import { RegisterCompanyDialog } from './CompanyAdminPages';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

const PAGE_SIZE = 20;
type View = 'active' | 'closure' | 'deleted';

export function CompaniesPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = (['closure', 'deleted'].includes(params.get('view') ?? '') ? params.get('view') : 'active') as View;
  const [registering, setRegistering] = useState(false);
  const pending = useQuery({
    queryKey: ['closure-requests', 'PENDING'],
    queryFn: () => api.get<{ data: ClosureRequestDto[] }>('/companies/closure-requests?status=PENDING'),
  });
  const pendingCount = pending.data?.data.length ?? 0;

  const tabs: TabItem<View>[] = [
    { key: 'active', label: 'Companies', icon: Building2 },
    { key: 'closure', label: 'Closure requests', icon: DoorClosed, badge: pendingCount, badgeTone: 'amber' },
    { key: 'deleted', label: 'Deleted', icon: Trash2 },
  ];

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
      <TabBar tabs={tabs} value={view} onChange={(k) => setParams(k === 'active' ? {} : { view: k })} variant="pill" ariaLabel="Company lists" className="mb-4" />
      <TabPanel tabKey={view} order={tabs.map((t) => t.key)}>
        {view === 'closure' ? <ClosureRequests /> : <CompanyList key={view} archived={view === 'deleted'} />}
      </TabPanel>
    </>
  );
}

function CompanyList({ archived }: { archived: boolean }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const term = useDebounced(search);
  const query = useQuery({
    queryKey: ['companies', archived, page, term],
    queryFn: () => api.get<Paginated<CompanyListItem>>(`/companies${qs({ page, pageSize: PAGE_SIZE, search: term, archived: archived ? 'true' : undefined })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <SearchBar
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search name or subdomain"
        />
        {archived && <p className="text-sm text-slate-600">Deleted companies keep all their data. Open one to restore it.</p>}
      </div>
      {query.isLoading ? (
        <LoadingSkeleton />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data!.data.length === 0 ? (
        <EmptyState title={archived ? 'No deleted companies' : 'No companies found'} icon={archived ? Trash2 : Building2} />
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
  );
}

function ClosureRequests() {
  const [status, setStatus] = useState<'PENDING' | ''>('PENDING');
  const q = useQuery({
    queryKey: ['closure-requests', status || 'ALL'],
    queryFn: () => api.get<{ data: ClosureRequestDto[] }>(`/companies/closure-requests${qs({ status: status || undefined })}`),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <p className="text-sm text-slate-600">Owners who asked to close their company. Open the company to approve or reject.</p>
        <div className="flex gap-1 text-sm">
          {(['PENDING', ''] as const).map((s) => (
            <Button key={s || 'all'} size="sm" variant={status === s ? 'default' : 'outline'} onClick={() => setStatus(s)}>
              {s ? 'Waiting' : 'All'}
            </Button>
          ))}
        </div>
      </div>
      {q.isLoading ? (
        <LoadingSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data!.data.length === 0 ? (
        <EmptyState icon={DoorClosed} title={status ? 'No requests waiting' : 'No closure requests yet'} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Company</Th>
              <Th>Requested by</Th>
              <Th>Reason</Th>
              <Th>Status</Th>
              <Th>Requested</Th>
            </tr>
          </thead>
          <tbody>
            {q.data!.data.map((r) => (
              <tr key={r.id} className="hover:bg-muted/40">
                <Td>
                  <Link to={`/companies/${r.companyId}`} className="font-medium text-primary hover:underline">
                    {r.companyName}
                  </Link>
                  <div className="font-mono text-xs text-slate-500">{r.companySlug}</div>
                </Td>
                <Td>
                  {r.requestedBy.fullName}
                  <div className="text-xs text-slate-600">{r.requestedBy.email}</div>
                </Td>
                <Td className="max-w-sm">
                  <p className="line-clamp-2">{r.reason}</p>
                  {r.decisionNote && <p className="mt-0.5 text-xs text-slate-600">Note: {r.decisionNote}</p>}
                </Td>
                <Td>
                  <StatusBadge status={r.status} />
                </Td>
                <Td className="whitespace-nowrap">{formatDate(r.createdAt)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
