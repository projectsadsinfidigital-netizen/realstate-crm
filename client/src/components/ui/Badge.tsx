import type { ReactNode } from 'react';
import { humanize } from '@estatepro/shared';
import { cn } from '@/lib/format';

export type Tone = 'green' | 'orange' | 'blue' | 'red' | 'slate' | 'navy' | 'purple';

const tones: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  orange: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  slate: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  navy: 'bg-navy-50 text-navy-800 ring-navy-600/20',
  purple: 'bg-violet-50 text-violet-700 ring-violet-600/20',
};
const dots: Record<Tone, string> = {
  green: 'bg-emerald-500',
  orange: 'bg-amber-500',
  blue: 'bg-blue-500',
  red: 'bg-red-500',
  slate: 'bg-slate-400',
  navy: 'bg-navy-600',
  purple: 'bg-violet-500',
};

export function Badge({ tone = 'slate', children, dot = true, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', tones[tone], className)}>
      {dot && <span className={cn('size-1.5 rounded-full', dots[tone])} aria-hidden />}
      {children}
    </span>
  );
}

/** One mapping for every status in the system, so colours mean the same thing everywhere. */
const STATUS_TONES: Record<string, Tone> = {
  // plots
  AVAILABLE: 'green',
  BOOKED: 'orange',
  SOLD: 'blue',
  BLOCKED: 'red',
  // generic workflow
  PENDING: 'orange',
  APPROVED: 'green',
  VERIFIED: 'green',
  REJECTED: 'red',
  CANCELLED: 'red',
  PAID: 'blue',
  UNPAID: 'slate',
  // projects
  ACTIVE: 'green',
  PLANNING: 'navy',
  COMPLETED: 'blue',
  ON_HOLD: 'orange',
  ARCHIVED: 'slate',
  INACTIVE: 'slate',
  // commission categories
  DIRECT: 'navy',
  UPLINE: 'purple',
  REVERSAL: 'red',
  // lead stages
  NEW: 'navy',
  CONTACTED: 'blue',
  SITE_VISIT: 'purple',
  NEGOTIATION: 'orange',
  WON: 'green',
  LOST: 'red',
  // lead temperature / task priority
  HOT: 'red',
  WARM: 'orange',
  COLD: 'blue',
  HIGH: 'red',
  MEDIUM: 'orange',
  LOW: 'slate',
  // tasks & visits
  OPEN: 'orange',
  DONE: 'green',
  SCHEDULED: 'blue',
  NO_SHOW: 'red',
  // referrals
  CONVERTED: 'purple',
  // subscription & invoices
  TRIAL: 'navy',
  PAST_DUE: 'red',
  DUE: 'orange',
  VOID: 'slate',
};

export const statusTone = (s: string): Tone => STATUS_TONES[s] ?? 'slate';

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={statusTone(status)}>{label ?? humanize(status)}</Badge>;
}

export function LevelBadge({ level }: { level: string }) {
  const tone: Tone = level === 'P3' ? 'navy' : level === 'P2' ? 'purple' : 'slate';
  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-8 items-center justify-center rounded-md px-1.5 text-[11px] font-bold tracking-wide ring-1 ring-inset',
        tones[tone],
      )}
    >
      {level}
    </span>
  );
}
