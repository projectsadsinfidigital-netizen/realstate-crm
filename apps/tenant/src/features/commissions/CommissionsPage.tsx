import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, Plus, RefreshCw, Undo2, Wallet, XCircle } from 'lucide-react';
import {
  COMMISSION_KINDS,
  COMMISSION_STATUSES,
  commissionAdjustmentSchema,
  commissionReverseSchema,
  decisionSchema,
  humanize,
  type BrokerDto,
  type CommissionDto,
  type CommissionSummary,
  type Paginated,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { StatCard, useToast } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

type Action = { kind: 'decide'; c: CommissionDto; approve: boolean } | { kind: 'reverse'; c: CommissionDto } | { kind: 'adjust' } | null;

export function CommissionsPage() {
  const { can, me } = useAuth();
  const toast = useToast();
  const isBroker = can('self:broker');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [action, setAction] = useState<Action>(null);
  const term = useDebounced(search);
  const approve = can('commissions:approve') && me?.subscription?.access !== 'READ_ONLY';

  const q = useQuery({
    queryKey: ['commissions', page, term, status, kind],
    queryFn: () => api.get<Paginated<CommissionDto> & { summary: CommissionSummary }>(`/commissions${qs({ page, pageSize: 25, search: term, status, kind })}`),
    placeholderData: keepPreviousData,
  });
  const brokers = useQuery({ queryKey: ['brokers', 'options'], queryFn: () => api.get<Paginated<BrokerDto>>('/brokers?pageSize=100'), enabled: action?.kind === 'adjust' });
  const invalidate = [['commissions'], ['dashboard'], ['payouts']];
  const close = () => setAction(null);
  const decide = useCrudMutation((v: { id: string; body: unknown }) => api.post(`/commissions/${v.id}/approve`, v.body), { success: 'Decision saved.', invalidate, onSuccess: close });
  const reverse = useCrudMutation((v: { id: string; body: unknown }) => api.post<{ result: string }>(`/commissions/${v.id}/reverse`, v.body), {
    invalidate,
    onSuccess: close,
    success: 'Commission reversed.',
  });
  const adjust = useCrudMutation((body: unknown) => api.post('/commissions/adjustments', body), { success: 'Adjustment created (pending approval).', invalidate, onSuccess: close });
  const recalc = useCrudMutation(() => api.post<{ bookings: number; created: number }>('/commissions/calculate', {}), {
    invalidate,
    onSuccess: (r) => toast.success(`Checked ${r.bookings} bookings – ${r.created} new commission entr${r.created === 1 ? 'y' : 'ies'}.`),
  });
  const sum = q.data?.summary;

  return (
    <>
      <PageHeader
        title={isBroker ? 'My commission' : 'Commission ledger'}
        description="Generated on verified payments of confirmed bookings, using the rate in force on the payment date. Entries are never edited – corrections are reversals or adjustments."
        actions={
          approve && (
            <>
              <Button variant="outline" onClick={() => recalc.mutate(undefined)} disabled={recalc.isPending} title="Re-run the engine for all confirmed bookings (safe to repeat)">
                <RefreshCw className={recalc.isPending ? 'animate-spin' : ''} /> Recalculate
              </Button>
              <Button variant="outline" onClick={() => setAction({ kind: 'adjust' })}>
                <Plus /> Manual adjustment
              </Button>
            </>
          )
        }
      />
      {sum && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Pending approval" value={formatINR(sum.pending, { decimals: false })} icon={Clock} tone="amber" />
          <StatCard label="Approved, not in a payout" value={formatINR(sum.approved, { decimals: false })} icon={CheckCircle2} tone="blue" />
          <StatCard label="In payouts" value={formatINR(sum.payable, { decimals: false })} icon={Wallet} tone="violet" />
          <StatCard label="Paid" value={formatINR(sum.paid, { decimals: false })} sub={Number(sum.reversed) ? `${formatINR(sum.reversed, { decimals: false })} voided` : undefined} icon={Wallet} tone="green" />
        </div>
      )}
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Commission no., broker, booking" />
          <Select className="w-40" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
            <option value="">All statuses</option>
            {COMMISSION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select className="w-40" value={kind} onChange={(e) => (setKind(e.target.value), setPage(1))}>
            <option value="">All types</option>
            {COMMISSION_KINDS.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No commission entries" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Commission</Th>
                  {!isBroker && <Th>Broker</Th>}
                  <Th>Booking / payment</Th>
                  <Th>Type</Th>
                  <Th className="text-right">Eligible</Th>
                  <Th className="text-right">Rate</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Status</Th>
                  {approve && <Th />}
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/40">
                    <Td>
                      <p className="font-medium">{c.commissionNumber}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(c.createdAt)}</p>
                    </Td>
                    {!isBroker && (
                      <Td>
                        <Link to={`/brokers/${c.broker.id}`} className="text-primary hover:underline">
                          {c.broker.fullName}
                        </Link>
                        <p className="text-xs text-muted-foreground">{c.levelSnapshot}</p>
                      </Td>
                    )}
                    <Td className="text-sm">
                      {c.bookingId ? (
                        <Link to={`/bookings/${c.bookingId}`} className="text-primary hover:underline">
                          {c.bookingNumber}
                        </Link>
                      ) : (
                        '—'
                      )}
                      {c.transactionNumber && <p className="text-xs text-muted-foreground">{c.transactionNumber}</p>}
                    </Td>
                    <Td>
                      <StatusBadge status={c.kind} />
                      {c.uplineGeneration && <p className="text-xs text-muted-foreground">Gen {c.uplineGeneration}</p>}
                      {c.remarks && <p className="max-w-40 truncate text-xs text-muted-foreground" title={c.remarks}>{c.remarks}</p>}
                    </Td>
                    <Td className="text-right text-sm">{Number(c.eligibleAmount) ? formatINR(c.eligibleAmount, { decimals: false }) : '—'}</Td>
                    <Td className="text-right text-sm">{Number(c.rateSnapshot) ? `${Number(c.rateSnapshot)}%` : '—'}</Td>
                    <Td className={`text-right font-medium ${Number(c.amount) < 0 ? 'text-rose-700' : ''}`}>{formatINR(c.amount)}</Td>
                    <Td>
                      <StatusBadge status={c.status} />
                      {c.payoutNumber && <p className="text-xs text-muted-foreground">{c.payoutNumber}</p>}
                    </Td>
                    {approve && (
                      <Td className="text-right">
                        <div className="flex justify-end gap-1">
                          {c.status === 'PENDING' && (
                            <>
                              <Button size="sm" variant="ghost" aria-label="Approve" onClick={() => setAction({ kind: 'decide', c, approve: true })}>
                                <CheckCircle2 className="text-emerald-600" />
                              </Button>
                              <Button size="sm" variant="ghost" aria-label="Reject" onClick={() => setAction({ kind: 'decide', c, approve: false })}>
                                <XCircle className="text-destructive" />
                              </Button>
                            </>
                          )}
                          {c.kind !== 'REVERSAL' && ['APPROVED', 'PAYABLE', 'PAID'].includes(c.status) && (
                            <Button size="sm" variant="ghost" aria-label="Reverse" title="Void (unpaid) or claw back (paid)" onClick={() => setAction({ kind: 'reverse', c })}>
                              <Undo2 />
                            </Button>
                          )}
                        </div>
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

      {action?.kind === 'decide' && (
        <FieldsDialog
          open
          onClose={close}
          title={`${action.approve ? 'Approve' : 'Reject'} ${action.c.commissionNumber}`}
          description={`${formatINR(action.c.amount)} for ${action.c.broker.fullName}.`}
          fields={[{ name: 'remarks', label: 'Remarks', type: 'textarea' }]}
          schema={decisionSchema}
          toInput={(v) => ({ approve: action.approve, remarks: v.remarks })}
          submitLabel={action.approve ? 'Approve' : 'Reject'}
          destructive={!action.approve}
          pending={decide.isPending}
          onSubmit={(body) => decide.mutate({ id: action.c.id, body })}
        />
      )}
      {action?.kind === 'reverse' && (
        <FieldsDialog
          open
          onClose={close}
          title={`Reverse ${action.c.commissionNumber}`}
          description={action.c.status === 'APPROVED' ? 'Not yet paid: the entry is voided.' : 'Already in a payout or paid: a negative clawback entry is created and deducted from the next payout.'}
          fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
          schema={commissionReverseSchema}
          submitLabel="Reverse"
          destructive
          pending={reverse.isPending}
          onSubmit={(body) => reverse.mutate({ id: action.c.id, body })}
        />
      )}
      <FieldsDialog
        open={action?.kind === 'adjust'}
        onClose={close}
        title="Manual commission adjustment"
        description="Positive = bonus, negative = recovery. Needs approval like any commission."
        fields={[
          {
            name: 'brokerId',
            label: 'Broker',
            type: 'select',
            options: [{ value: '', label: 'Select…' }, ...(brokers.data?.data ?? []).map((b) => ({ value: b.id, label: `${b.fullName} · ${b.brokerCode}` }))],
          },
          { name: 'amount', label: 'Amount (₹)', type: 'money', required: true, placeholder: '-2500' },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true },
        ]}
        initial={{ brokerId: '' }}
        schema={commissionAdjustmentSchema}
        pending={adjust.isPending}
        onSubmit={(v) => adjust.mutate(v)}
      />
    </>
  );
}
