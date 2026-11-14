import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { Check, PlayCircle, X } from 'lucide-react';
import { humanize, LEVEL_LABELS, promotionRuleSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINRCompact, paiseToInput } from '@/lib/money';
import { formatDate, formatDateTime } from '@/lib/format';
import type { PromotionRule } from '@/mock/types';
import { PageHeader, Tabs } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, ProgressBar } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge, LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { TextField, Toggle } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { PromotionProgressCard } from '@/components/PromotionProgressCard';

type RuleIn = z.input<typeof promotionRuleSchema>;

function RuleCard({ level, rule }: { level: 'P2' | 'P3'; rule?: PromotionRule }) {
  const { run, busy } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<RuleIn, unknown, z.output<typeof promotionRuleSchema>>({ resolver: zodResolver(promotionRuleSchema) });
  useEffect(() => {
    reset({
      targetLevel: level,
      personalSalesTarget: rule ? paiseToInput(rule.personalSalesTargetPaise) : '',
      teamSalesTarget: rule ? paiseToInput(rule.teamSalesTargetPaise) : '',
      minTeamMembers: rule ? String(rule.minTeamMembers) : '',
      minQualifyingTransactions: rule ? String(rule.minQualifyingTransactions) : '',
      requiresApproval: rule?.requiresApproval ?? true,
      isActive: rule?.isActive ?? false,
    });
  }, [rule, level, reset]);
  const from = level === 'P2' ? 'P1' : 'P2';
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <LevelBadge level={from} /> → <LevelBadge level={level} /> {LEVEL_LABELS[level]}
          </span>
        }
        subtitle={rule ? `Updated ${formatDate(rule.updatedAt)} by ${rule.updatedBy}` : 'Not configured – no promotions to this level will happen.'}
        actions={rule && <Badge tone={rule.isActive ? 'green' : 'slate'}>{rule.isActive ? 'Active' : 'Inactive'}</Badge>}
      />
      <CardBody>
        <form
          className="grid gap-3 sm:grid-cols-2"
          noValidate
          onSubmit={handleSubmit((v) => run(() => api.promotions.savePromotionRule(v), `${level} criteria saved`).catch(() => {}))}
        >
          <input type="hidden" {...register('targetLevel')} />
          <TextField label="Personal sales target" prefix="₹" inputMode="decimal" error={errors.personalSalesTarget?.message} {...register('personalSalesTarget')} />
          <TextField label="Team sales target" prefix="₹" inputMode="decimal" error={errors.teamSalesTarget?.message} {...register('teamSalesTarget')} />
          <TextField label="Min. active direct members" inputMode="numeric" error={errors.minTeamMembers?.message} {...register('minTeamMembers')} />
          <TextField label="Min. qualifying transactions" inputMode="numeric" error={errors.minQualifyingTransactions?.message} {...register('minQualifyingTransactions')} />
          <Toggle label="Require admin approval" description="Off = promote automatically when eligible" {...register('requiresApproval')} />
          <Toggle label="Rule active" description="Inactive rules are never evaluated" {...register('isActive')} />
          <div className="flex justify-end sm:col-span-2">
            <Button type="submit" size="sm" loading={busy} disabled={!isDirty}>
              Save criteria
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

type Tab = 'progress' | 'requests' | 'history' | 'criteria';

export default function PromotionsPage() {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const nav = useNavigate();
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.promotions.promotionOverview(), []);
  const [tab, setTab] = useState<Tab>('progress');
  const [decide, setDecide] = useState<{ id: string; decision: 'APPROVED' | 'REJECTED'; name: string; to: string } | null>(null);
  const [runEval, setRunEval] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const pendingReq = data.requests.filter((r) => r.status === 'PENDING');

  if (!isAdmin) {
    const mine = data.rows[0];
    return (
      <>
        <PageHeader title="Promotion Progress" subtitle="How close you are to the next level, based on verified sales." crumbs={[{ label: 'Earnings' }, { label: 'Promotion' }]} />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">{mine ? <PromotionProgressCard progress={mine} /> : <div className="card"><EmptyState title="Promotion tracking applies to brokers" /></div>}</div>
          <Card>
            <CardHeader title="Promotion history" />
            {data.history.length === 0 ? (
              <EmptyState title="No promotions yet" />
            ) : (
              <ul className="divide-y divide-line">
                {data.history.map((h) => (
                  <li key={h.id} className="px-5 py-3 text-sm">
                    <span className="flex items-center gap-2">
                      <LevelBadge level={h.fromLevel} /> → <LevelBadge level={h.toLevel} />
                    </span>
                    <span className="mt-1 block text-xs text-ink-3">
                      {formatDate(h.at)} · {humanize(h.mode)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {data.requests.length > 0 && (
              <div className="border-t border-line px-5 py-3 text-sm">
                {data.requests.slice(0, 3).map((r) => (
                  <p key={r.id} className="flex items-center justify-between">
                    Request to {r.toLevel} <StatusBadge status={r.status} />
                  </p>
                ))}
              </div>
            )}
          </Card>
        </div>
      </>
    );
  }

  const counts = {
    eligible: data.rows.filter((r) => r.state === 'ELIGIBLE').length,
    awaiting: pendingReq.length,
    inProgress: data.rows.filter((r) => r.state === 'IN_PROGRESS').length,
  };

  return (
    <>
      <PageHeader
        title="Promotion Management"
        subtitle="Automatic P1 → P2 → P3 promotion based on admin-configured targets."
        crumbs={[{ label: 'Sales & Finance' }, { label: 'Promotions' }]}
        actions={
          <Button icon={<PlayCircle className="size-4" />} onClick={() => setRunEval(true)}>
            Run evaluation now
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card flex items-center justify-between p-4">
          <span>
            <span className="block text-xs text-ink-3">Awaiting your approval</span>
            <span className="block text-2xl font-semibold tabular-nums">{counts.awaiting}</span>
          </span>
          {counts.awaiting > 0 && (
            <Button size="sm" variant="secondary" onClick={() => setTab('requests')}>
              Review
            </Button>
          )}
        </div>
        <div className="card p-4">
          <span className="block text-xs text-ink-3">Eligible (not yet processed)</span>
          <span className="block text-2xl font-semibold tabular-nums">{counts.eligible}</span>
        </div>
        <div className="card p-4">
          <span className="block text-xs text-ink-3">Working towards next level</span>
          <span className="block text-2xl font-semibold tabular-nums">{counts.inProgress}</span>
        </div>
      </div>
      <Card>
        <div className="px-4 pt-2">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'progress', label: 'Broker progress', count: data.rows.length },
              { id: 'requests', label: 'Approval requests', count: pendingReq.length },
              { id: 'history', label: 'Promotion history', count: data.history.length },
              { id: 'criteria', label: 'Criteria configuration' },
            ]}
          />
        </div>
        {tab === 'progress' && (
          <DataTable
            rows={data.rows.slice().sort((a, b) => b.overall - a.overall)}
            rowKey={(r) => r.brokerId}
            onRowClick={(r) => nav(`/brokers/${r.brokerId}`)}
            columns={[
              { key: 'name', header: 'Broker', cell: (r) => <span><span className="block font-medium">{r.broker.fullName}</span><span className="text-xs text-ink-3">{r.broker.code}</span></span> },
              { key: 'cur', header: 'Current', cell: (r) => <LevelBadge level={r.currentLevel} /> },
              { key: 'next', header: 'Next eligible', cell: (r) => (r.nextLevel ? <LevelBadge level={r.nextLevel} /> : <span className="text-xs text-ink-3">Top level</span>) },
              { key: 'personal', header: 'Personal target', align: 'right', cell: (r) => (r.rule ? <span className="tabular-nums">{formatINRCompact(r.metrics.personalSalesPaise)} <span className="text-ink-3">/ {formatINRCompact(r.rule.personalSalesTargetPaise)}</span></span> : '—') },
              { key: 'team', header: 'Team target', align: 'right', cell: (r) => (r.rule ? <span className="tabular-nums">{formatINRCompact(r.metrics.teamSalesPaise)} <span className="text-ink-3">/ {formatINRCompact(r.rule.teamSalesTargetPaise)}</span></span> : '—') },
              { key: 'members', header: 'Members', align: 'right', cell: (r) => (r.rule ? `${r.metrics.teamMembers} / ${r.rule.minTeamMembers}` : '—') },
              {
                key: 'progress',
                header: 'Progress',
                cell: (r) =>
                  r.criteria.length ? (
                    <div className="w-36">
                      <ProgressBar value={r.overall} size="sm" tone={r.eligible ? 'green' : 'navy'} label="Promotion progress" />
                      <span className="text-[11px] text-ink-3 tabular-nums">{r.overall}%</span>
                    </div>
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'state',
                header: 'Eligibility',
                cell: (r) => (
                  <Badge tone={r.state === 'ELIGIBLE' ? 'green' : r.state === 'AWAITING_APPROVAL' ? 'orange' : r.state === 'IN_PROGRESS' ? 'navy' : 'slate'}>
                    {r.state === 'AWAITING_APPROVAL' ? 'Awaiting approval' : humanize(r.state)}
                  </Badge>
                ),
              },
            ]}
          />
        )}
        {tab === 'requests' && (
          <DataTable
            rows={data.requests}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No promotion requests" description="Requests appear when a broker meets criteria that require approval." />}
            columns={[
              { key: 'name', header: 'Broker', cell: (r) => <span className="font-medium">{r.brokerName} <span className="text-xs text-ink-3">{r.brokerCode}</span></span> },
              { key: 'change', header: 'Promotion', cell: (r) => <span className="flex items-center gap-2"><LevelBadge level={r.fromLevel} /> → <LevelBadge level={r.toLevel} /></span> },
              { key: 'personal', header: 'Personal', align: 'right', cell: (r) => formatINRCompact(r.metrics.personalSalesPaise) },
              { key: 'team', header: 'Team', align: 'right', cell: (r) => formatINRCompact(r.metrics.teamSalesPaise) },
              { key: 'm', header: 'Members / txns', align: 'right', cell: (r) => `${r.metrics.teamMembers} / ${r.metrics.qualifyingTransactions}` },
              { key: 'date', header: 'Eligible since', cell: (r) => formatDate(r.createdAt) },
              { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'act',
                header: <span className="sr-only">Actions</span>,
                cell: (r) =>
                  r.status === 'PENDING' ? (
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} onClick={() => setDecide({ id: r.id, decision: 'REJECTED', name: r.brokerName, to: r.toLevel })}>
                        Reject
                      </Button>
                      <Button size="sm" variant="success" icon={<Check className="size-3.5" />} onClick={() => setDecide({ id: r.id, decision: 'APPROVED', name: r.brokerName, to: r.toLevel })}>
                        Approve
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-ink-3">{r.decidedBy}</span>
                  ),
              },
            ]}
          />
        )}
        {tab === 'history' && (
          <DataTable
            rows={data.history}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No promotions yet" />}
            columns={[
              { key: 'date', header: 'Date', cell: (r) => formatDateTime(r.at) },
              { key: 'name', header: 'Broker', cell: (r) => <span className="font-medium">{r.brokerName}</span> },
              { key: 'change', header: 'Change', cell: (r) => <span className="flex items-center gap-2"><LevelBadge level={r.fromLevel} /> → <LevelBadge level={r.toLevel} /></span> },
              { key: 'mode', header: 'Mode', cell: (r) => <Badge tone={r.mode === 'AUTOMATIC' ? 'green' : 'navy'}>{humanize(r.mode)}</Badge> },
              { key: 'by', header: 'By', cell: (r) => r.by },
            ]}
          />
        )}
        {tab === 'criteria' && (
          <div className="grid gap-4 p-4 lg:grid-cols-2">
            <RuleCard level="P2" rule={data.rules.find((r) => r.targetLevel === 'P2')} />
            <RuleCard level="P3" rule={data.rules.find((r) => r.targetLevel === 'P3')} />
            <p className="text-xs text-ink-3 lg:col-span-2">
              Sales = net verified payments on a broker’s live bookings. Team sales include the complete downline. Evaluation runs automatically after every verified payment; promotions never change historical commission records.
            </p>
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={!!decide}
        onClose={() => setDecide(null)}
        title={decide?.decision === 'APPROVED' ? `Promote ${decide?.name} to ${decide?.to}?` : `Reject promotion of ${decide?.name}?`}
        tone={decide?.decision === 'APPROVED' ? 'success' : 'danger'}
        confirmLabel={decide?.decision === 'APPROVED' ? 'Approve promotion' : 'Reject'}
        requireReason={decide?.decision === 'REJECTED'}
        reasonLabel="Remarks"
        message={decide?.decision === 'APPROVED' ? 'The new level applies to commission calculated from now on. Past commission keeps the level recorded at the time.' : 'The broker remains at the current level and will be re-evaluated on future sales.'}
        onConfirm={(remarks) => run(() => api.promotions.decidePromotion(decide!.id, { decision: decide!.decision, remarks }), decide!.decision === 'APPROVED' ? 'Promotion approved' : 'Promotion rejected')}
      />
      <ConfirmDialog
        open={runEval}
        onClose={() => setRunEval(false)}
        title="Run promotion evaluation?"
        confirmLabel="Run now"
        message="All active brokers are checked against the configured criteria. Eligible brokers are promoted automatically or sent for approval, depending on each rule."
        onConfirm={() => run(() => api.promotions.runPromotionEvaluation(), (r) => `Evaluation complete: ${r.promoted} promoted, ${r.requested} sent for approval`)}
      />
    </>
  );
}
