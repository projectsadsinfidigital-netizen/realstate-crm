import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/format';

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn('card', className)}>{children}</section>;
}

export function CardHeader({ title, subtitle, actions, className }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4', className)}>
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-3">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('p-5', className)}>{children}</div>;
}

export function StatCard({
  label,
  value,
  icon,
  hint,
  tone = 'navy',
  to,
}: {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  tone?: 'navy' | 'green' | 'orange' | 'blue' | 'red' | 'slate';
  to?: string;
}) {
  const iconTone = {
    navy: 'bg-navy-50 text-navy-700',
    green: 'bg-emerald-50 text-emerald-700',
    orange: 'bg-amber-50 text-amber-700',
    blue: 'bg-blue-50 text-blue-700',
    red: 'bg-red-50 text-red-700',
    slate: 'bg-slate-100 text-slate-600',
  }[tone];
  const body = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-ink-3">{label}</p>
        <p className="mt-1.5 truncate text-[22px] leading-7 font-semibold tracking-tight text-ink tabular-nums">{value}</p>
        {hint && <p className="mt-1 text-xs text-ink-3">{hint}</p>}
      </div>
      {icon && <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', iconTone)}>{icon}</div>}
    </div>
  );
  if (to)
    return (
      <Link to={to} className="card block p-4 transition hover:border-navy-200 hover:shadow-md">
        {body}
      </Link>
    );
  return <div className="card p-4">{body}</div>;
}

export function KeyValue({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}>
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-xs text-ink-3">{i.label}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium text-ink">{i.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProgressBar({ value, tone = 'navy', size = 'md', label }: { value: number; tone?: 'navy' | 'green' | 'orange'; size?: 'sm' | 'md'; label?: string }) {
  const v = Math.max(0, Math.min(100, value));
  const bar = { navy: 'bg-navy-600', green: 'bg-emerald-500', orange: 'bg-amber-500' }[tone];
  return (
    <div
      className={cn('w-full overflow-hidden rounded-full bg-slate-100', size === 'sm' ? 'h-1.5' : 'h-2.5')}
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div className={cn('h-full rounded-full transition-all', bar)} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const init = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join('');
  const s = { sm: 'size-7 text-[11px]', md: 'size-9 text-xs', lg: 'size-14 text-lg' }[size];
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-full bg-navy-100 font-semibold text-navy-800', s)} aria-hidden>
      {init}
    </span>
  );
}
