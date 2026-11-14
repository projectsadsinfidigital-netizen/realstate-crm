import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, ListPlus, MapPinned, MessageCircle, Pencil, Phone, RotateCcw, UserCheck, XCircle } from 'lucide-react';
import { humanize, OPEN_LEAD_STAGES, type LeadStage } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { cn, formatAgo, formatDate, formatMobile, formatWhen } from '@/lib/format';
import { PageHeader, Tabs } from '@/components/ui/Page';
import { Avatar, Card, CardBody, CardHeader, KeyValue } from '@/components/ui/Card';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Badge, LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { ActivityTimeline } from '@/components/crm/ActivityTimeline';
import { TaskList } from '@/components/crm/TaskList';
import { LeadFormModal, SOURCE_LABEL } from '@/components/forms/LeadFormModal';
import { ConvertLeadModal, LostLeadModal, RescheduleModal, SiteVisitFormModal, TaskFormModal, VisitOutcomeModal } from '@/components/forms/CrmForms';

type Tab = 'activity' | 'followups' | 'visits';
const STEPS: LeadStage[] = ['NEW', 'CONTACTED', 'SITE_VISIT', 'NEGOTIATION', 'WON'];

export default function LeadDetailPage() {
  const { id = '' } = useParams();
  const { session, can } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.leads.getLead(id), [id]);
  const { data: brokers } = useApi(() => (isAdmin ? api.brokers.brokerOptions({ activeOnly: true }) : Promise.resolve([])), [isAdmin]);
  const [tab, setTab] = useState<Tab>('activity');
  const [modal, setModal] = useState<'edit' | 'task' | 'visit' | 'convert' | 'lost' | null>(null);
  const [outcomeFor, setOutcomeFor] = useState<{ id: string; code: string; leadName: string; projectName: string } | null>(null);
  const [moveVisit, setMoveVisit] = useState<{ id: string; scheduledAt: string } | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { lead: l, broker, customer, referral } = data;
  const isOpen = l.stage !== 'WON' && l.stage !== 'LOST';
  const canWrite = can('leads:write');
  const stepIndex = STEPS.indexOf(l.stage);
  const openTasks = data.tasks.filter((t) => t.status === 'OPEN').length;
  const budget =
    l.budgetMinPaise && l.budgetMaxPaise ? `${formatINR(l.budgetMinPaise)} – ${formatINR(l.budgetMaxPaise)}` : l.budgetMaxPaise || l.budgetMinPaise ? formatINR((l.budgetMaxPaise ?? l.budgetMinPaise)!) : undefined;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <Avatar name={l.fullName} /> {l.fullName} <StatusBadge status={l.stage} />
            {isOpen && <StatusBadge status={l.temperature} />}
          </span>
        }
        subtitle={`${l.code} · ${SOURCE_LABEL(l.source).split(' (')[0]} · added ${formatDate(l.createdAt)}${data.createdBy ? ` by ${data.createdBy}` : ''}`}
        crumbs={[{ label: 'Leads', to: '/leads' }, { label: l.fullName }]}
        actions={
          <>
            <a href={`tel:+91${l.mobile}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-medium shadow-sm hover:bg-slate-50">
              <Phone className="size-4" aria-hidden /> Call
            </a>
            <a href={`https://wa.me/91${l.mobile}`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-medium text-emerald-700 shadow-sm hover:bg-emerald-50">
              <MessageCircle className="size-4" aria-hidden /> WhatsApp
            </a>
            {canWrite && isOpen && (
              <>
                <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setModal('edit')}>
                  Edit
                </Button>
                <Button variant="secondary" icon={<XCircle className="size-4" />} onClick={() => setModal('lost')}>
                  Mark lost
                </Button>
                {can('customers:write') && (
                  <Button variant="success" icon={<UserCheck className="size-4" />} onClick={() => setModal('convert')}>
                    Convert to customer
                  </Button>
                )}
              </>
            )}
            {canWrite && l.stage === 'LOST' && (
              <Button variant="secondary" icon={<RotateCcw className="size-4" />} onClick={() => run(() => api.leads.reopenLead(l.id), 'Lead reopened')}>
                Reopen lead
              </Button>
            )}
            {customer && (
              <ButtonLink to={`/customers/${customer.id}`} variant="primary" icon={<UserCheck className="size-4" />}>
                Open customer {customer.code}
              </ButtonLink>
            )}
          </>
        }
      />

      {/* Stage stepper – click a step to move an open lead there. */}
      <Card className="mb-4">
        <ol className="flex overflow-x-auto">
          {STEPS.map((s, i) => {
            const done = l.stage !== 'LOST' && i < stepIndex;
            const current = s === l.stage;
            const clickable = canWrite && isOpen && s !== l.stage && (OPEN_LEAD_STAGES as readonly string[]).includes(s);
            const body = (
              <>
                <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold', done ? 'bg-emerald-500 text-white' : current ? 'bg-navy-800 text-white' : 'bg-slate-100 text-ink-3')}>
                  {done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                </span>
                <span className={cn('text-sm whitespace-nowrap', current ? 'font-semibold text-ink' : 'text-ink-3')}>{humanize(s)}</span>
              </>
            );
            return (
              <li key={s} className={cn('flex min-w-36 flex-1 items-center border-b-2 px-4 py-3', current ? 'border-navy-700' : done ? 'border-emerald-500' : 'border-transparent')}>
                {clickable ? (
                  <button type="button" className="flex items-center gap-2 rounded-md hover:opacity-80" onClick={() => run(() => api.leads.moveLeadStage(l.id, { stage: s as (typeof OPEN_LEAD_STAGES)[number] }), `Moved to ${humanize(s)}`)} title={`Move to ${humanize(s)}`}>
                    {body}
                  </button>
                ) : (
                  <span className="flex items-center gap-2">{body}</span>
                )}
              </li>
            );
          })}
          {l.stage === 'LOST' && (
            <li className="flex min-w-36 items-center gap-2 border-b-2 border-red-500 px-4 py-3 text-sm font-semibold text-red-700">
              <XCircle className="size-5" aria-hidden /> Lost · {l.lostReason ? humanize(l.lostReason) : ''}
            </li>
          )}
        </ol>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Card>
            <CardHeader title="Lead details" />
            <CardBody>
              <KeyValue
                cols={1}
                items={[
                  { label: 'Mobile', value: formatMobile(l.mobile) },
                  { label: 'Email', value: l.email },
                  { label: 'Budget', value: budget },
                  { label: 'Interested in', value: l.projectName },
                  { label: 'Preferred location', value: l.preferredLocation },
                  { label: 'Requirement', value: l.requirement },
                  { label: 'Last contacted', value: l.lastContactedAt ? formatAgo(l.lastContactedAt) : 'Not yet' },
                  {
                    label: 'Next follow-up',
                    value: l.nextFollowUpAt ? <span className={l.followUpOverdue ? 'text-red-700' : ''}>{formatWhen(l.nextFollowUpAt)}</span> : isOpen ? <span className="text-amber-700">None scheduled</span> : '—',
                  },
                  ...(l.lostRemarks ? [{ label: 'Lost remarks', value: l.lostRemarks }] : []),
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Owner" />
            <CardBody className="space-y-3">
              {broker ? (
                <p className="flex items-center gap-2 text-sm">
                  <Avatar name={broker.fullName} size="sm" />
                  {isAdmin ? (
                    <Link to={`/brokers/${broker.id}`} className="font-medium text-navy-700 hover:underline">
                      {broker.fullName}
                    </Link>
                  ) : (
                    <span className="font-medium">{broker.fullName}</span>
                  )}
                  <LevelBadge level={broker.level} />
                </p>
              ) : (
                <p className="text-sm text-amber-700">Not assigned to a broker yet.</p>
              )}
              {isAdmin && isOpen && (
                <select
                  aria-label="Assign to broker"
                  className="input"
                  value={l.assignedBrokerId ?? ''}
                  onChange={(e) => run(() => api.leads.assignLead(l.id, { brokerId: e.target.value || null }), e.target.value ? 'Lead assigned' : 'Lead unassigned')}
                >
                  <option value="">Unassigned</option>
                  {(brokers ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
              )}
            </CardBody>
          </Card>
          {referral && (
            <Card>
              <CardHeader title="Referral" actions={<StatusBadge status={referral.status} />} />
              <CardBody>
                <KeyValue
                  cols={1}
                  items={[
                    { label: 'Referred by', value: referral.referrerCustomerId ? <Link to={`/customers/${referral.referrerCustomerId}`} className="text-navy-700 hover:underline">{referral.referrerName}</Link> : referral.referrerName },
                    { label: 'Referrer mobile', value: formatMobile(referral.referrerMobile) },
                    { label: 'Reward', value: referral.rewardPaise !== undefined ? `${formatINR(referral.rewardPaise)} (${referral.rewardRule})` : 'Earned when the referred customer’s booking is approved' },
                  ]}
                />
              </CardBody>
            </Card>
          )}
        </div>

        <Card className="lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-2">
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'activity', label: 'Activity', count: data.activities.length },
                { id: 'followups', label: 'Follow-ups', count: openTasks },
                { id: 'visits', label: 'Site visits', count: data.visits.length },
              ]}
            />
            {canWrite && isOpen && (
              <div className="flex gap-2 pb-2">
                <Button size="sm" variant="secondary" icon={<ListPlus className="size-3.5" />} onClick={() => setModal('task')}>
                  Follow-up
                </Button>
                <Button size="sm" variant="secondary" icon={<MapPinned className="size-3.5" />} onClick={() => setModal('visit')}>
                  Site visit
                </Button>
              </div>
            )}
          </div>
          {tab === 'activity' && (
            <ActivityTimeline activities={data.activities} onLog={canWrite && isOpen ? (type, summary) => run(() => api.leads.logLeadActivity(l.id, { type, summary }), 'Activity logged') : undefined} />
          )}
          {tab === 'followups' && <TaskList tasks={data.tasks} showAssignee={isAdmin} empty="No follow-ups for this lead" />}
          {tab === 'visits' &&
            (data.visits.length === 0 ? (
              <EmptyState title="No site visits yet" description="Schedule a visit – leads who visit convert far more often." />
            ) : (
              <ul className="divide-y divide-line">
                {data.visits.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {v.projectName} <span className="text-xs font-normal text-ink-3">· {v.code}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-ink-3">
                        {formatWhen(v.scheduledAt)}
                        {v.brokerName ? ` · with ${v.brokerName}` : ''}
                        {v.pickupRequired ? ` · pickup from ${v.pickupAddress}` : ''}
                      </p>
                      {v.interest && (
                        <p className="mt-1 text-xs">
                          <Badge tone={v.interest === 'VERY_INTERESTED' ? 'green' : v.interest === 'NOT_INTERESTED' ? 'red' : 'orange'}>{humanize(v.interest)}</Badge>
                          {v.plotsShown && <span className="ml-2 text-ink-3">Plots shown: {v.plotsShown}</span>}
                        </p>
                      )}
                      {v.feedback && <p className="mt-1 text-xs text-ink-2">{v.feedback}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={v.status} />
                      {v.status === 'SCHEDULED' && canWrite && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setMoveVisit({ id: v.id, scheduledAt: v.scheduledAt })}>
                            Reschedule
                          </Button>
                          <Button size="sm" onClick={() => setOutcomeFor({ id: v.id, code: v.code, leadName: l.fullName, projectName: v.projectName ?? '' })}>
                            Record outcome
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ))}
        </Card>
      </div>

      <LeadFormModal open={modal === 'edit'} onClose={() => setModal(null)} lead={l} />
      <TaskFormModal open={modal === 'task'} onClose={() => setModal(null)} leadId={l.id} defaultTitle={`Call ${l.fullName.split(' ')[0]}`} />
      <SiteVisitFormModal open={modal === 'visit'} onClose={() => setModal(null)} leadId={l.id} projectId={l.interestedProjectId} />
      <ConvertLeadModal open={modal === 'convert'} onClose={() => setModal(null)} lead={l} />
      <LostLeadModal open={modal === 'lost'} onClose={() => setModal(null)} leadId={l.id} leadName={l.fullName} />
      <VisitOutcomeModal open={!!outcomeFor} onClose={() => setOutcomeFor(null)} visit={outcomeFor ?? undefined} />
      <RescheduleModal
        open={!!moveVisit}
        onClose={() => setMoveVisit(null)}
        title="Reschedule site visit"
        current={moveVisit?.scheduledAt}
        onSave={(dueAt) => run(() => api.visits.rescheduleVisit(moveVisit!.id, { dueAt }), 'Visit rescheduled')}
      />
    </>
  );
}
