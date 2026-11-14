import { useState } from 'react';
import { CalendarCheck, GitCommitHorizontal, ListTodo, Mail, MapPinned, MessageCircle, Phone, StickyNote, Users, type LucideIcon } from 'lucide-react';
import { humanize, LOGGABLE_ACTIVITY_TYPES, type ActivityType } from '@estatepro/shared';
import type { Activity } from '@/mock/types';
import { cn, formatAgo, formatDateTime } from '@/lib/format';
import { Button } from '@/components/ui/Button';
import { SegmentedControl } from '@/components/ui/Page';
import { EmptyState } from '@/components/ui/States';

const ICONS: Record<ActivityType, { icon: LucideIcon; tone: string }> = {
  NOTE: { icon: StickyNote, tone: 'bg-slate-100 text-slate-600' },
  CALL: { icon: Phone, tone: 'bg-blue-50 text-blue-700' },
  WHATSAPP: { icon: MessageCircle, tone: 'bg-emerald-50 text-emerald-700' },
  EMAIL: { icon: Mail, tone: 'bg-violet-50 text-violet-700' },
  MEETING: { icon: Users, tone: 'bg-amber-50 text-amber-700' },
  STAGE_CHANGE: { icon: GitCommitHorizontal, tone: 'bg-navy-50 text-navy-700' },
  SITE_VISIT: { icon: MapPinned, tone: 'bg-violet-50 text-violet-700' },
  TASK: { icon: ListTodo, tone: 'bg-amber-50 text-amber-700' },
  SYSTEM: { icon: CalendarCheck, tone: 'bg-slate-100 text-slate-500' },
};

type Loggable = (typeof LOGGABLE_ACTIVITY_TYPES)[number];

export function ActivityTimeline({ activities, onLog }: { activities: Activity[]; onLog?: (type: Loggable, summary: string) => Promise<unknown> }) {
  const [type, setType] = useState<Loggable>('CALL');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!onLog || text.trim().length < 2) return;
    setBusy(true);
    try {
      await onLog(type, text.trim());
      setText('');
    } catch {
      /* toast shown by caller */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      {onLog && (
        <div className="border-b border-line p-4">
          <SegmentedControl
            label="Activity type"
            value={type}
            onChange={setType}
            options={LOGGABLE_ACTIVITY_TYPES.map((t) => {
              const I = ICONS[t].icon;
              return { value: t, label: t === 'WHATSAPP' ? 'WhatsApp' : humanize(t), icon: <I className="size-3.5" aria-hidden /> };
            })}
          />
          <textarea
            aria-label="Activity details"
            className="input mt-3 h-20 py-2"
            placeholder={type === 'CALL' ? 'What was discussed on the call?' : type === 'NOTE' ? 'Add an internal note…' : 'What happened?'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && save()}
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[11px] text-ink-3">Ctrl + Enter to save</span>
            <Button size="sm" onClick={save} loading={busy} disabled={text.trim().length < 2}>
              Log activity
            </Button>
          </div>
        </div>
      )}
      {activities.length === 0 ? (
        <EmptyState title="No activity yet" description="Calls, messages, visits and stage changes appear here." />
      ) : (
        <ol className="relative px-4 py-4">
          {activities.map((a, i) => {
            const { icon: I, tone } = ICONS[a.type];
            return (
              <li key={a.id} className="relative flex gap-3 pb-5 last:pb-0">
                {i < activities.length - 1 && <span className="absolute top-8 bottom-0 left-[15px] w-px bg-line" aria-hidden />}
                <span className={cn('relative flex size-8 shrink-0 items-center justify-center rounded-full', tone)}>
                  <I className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <p className="text-sm text-ink">{a.summary}</p>
                  <p className="mt-0.5 text-xs text-ink-3">
                    <span className="font-medium text-ink-2">{a.byName}</span> · {a.type === 'WHATSAPP' ? 'WhatsApp' : humanize(a.type)} ·{' '}
                    <time dateTime={a.at} title={formatDateTime(a.at)}>
                      {formatAgo(a.at)}
                    </time>
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
