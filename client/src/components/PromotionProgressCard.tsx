import { CheckCircle2, Circle, Clock, Trophy } from 'lucide-react';
import { LEVEL_LABELS } from '@estatepro/shared';
import type { PromotionProgress } from '@/mock/services/promotions';
import { formatINRCompact } from '@/lib/money';
import { cn } from '@/lib/format';
import { ProgressBar } from '@/components/ui/Card';
import { Badge, LevelBadge } from '@/components/ui/Badge';

const STATE: Record<PromotionProgress['state'], { label: string; tone: 'green' | 'orange' | 'navy' | 'slate' | 'blue' }> = {
  ELIGIBLE: { label: 'Eligible', tone: 'green' },
  AWAITING_APPROVAL: { label: 'Awaiting admin approval', tone: 'orange' },
  IN_PROGRESS: { label: 'In progress', tone: 'navy' },
  NOT_CONFIGURED: { label: 'Criteria not configured', tone: 'slate' },
  TOP_LEVEL: { label: 'Highest level', tone: 'blue' },
  NOT_APPLICABLE: { label: 'Not applicable', tone: 'slate' },
};

export function PromotionProgressCard({ progress: p, compact }: { progress: PromotionProgress; compact?: boolean }) {
  const st = STATE[p.state];
  return (
    <div className={cn(!compact && 'card p-5')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Promotion progress</h3>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <div className="mt-3 flex items-center gap-3 text-sm">
        <LevelBadge level={p.currentLevel} />
        <span className="text-ink-3">{LEVEL_LABELS[p.currentLevel]}</span>
        {p.nextLevel && (
          <>
            <span className="text-ink-3">→</span>
            <LevelBadge level={p.nextLevel} />
            <span className="text-ink-3">{LEVEL_LABELS[p.nextLevel]}</span>
          </>
        )}
      </div>
      {p.state === 'TOP_LEVEL' && (
        <p className="mt-4 flex items-center gap-2 text-sm text-ink-2">
          <Trophy className="size-4 text-amber-500" aria-hidden /> Already at the highest level.
        </p>
      )}
      {p.state === 'NOT_CONFIGURED' && <p className="mt-4 text-sm text-ink-3">An administrator has not configured criteria for {p.nextLevel}. Promotion will not be evaluated until it is.</p>}
      {p.criteria.length > 0 && (
        <>
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-ink-3">Overall</span>
              <span className="font-semibold tabular-nums">{p.overall}%</span>
            </div>
            <ProgressBar value={p.overall} tone={p.eligible ? 'green' : 'navy'} label="Overall promotion progress" />
          </div>
          <ul className="mt-4 space-y-3">
            {p.criteria.map((c) => {
              const met = c.have >= c.need;
              return (
                <li key={c.key}>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 text-ink-2">
                      {met ? <CheckCircle2 className="size-3.5 text-emerald-600" aria-label="met" /> : <Circle className="size-3.5 text-ink-3" aria-label="not met" />}
                      {c.label}
                    </span>
                    <span className="tabular-nums">
                      <b>{c.money ? formatINRCompact(c.have) : c.have}</b> <span className="text-ink-3">/ {c.money ? formatINRCompact(c.need) : c.need}</span>
                    </span>
                  </div>
                  <div className="mt-1">
                    <ProgressBar value={c.pct} size="sm" tone={met ? 'green' : 'navy'} label={c.label} />
                  </div>
                </li>
              );
            })}
          </ul>
          {p.rule && (
            <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-3">
              <Clock className="size-3.5" aria-hidden />
              {p.rule.requiresApproval ? 'Promotion requires admin approval once all criteria are met.' : 'Promotion is applied automatically once all criteria are met.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
