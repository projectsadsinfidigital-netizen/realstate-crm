import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, MessageCircle, Phone, X } from 'lucide-react';
import { humanize, type TaskPriority, type TaskStatus, type TaskType } from '@estatepro/shared';
import { api } from '@/api';
import { useAction } from '@/hooks/useApi';
import { cn, formatDateTime, formatWhen } from '@/lib/format';
import { Button, IconButton } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/States';
import { RescheduleModal } from '@/components/forms/CrmForms';

export interface TaskRowData {
  id: string;
  title: string;
  type: TaskType;
  priority: TaskPriority;
  status: TaskStatus;
  dueAt: string;
  notes?: string;
  outcome?: string;
  completedAt?: string;
  assigneeName?: string;
  relatedName?: string;
  relatedMobile?: string;
  relatedLink?: string;
  relatedKind?: string;
}

const typeLabel = (t: string) => (t === 'WHATSAPP' ? 'WhatsApp' : humanize(t));

export function TaskList({ tasks, showRelated, showAssignee, empty }: { tasks: TaskRowData[]; showRelated?: boolean; showAssignee?: boolean; empty?: string }) {
  const { run } = useAction();
  const [completing, setCompleting] = useState<TaskRowData | null>(null);
  const [outcome, setOutcome] = useState('');
  const [moving, setMoving] = useState<TaskRowData | null>(null);
  const nowIso = new Date().toISOString();
  if (!tasks.length) return <EmptyState title={empty ?? 'No follow-ups'} description="Schedule calls, meetings and reminders so nothing slips." />;
  return (
    <>
      <ul className="divide-y divide-line">
        {tasks.map((t) => {
          const open = t.status === 'OPEN';
          const overdue = open && t.dueAt < nowIso;
          return (
            <li key={t.id} className={cn('flex flex-wrap items-start gap-3 px-4 py-3', !open && 'bg-slate-50/50')}>
              <button
                type="button"
                aria-label={open ? `Mark “${t.title}” done` : 'Done'}
                disabled={!open}
                onClick={() => {
                  setOutcome('');
                  setCompleting(t);
                }}
                className={cn(
                  'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition',
                  open ? 'border-slate-300 hover:border-emerald-500 hover:bg-emerald-50' : t.status === 'DONE' ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 bg-slate-100 text-slate-400',
                )}
              >
                {t.status === 'DONE' && <Check className="size-3" strokeWidth={3} />}
                {t.status === 'CANCELLED' && <X className="size-3" strokeWidth={3} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-medium', open ? 'text-ink' : 'text-ink-3 line-through')}>{t.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
                  <span className={cn('inline-flex items-center gap-1 font-medium', overdue ? 'text-red-700' : open ? 'text-ink-2' : '')}>
                    <CalendarClock className="size-3" aria-hidden />
                    {open ? `${overdue ? 'Overdue · ' : ''}${formatWhen(t.dueAt)}` : `${t.status === 'DONE' ? 'Done' : 'Cancelled'} ${t.completedAt ? formatDateTime(t.completedAt) : ''}`}
                  </span>
                  <span>· {typeLabel(t.type)}</span>
                  {open && t.priority !== 'MEDIUM' && <StatusBadge status={t.priority} label={humanize(t.priority)} />}
                  {showRelated && t.relatedName && (
                    <span>
                      ·{' '}
                      {t.relatedLink ? (
                        <Link to={t.relatedLink} className="font-medium text-navy-700 hover:underline">
                          {t.relatedName}
                        </Link>
                      ) : (
                        t.relatedName
                      )}{' '}
                      <span className="text-ink-3">({t.relatedKind})</span>
                    </span>
                  )}
                  {showAssignee && t.assigneeName && <span>· {t.assigneeName}</span>}
                </p>
                {t.notes && open && <p className="mt-1 text-xs text-ink-2">{t.notes}</p>}
                {t.outcome && <p className="mt-1 text-xs text-ink-2">Outcome: {t.outcome}</p>}
              </div>
              {open && (
                <div className="flex items-center gap-0.5">
                  {t.relatedMobile && (
                    <>
                      <a href={`tel:+91${t.relatedMobile}`} className="inline-flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-slate-100" aria-label={`Call ${t.relatedName}`} title="Call">
                        <Phone className="size-4" />
                      </a>
                      <a href={`https://wa.me/91${t.relatedMobile}`} target="_blank" rel="noreferrer" className="inline-flex size-8 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50" aria-label={`WhatsApp ${t.relatedName}`} title="WhatsApp">
                        <MessageCircle className="size-4" />
                      </a>
                    </>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setMoving(t)}>
                    Reschedule
                  </Button>
                  <IconButton label="Cancel follow-up" className="size-8" onClick={() => run(() => api.tasks.cancelTask(t.id), 'Follow-up cancelled')}>
                    <X className="size-4" />
                  </IconButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Modal
        open={!!completing}
        onClose={() => setCompleting(null)}
        size="sm"
        title="Mark follow-up done"
        description={completing?.title}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCompleting(null)}>
              Cancel
            </Button>
            <Button
              variant="success"
              onClick={() =>
                run(() => api.tasks.completeTask(completing!.id, { outcome }), 'Follow-up done', 'Logged on the activity timeline.')
                  .then(() => setCompleting(null))
                  .catch(() => {})
              }
            >
              Mark done
            </Button>
          </>
        }
      >
        <label className="label" htmlFor="task-outcome">
          Outcome (optional)
        </label>
        <textarea id="task-outcome" className="input h-20 py-2" placeholder="e.g. Confirmed site visit for Sunday 11 am" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
      </Modal>
      <RescheduleModal
        open={!!moving}
        onClose={() => setMoving(null)}
        title="Reschedule follow-up"
        current={moving?.dueAt}
        onSave={(dueAt) => run(() => api.tasks.rescheduleTask(moving!.id, { dueAt }), 'Follow-up rescheduled')}
      />
    </>
  );
}
