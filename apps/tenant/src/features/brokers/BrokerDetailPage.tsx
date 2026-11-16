import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building2, FileDown, GitBranch, IndianRupee, Loader2, Power, TrendingUp, Users, Wallet } from 'lucide-react';
import {
  brokerStatusSchema,
  changeUplineSchema,
  manualLevelSchema,
  type BrokerDto,
  type BrokerMetrics,
  type CommissionConfigDto,
  type CommissionDto,
  type CommissionSummary,
  type Paginated,
  type ProjectDto,
} from '@rems/shared-types';
import { Dialog } from '@rems/ui/components/ui/form';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { StatCard } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { compactINR, formatINR } from '@rems/utils/format';
import { downloadCommissionStatement } from '@rems/utils/pdf-lazy';
import { formatDate, formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { LevelBadge } from './BrokersPage';

interface BrokerDetail {
  broker: BrokerDto;
  metrics: BrokerMetrics;
  uplineHistory: { from: string | null; to: string | null; reason: string | null; createdAt: string }[];
  promotions: { id: string; fromLevelCode: string; toLevelCode: string; status: string; recommendedAt: string; effectiveDate: string | null; remarks: string | null }[];
}

export function BrokerDetailPage() {
  const { id = '' } = useParams();
  const { can, me } = useAuth();
  const [dialog, setDialog] = useState<'upline' | 'status' | 'level' | null>(null);
  const readOnly = me?.subscription?.access === 'READ_ONLY';
  const q = useQuery({ queryKey: ['broker', id], queryFn: () => api.get<BrokerDetail>(`/brokers/${id}`) });
  const commissions = useQuery({
    queryKey: ['commissions', 'broker', id],
    queryFn: () => api.get<Paginated<CommissionDto> & { summary: CommissionSummary }>(`/brokers/${id}/commissions?pageSize=100`),
    enabled: can('commissions:read'),
  });
  const brokers = useQuery({ queryKey: ['brokers', 'options'], queryFn: () => api.get<Paginated<BrokerDto>>('/brokers?pageSize=100'), enabled: dialog === 'upline' });
  const config = useQuery({ queryKey: ['commission-config'], queryFn: () => api.get<CommissionConfigDto>('/commissions/config'), enabled: dialog === 'level' });

  const invalidate = [['broker', id], ['brokers'], ['network']];
  const upline = useCrudMutation((body: unknown) => api.patch(`/brokers/${id}/upline`, body), { success: 'Upline changed.', invalidate, onSuccess: () => setDialog(null) });
  const status = useCrudMutation((body: unknown) => api.patch(`/brokers/${id}/status`, body), { success: 'Status updated.', invalidate, onSuccess: () => setDialog(null) });
  const level = useCrudMutation((body: unknown) => api.post(`/brokers/${id}/level`, body), { success: 'Level changed.', invalidate, onSuccess: () => setDialog(null) });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { broker: b, metrics: m, uplineHistory, promotions } = q.data!;
  const manage = can('brokers:manage') && !readOnly;
  const c = commissions.data;

  return (
    <>
      <Link to="/brokers" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Brokers
      </Link>
      <PageHeader
        title={b.fullName}
        description={`${b.brokerCode} · joined ${formatDate(b.joiningDate)} · referral code ${b.referralCode}`}
        actions={
          <>
            <LevelBadge code={b.level.code} />
            <StatusBadge status={b.status} />
            {c && (
              <Button variant="outline" onClick={() => downloadCommissionStatement(b, c.data, c.summary, me?.company?.name ?? '')}>
                <FileDown /> Statement
              </Button>
            )}
            {manage && (
              <>
                <Button variant="outline" onClick={() => setDialog('upline')}>
                  <GitBranch /> Change upline
                </Button>
                <Button variant="outline" onClick={() => setDialog('status')}>
                  <Power /> {b.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                </Button>
              </>
            )}
            {can('promotions:manage') && !readOnly && (
              <Button variant="outline" onClick={() => setDialog('level')}>
                <TrendingUp /> Change level
              </Button>
            )}
          </>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Personal collections" value={compactINR(m.personalCollected)} sub={`${m.personalBookings} bookings · ${compactINR(m.personalBookingValue)} value`} icon={IndianRupee} tone="blue" />
        <StatCard label="Team collections" value={compactINR(m.teamCollected)} sub={`${m.teamBookings} team bookings`} icon={TrendingUp} tone="violet" />
        <StatCard label="Team" value={m.teamSize} sub={`${m.activeTeamMembers} active · ${b.directDownline} direct`} icon={Users} tone="green" />
        <StatCard label="Commission paid" value={c ? formatINR(c.summary.paid, { decimals: false }) : '—'} sub={c ? `${formatINR(c.summary.pending, { decimals: false })} pending approval` : undefined} icon={Wallet} tone="amber" />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {c && (
            <Card>
              <CardHeader>
                <CardTitle>Commission ledger</CardTitle>
              </CardHeader>
              {c.data.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">No commission yet.</p>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Commission</Th>
                      <Th>Booking</Th>
                      <Th>Type</Th>
                      <Th className="text-right">Rate</Th>
                      <Th className="text-right">Amount</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.data.map((r) => (
                      <tr key={r.id}>
                        <Td>
                          <p className="font-medium">{r.commissionNumber}</p>
                          <p className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</p>
                        </Td>
                        <Td>
                          {r.bookingId ? (
                            <Link to={`/bookings/${r.bookingId}`} className="text-primary hover:underline">
                              {r.bookingNumber}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </Td>
                        <Td>
                          <StatusBadge status={r.kind} />
                        </Td>
                        <Td className="text-right">{Number(r.rateSnapshot) ? `${Number(r.rateSnapshot)}%` : '—'}</Td>
                        <Td className="text-right font-medium">{formatINR(r.amount)}</Td>
                        <Td>
                          <StatusBadge status={r.status} />
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Promotion history</CardTitle>
            </CardHeader>
            {promotions.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">No level changes yet.</p>
            ) : (
              <div className="divide-y divide-border">
                {promotions.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-5 py-3 text-sm">
                    <div>
                      <p className="font-medium">
                        {p.fromLevelCode} → {p.toLevelCode}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(p.recommendedAt)}
                        {p.effectiveDate && ` · effective ${formatDate(p.effectiveDate)}`}
                        {p.remarks && ` · ${p.remarks}`}
                      </p>
                    </div>
                    <StatusBadge status={p.status} />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <AssignedProjects broker={b} canEdit={manage} />
          <Card>
            <CardHeader>
              <CardTitle>Contact</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <KV k="Email" v={b.email} />
              <KV k="Phone" v={b.phone} />
              <KV k="Level" v={`${b.level.code}${b.level.name !== b.level.code ? ` · ${b.level.name}` : ''}`} />
              <KV k="Upline" v={b.upline ? <Link to={`/brokers/${b.upline.id}`} className="text-primary hover:underline">{b.upline.fullName}</Link> : null} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Upline history</CardTitle>
            </CardHeader>
            <div className="divide-y divide-border">
              {uplineHistory.map((h, i) => (
                <div key={i} className="px-5 py-3 text-sm">
                  <p>
                    {h.from ?? 'None'} → <b>{h.to ?? 'None'}</b>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(h.createdAt)}
                    {h.reason && ` · ${h.reason}`}
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <FieldsDialog
        open={dialog === 'upline'}
        onClose={() => setDialog(null)}
        title="Change upline"
        description="Future upline commission follows the new structure. Existing commission is not recalculated."
        fields={[
          {
            name: 'uplineBrokerId',
            label: 'New upline',
            type: 'select',
            options: [{ value: '', label: 'None – top of the network' }, ...(brokers.data?.data ?? []).filter((x) => x.id !== b.id).map((x) => ({ value: x.id, label: `${x.fullName} · ${x.brokerCode}` }))],
          },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true },
        ]}
        initial={{ uplineBrokerId: b.upline?.id ?? '' }}
        schema={changeUplineSchema}
        toInput={(v) => ({ uplineBrokerId: v.uplineBrokerId || null, reason: v.reason })}
        pending={upline.isPending}
        onSubmit={(v) => upline.mutate(v)}
      />
      <FieldsDialog
        open={dialog === 'status'}
        onClose={() => setDialog(null)}
        title={b.status === 'ACTIVE' ? 'Deactivate broker' : 'Activate broker'}
        description={b.status === 'ACTIVE' ? 'Inactive brokers cannot be assigned to new bookings and earn no new commission.' : undefined}
        fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        schema={brokerStatusSchema}
        toInput={(v) => ({ status: b.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', reason: v.reason })}
        destructive={b.status === 'ACTIVE'}
        submitLabel={b.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        pending={status.isPending}
        onSubmit={(v) => status.mutate(v)}
      />
      <FieldsDialog
        open={dialog === 'level'}
        onClose={() => setDialog(null)}
        title="Change level manually"
        description="Recorded in the promotion history. Commission already generated keeps its original rate."
        fields={[
          {
            name: 'levelId',
            label: 'New level',
            type: 'select',
            options: [{ value: '', label: 'Select…' }, ...(config.data?.levels ?? []).map((l) => ({ value: l.id, label: `${l.code}${l.name !== l.code ? ` · ${l.name}` : ''}` }))],
          },
          { name: 'effectiveDate', label: 'Effective date', type: 'date', required: true },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true },
        ]}
        initial={{ levelId: '', effectiveDate: new Date().toISOString().slice(0, 10) }}
        schema={manualLevelSchema}
        pending={level.isPending}
        onSubmit={(v) => level.mutate(v)}
      />
    </>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v || '—'}</span>
    </div>
  );
}

/** Projects this broker may see and sell. Brokers see nothing outside this list (enforced by the server). */
function AssignedProjects({ broker, canEdit }: { broker: BrokerDto; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const projects = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100'),
    enabled: open,
  });
  const save = useCrudMutation(() => api.put(`/brokers/${broker.id}/projects`, { projectIds: selected }), {
    success: 'Assignments saved.',
    invalidate: [['broker', broker.id], ['brokers']],
    onSuccess: () => setOpen(false),
  });
  const start = () => {
    setSelected(broker.assignedProjects.map((p) => p.id));
    setOpen(true);
  };
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <Building2 className="size-4" /> Assigned projects
        </CardTitle>
        {canEdit && (
          <Button size="sm" variant="outline" onClick={start}>
            Edit
          </Button>
        )}
      </CardHeader>
      {broker.assignedProjects.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted-foreground">None yet – this broker cannot see any project.</p>
      ) : (
        <ul className="divide-y divide-border">
          {broker.assignedProjects.map((p) => (
            <li key={p.id} className="px-5 py-2.5 text-sm">
              <Link to={`/projects/${p.id}`} className="font-medium text-primary hover:underline">
                {p.projectName}
              </Link>
              <span className="ml-2 text-xs text-muted-foreground">{p.projectCode}</span>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Assigned projects"
        description="The broker sees only these projects and their properties. Bookings they already made stay visible."
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => save.mutate(undefined)} disabled={save.isPending || projects.isLoading}>
              {save.isPending && <Loader2 className="animate-spin" />} Save
            </Button>
          </>
        }
      >
        {projects.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : projects.isError ? (
          <ErrorState error={projects.error} onRetry={() => projects.refetch()} />
        ) : projects.data!.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active projects.</p>
        ) : (
          <div className="grid max-h-80 gap-1.5 overflow-y-auto">
            {projects.data!.data.map((p) => (
              <label key={p.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))}
                />
                <span className="font-medium">{p.projectName}</span>
                <span className="text-xs text-muted-foreground">{p.projectCode}</span>
              </label>
            ))}
          </div>
        )}
      </Dialog>
    </Card>
  );
}
