import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Network, UserPlus } from 'lucide-react';
import { BROKER_STATUSES, createBrokerSchema, humanize, type BrokerDto, type CommissionConfigDto, type Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Badge, Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

export function LevelBadge({ code }: { code: string }) {
  const tone = code === 'P3' ? 'bg-slate-900 text-white' : code === 'P2' ? 'bg-violet-100 text-violet-800' : 'bg-slate-100 text-slate-700';
  return <Badge className={tone}>{code}</Badge>;
}

export function BrokersPage() {
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [levelId, setLevelId] = useState('');
  const [creating, setCreating] = useState(false);
  const term = useDebounced(search);
  const readOnly = me?.subscription?.access === 'READ_ONLY';

  const config = useQuery({ queryKey: ['commission-config'], queryFn: () => api.get<CommissionConfigDto>('/commissions/config'), enabled: can('commissions:read') });
  const q = useQuery({
    queryKey: ['brokers', page, term, status, levelId],
    queryFn: () => api.get<Paginated<BrokerDto>>(`/brokers${qs({ page, pageSize: 25, search: term, status, levelId })}`),
    placeholderData: keepPreviousData,
  });
  const all = useQuery({ queryKey: ['brokers', 'options'], queryFn: () => api.get<Paginated<BrokerDto>>('/brokers?pageSize=100&status=ACTIVE'), enabled: creating });
  const create = useCrudMutation((body: unknown) => api.post<{ broker: BrokerDto }>('/brokers', body), {
    success: 'Broker registered.',
    invalidate: [['brokers'], ['network']],
    onSuccess: (r) => (setCreating(false), navigate(`/brokers/${r.broker.id}`)),
  });

  return (
    <>
      <PageHeader
        title="Brokers"
        description="Channel partners, their level (P1/P2/P3) and their place in the referral network."
        actions={
          <>
            <Link to="/network">
              <Button variant="outline">
                <Network /> Network
              </Button>
            </Link>
            {can('brokers:manage') && (
              <Button onClick={() => setCreating(true)} disabled={readOnly}>
                <UserPlus /> Register broker
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Name, code, email, phone" />
          <Select className="w-36" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
            <option value="">All statuses</option>
            {BROKER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          {config.data && (
            <Select className="w-36" value={levelId} onChange={(e) => (setLevelId(e.target.value), setPage(1))}>
              <option value="">All levels</option>
              {config.data.levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} {l.name !== l.code ? `· ${l.name}` : ''}
                </option>
              ))}
            </Select>
          )}
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No brokers found" description={can('brokers:manage') ? 'Register your first broker. New brokers start at P1.' : undefined} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Broker</Th>
                  <Th>Level</Th>
                  <Th>Upline</Th>
                  <Th className="text-right">Direct team</Th>
                  <Th>Referral code</Th>
                  <Th>Joined</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((b) => (
                  <tr key={b.id} className="hover:bg-muted/40">
                    <Td>
                      <Link to={`/brokers/${b.id}`} className="font-medium text-primary hover:underline">
                        {b.fullName}
                      </Link>
                      <p className="font-mono text-xs text-muted-foreground">{b.brokerCode}</p>
                    </Td>
                    <Td>
                      <LevelBadge code={b.level.code} />
                    </Td>
                    <Td className="text-sm">{b.upline?.fullName ?? <span className="text-muted-foreground">—</span>}</Td>
                    <Td className="text-right">{b.directDownline}</Td>
                    <Td className="font-mono text-xs">{b.referralCode}</Td>
                    <Td>{formatDate(b.joiningDate)}</Td>
                    <Td>
                      <StatusBadge status={b.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <FieldsDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="Register broker"
        description="Creates the broker's login (or links an existing account with this email) at level P1."
        fields={[
          { name: 'fullName', label: 'Full name', required: true },
          { name: 'email', label: 'Email (login)', required: true },
          { name: 'phone', label: 'Phone' },
          { name: 'password', label: 'Initial password', required: true, hint: 'At least 8 characters. Share it securely; the broker should change it.' },
          { name: 'joiningDate', label: 'Joining date', type: 'date', required: true },
          {
            name: 'uplineBrokerId',
            label: 'Upline (sponsor)',
            type: 'select',
            options: [{ value: '', label: 'None – top of the network' }, ...(all.data?.data ?? []).map((b) => ({ value: b.id, label: `${b.fullName} · ${b.brokerCode}` }))],
            hidden: (v) => Boolean(v.referralCode),
          },
          { name: 'referralCode', label: 'Or sponsor referral code', placeholder: 'e.g. SUN10001', hidden: (v) => Boolean(v.uplineBrokerId) },
        ]}
        initial={{ joiningDate: new Date().toISOString().slice(0, 10), uplineBrokerId: '' }}
        schema={createBrokerSchema}
        toInput={(v) => ({ ...v, uplineBrokerId: v.uplineBrokerId || null })}
        submitLabel="Register"
        pending={create.isPending}
        onSubmit={(v) => create.mutate(v)}
      />
    </>
  );
}
