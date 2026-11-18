import type { ReactNode } from 'react';
import { LIMIT_INFO, LIMIT_KEYS, type LimitKey, type UsageDto } from '@rems/shared-types';
import { cn, formatDate } from '../lib/utils';

/** One limit: label, "used / max", and a bar that turns amber at 80 % and red when full. */
function Row({ k, u, action }: { k: LimitKey; u: UsageDto; action?: ReactNode }) {
  const info = LIMIT_INFO[k];
  const used = u.used[k];
  const max = u.limits[k];
  const override = u.overrides[k];
  const pct = max === null ? 0 : max === 0 ? 100 : Math.min(100, Math.round((used / max) * 100));
  const tone = max === null ? 'bg-slate-300' : pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-blue-600';
  const right =
    max === null ? (
      <span>
        <span className="font-semibold text-slate-900">{used.toLocaleString('en-IN')}</span> · Unlimited
      </span>
    ) : max === 0 ? (
      <span className="text-slate-600">Not included</span>
    ) : (
      <span>
        <span className={cn('font-semibold', pct >= 100 ? 'text-red-700' : 'text-slate-900')}>{used.toLocaleString('en-IN')}</span> of{' '}
        {max.toLocaleString('en-IN')}
        {k === 'storageMb' ? ' MB' : ''}
      </span>
    );
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 font-medium text-slate-700" title={info.hint}>
          {info.label}
          {override && (
            <span
              className="rounded bg-blue-50 px-1.5 py-0.5 text-[0.7rem] font-medium text-blue-700"
              title={`Custom limit${override.until ? ` until ${formatDate(override.until)}` : ''}: ${override.reason}`}
            >
              {override.until ? `Extra until ${formatDate(override.until)}` : 'Custom'}
            </span>
          )}
        </span>
        <span className="tabular flex items-center gap-3 text-[0.82rem] text-slate-600">
          {right}
          {action}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label={info.label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full transition-all', tone)} style={{ width: `${max === null ? 0 : Math.max(pct, used > 0 ? 2 : 0)}%` }} />
      </div>
      {max !== null && max > 0 && used > max && (
        <p className="mt-1 text-xs text-red-700">Over the limit – existing records are kept, but new ones are blocked.</p>
      )}
    </div>
  );
}

export function UsageBars({ usage, keys = LIMIT_KEYS, action }: { usage: UsageDto; keys?: readonly LimitKey[]; action?: (k: LimitKey) => ReactNode }) {
  return (
    <div className="divide-y divide-slate-100">
      {keys.map((k) => (
        <Row key={k} k={k} u={usage} action={action?.(k)} />
      ))}
    </div>
  );
}

/** Keys that are close to (≥ 80 %) or at their limit. */
export function limitsNeedingAttention(u: UsageDto): LimitKey[] {
  return LIMIT_KEYS.filter((k) => {
    const max = u.limits[k];
    return max !== null && max > 0 && u.used[k] / max >= 0.8;
  });
}
