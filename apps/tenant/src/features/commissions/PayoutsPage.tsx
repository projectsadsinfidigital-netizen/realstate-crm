import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  PAYMENT_METHODS,
  PAYOUT_STATUSES,
  createPayoutSchema,
  humanize,
  markPayoutPaidSchema,
  promotionDecisionSchema,
  type BrokerDto,
  type Paginated,
  type PayoutDto,
  type PromotionDto,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { compactINR, formatINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

const today = () => new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------------ payouts
export function PayoutsPage() {
  const { can, me } = useAuth();
  const readOnly = me?.subscription?.access === 'READ_ONLY';
  const manage = can('payouts:manage') && !readOnly;
  const approve = can('commissions:approve') && !readOnly;
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState<PayoutDto | null>(null);
  const [act, setAct] = useState<{ p: PayoutDto; kind: 'approve' | 'cancel' } | null>(null);
  const q = useQuery({ queryKey: ['payouts', status], queryFn: () => api.get<{ data: PayoutDto[] }>(`/payouts${qs({ status })}`) });
  const brokers = useQuery({ queryKey: ['brokers', 'options'], queryFn: () => api.get<Paginated<BrokerDto>>('/brokers?pageSize=100'), enabled: creating });
  const invalidate = [['payouts'], ['commissions'], ['dashboard']];
  const create = useCrudMutation((body: unknown) => api.post('/payouts', body), { success: 'Payout created for approval.', invalidate, onSuccess: () => setCreating(false) });
  const action = useCrudMutation((v: { id: string; kind: 'approve' | 'cancel' }) => api.post(`/payouts/${v.id}/${v.kind}`, {}), { success: 'Payout updated.', invalidate, onSuccess: () => setAct(null) });
  const markPaid = useCrudMutation((v: { id: string; body: unknown }) => api.post(`/payouts/${v.id}/mark-paid`, v.body), { success: 'Payout marked as paid.', invalidate, onSuccess: () => setPaying(null) });

  return (
    <>
      <PageHeader
        title="Commission payouts"
        description="A payout bundles a broker's approved, unpaid commission (clawbacks included). Flow: create → approve → mark paid after transferring the money."
        actions={
          manage && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New payout
            </Button>
          )
        }
      />
      <Card>
        <div className="border-b border-border p-4">
          <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {PAYOUT_STATUSES.map((s) => (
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
          <EmptyState title="No payouts" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Payout</Th>
                <Th>Broker</Th>
                <Th className="text-right">Entries</Th>
                <Th className="text-right">Total</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data!.data.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <p className="font-medium">{p.payoutNumber}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(p.createdAt)}</p>
                  </Td>
                  <Td>
                    {can('brokers:read') && !can('self:broker') ? (
                      <Link to={`/brokers/${p.broker.id}`} className="text-primary hover:underline">
                        {p.broker.fullName}
                      </Link>
                    ) : (
                      p.broker.fullName
                    )}
                    <p className="text-xs text-muted-foreground">{p.broker.brokerCode}</p>
                  </Td>
                  <Td className="text-right">{p.commissionCount}</Td>
                  <Td className="text-right font-medium">{formatINR(p.totalAmount)}</Td>
                  <Td>
                    <StatusBadge status={p.status} />
                    {p.paidAt && (
                      <p className="text-xs text-muted-foreground">
                        {formatDate(p.paidAt)} · {p.method && humanize(p.method)} {p.reference}
                      </p>
                    )}
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-1">
                      {approve && p.status === 'PENDING_APPROVAL' && (
                        <Button size="sm" onClick={() => setAct({ p, kind: 'approve' })}>
                          Approve
                        </Button>
                      )}
                      {manage && p.status === 'APPROVED' && (
                        <Button size="sm" onClick={() => setPaying(p)}>
                          Mark paid
                        </Button>
                      )}
                      {manage && ['PENDING_APPROVAL', 'APPROVED'].includes(p.status) && (
                        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setAct({ p, kind: 'cancel' })}>
                          Cancel
                        </Button>
                      )}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <FieldsDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New payout"
        description="All of the broker's approved commission not yet in a payout is included."
        fields={[
          {
            name: 'brokerId',
            label: 'Broker',
            type: 'select',
            options: [{ value: '', label: 'Select…' }, ...(brokers.data?.data ?? []).map((b) => ({ value: b.id, label: `${b.fullName} · ${b.brokerCode}` }))],
          },
          { name: 'notes', label: 'Notes', type: 'textarea' },
        ]}
        initial={{ brokerId: '' }}
        schema={createPayoutSchema}
        submitLabel="Create payout"
        pending={create.isPending}
        onSubmit={(v) => create.mutate(v)}
      />
      {act && (
        <ConfirmDialog
          open
          title={`${act.kind === 'approve' ? 'Approve' : 'Cancel'} ${act.p.payoutNumber}?`}
          message={act.kind === 'approve' ? `${formatINR(act.p.totalAmount)} to ${act.p.broker.fullName}.` : 'The commission entries return to "approved" and can be included in a new payout.'}
          confirmLabel={act.kind === 'approve' ? 'Approve' : 'Cancel payout'}
          destructive={act.kind === 'cancel'}
          pending={action.isPending}
          onConfirm={() => action.mutate({ id: act.p.id, kind: act.kind })}
          onClose={() => setAct(null)}
        />
      )}
      {paying && (
        <FieldsDialog
          open
          onClose={() => setPaying(null)}
          title={`Mark ${paying.payoutNumber} as paid`}
          description={`${formatINR(paying.totalAmount)} transferred to ${paying.broker.fullName}.`}
          fields={[
            { name: 'method', label: 'Method', type: 'select', options: PAYMENT_METHODS.map((m) => ({ value: m, label: humanize(m) })) },
            { name: 'reference', label: 'Reference (UTR / cheque no.)', required: true, hidden: (v) => v.method === 'CASH' },
            { name: 'paidDate', label: 'Paid on', type: 'date', required: true },
          ]}
          initial={{ method: 'BANK_TRANSFER', paidDate: today() }}
          schema={markPayoutPaidSchema}
          submitLabel="Mark paid"
          pending={markPaid.isPending}
          onSubmit={(body) => markPaid.mutate({ id: paying.id, body })}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ promotions
export function PromotionsPage() {
  const { can, me } = useAuth();
  const manage = can('promotions:manage') && me?.subscription?.access !== 'READ_ONLY';
  const [status, setStatus] = useState('PENDING');
  const [deciding, setDeciding] = useState<{ p: PromotionDto; approve: boolean } | null>(null);
  const q = useQuery({ queryKey: ['promotions', status], queryFn: () => api.get<{ data: PromotionDto[] }>(`/promotions${qs({ status })}`) });
  const evaluate = useCrudMutation(() => api.post<{ recommended: number; promoted: number }>('/promotions/evaluate', {}), {
    invalidate: [['promotions'], ['brokers'], ['network']],
  });
  const decide = useCrudMutation((v: { id: string; body: unknown }) => api.post(`/promotions/${v.id}/decision`, v.body), {
    success: 'Decision saved.',
    invalidate: [['promotions'], ['brokers'], ['broker'], ['network'], ['commission-config']],
    onSuccess: () => setDeciding(null),
  });

  return (
    <>
      <PageHeader
        title="Promotions"
        description="Brokers meeting the criteria of the next level (set in Commission setup) are recommended here. Promotions take effect only after approval."
        actions={
          manage && (
            <Button variant="outline" disabled={evaluate.isPending} onClick={() => evaluate.mutate(undefined)}>
              Evaluate now
            </Button>
          )
        }
      />
      {evaluate.data && (
        <p className="mb-4 rounded-md bg-blue-50 px-4 py-2 text-sm text-blue-900">
          Evaluation finished: {evaluate.data.recommended} new recommendation(s), {evaluate.data.promoted} automatic promotion(s).
        </p>
      )}
      <Card>
        <div className="border-b border-border p-4">
          <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </Select>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No recommendations" description="Set promotion criteria in Commission setup, then evaluate. Verified payments also trigger an evaluation." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Broker</Th>
                <Th>Promotion</Th>
                <Th>Figures at recommendation</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data!.data.map((p) => (
                <tr key={p.id}>
                  <Td>
                    {can('brokers:read') && !can('self:broker') ? (
                      <Link to={`/brokers/${p.broker.id}`} className="font-medium text-primary hover:underline">
                        {p.broker.fullName}
                      </Link>
                    ) : (
                      <span className="font-medium">{p.broker.fullName}</span>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {p.broker.brokerCode} · {formatDate(p.recommendedAt)}
                    </p>
                  </Td>
                  <Td className="font-medium">
                    {p.fromLevelCode} → {p.toLevelCode}
                  </Td>
                  <Td className="text-xs text-muted-foreground">
                    {p.metrics ? (
                      <>
                        Personal {compactINR(p.metrics.personalCollected)} collected · Team {compactINR(p.metrics.teamCollected)} · {p.metrics.teamBookings} team bookings ·{' '}
                        {p.metrics.activeTeamMembers} active members
                      </>
                    ) : (
                      p.remarks
                    )}
                  </Td>
                  <Td>
                    <StatusBadge status={p.status} />
                    {p.effectiveDate && <p className="text-xs text-muted-foreground">from {formatDate(p.effectiveDate)}</p>}
                  </Td>
                  <Td className="text-right">
                    {manage && p.status === 'PENDING' && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => setDeciding({ p, approve: false })}>
                          Reject
                        </Button>
                        <Button size="sm" onClick={() => setDeciding({ p, approve: true })}>
                          Approve
                        </Button>
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {deciding && (
        <FieldsDialog
          open
          onClose={() => setDeciding(null)}
          title={`${deciding.approve ? 'Approve' : 'Reject'} promotion of ${deciding.p.broker.fullName}`}
          description={deciding.approve ? `New commission from the effective date uses the ${deciding.p.toLevelCode} rate. Existing commission is unchanged.` : undefined}
          fields={[
            ...(deciding.approve ? [{ name: 'effectiveDate', label: 'Effective date', type: 'date' as const, required: true }] : []),
            { name: 'remarks', label: 'Remarks', type: 'textarea' },
          ]}
          initial={{ effectiveDate: today() }}
          schema={promotionDecisionSchema}
          toInput={(v) => ({ approve: deciding.approve, remarks: v.remarks, ...(deciding.approve ? { effectiveDate: v.effectiveDate } : {}) })}
          submitLabel={deciding.approve ? 'Approve' : 'Reject'}
          destructive={!deciding.approve}
          pending={decide.isPending}
          onSubmit={(body) => decide.mutate({ id: deciding.p.id, body })}
        />
      )}
    </>
  );
}
