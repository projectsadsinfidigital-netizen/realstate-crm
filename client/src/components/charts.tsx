import type { ReactNode } from 'react';
import { formatINR, formatINRCompact } from '@/lib/money';

/** Chart tokens – one series colour family; status colours only for statuses. */
export const CHART = {
  primary: '#23508f',
  primarySoft: '#c3d1e6',
  secondary: '#0f9f74',
  grid: '#e9edf2',
  axis: '#64748b',
  status: { AVAILABLE: '#10b981', BOOKED: '#f59e0b', SOLD: '#3b82f6', BLOCKED: '#ef4444' } as Record<string, string>,
};

export const axisProps = {
  tick: { fill: CHART.axis, fontSize: 11 },
  axisLine: false,
  tickLine: false,
} as const;

export const monthLabel = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' });

interface TipProps {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string; dataKey?: string }[];
  label?: string | number;
  money?: boolean;
  labelFormatter?: (l: string) => string;
}

export function ChartTooltip({ active, payload, label, money = true, labelFormatter }: TipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-semibold text-ink">{labelFormatter ? labelFormatter(String(label)) : label}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2 text-ink-2">
          <span className="size-2 rounded-full" style={{ background: p.color }} aria-hidden />
          {p.name}: <b className="text-ink tabular-nums">{money ? formatINR(Number(p.value)) : p.value}</b>
        </p>
      ))}
    </div>
  );
}

export const compactMoneyTick = (v: number) => formatINRCompact(v);

export function Legend({ items }: { items: { label: string; color: string; value?: ReactNode }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          {i.label}
          {i.value !== undefined && <b className="text-ink tabular-nums">{i.value}</b>}
        </li>
      ))}
    </ul>
  );
}

/** Horizontal segmented bar (e.g. plot status split) with 2px gaps between segments. */
export function SegmentBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-slate-100" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
      {parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <div key={p.label} title={`${p.label}: ${p.value}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
        ))}
    </div>
  );
}
