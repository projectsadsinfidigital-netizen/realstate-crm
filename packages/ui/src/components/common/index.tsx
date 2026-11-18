import type { ReactNode } from 'react';
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Inbox, Search, X, type LucideIcon } from 'lucide-react';
import { humanize } from '@rems/shared-types';
import { Badge, Input } from '@rems/ui/components/ui/primitives';
import { Button } from '@rems/ui/components/ui/button';
import { ApiError } from '@rems/ui/services/api';
import { usePageIcon } from '@rems/ui/components/layout/page-context';

const STATUS_TONES: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'neutral'> = {
  ACTIVE: 'green',
  FULL: 'green',
  AVAILABLE: 'green',
  VERIFIED: 'green',
  SUCCESS: 'green',
  COMPLETED: 'green',
  RESERVED: 'amber',
  BOOKED: 'blue',
  SOLD: 'blue',
  PLANNING: 'blue',
  CREATED: 'amber',
  ON_HOLD: 'amber',
  BLOCKED: 'neutral',
  ARCHIVED: 'neutral',
  INACTIVE: 'neutral',
  REJECTED: 'red',
  FAILED: 'red',
  TRIAL: 'blue',
  INVITED: 'blue',
  PENDING: 'amber',
  PAST_DUE: 'amber',
  READ_ONLY: 'amber',
  SUSPENDED: 'red',
  EXPIRED: 'red',
  DISABLED: 'red',
  DEACTIVATED: 'red',
  CANCELLED: 'neutral',
  // bookings & finance
  CONFIRMED: 'blue',
  UNPAID: 'red',
  PARTIALLY_PAID: 'amber',
  PAID: 'green',
  OVERDUE: 'red',
  REFUNDED: 'neutral',
  REVERSED: 'red',
  APPROVED: 'green',
  PAYABLE: 'blue',
  PENDING_APPROVAL: 'amber',
  // expenses
  RECORDED: 'green',
  VOID: 'neutral',
  // commission kinds
  DIRECT: 'blue',
  UPLINE: 'blue',
  REVERSAL: 'red',
  ADJUSTMENT: 'amber',
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <Badge>—</Badge>;
  return <Badge tone={STATUS_TONES[status] ?? 'neutral'}>{humanize(status)}</Badge>;
}

/** Page title in plain words, an optional one-line explanation, and the page's main actions. */
export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: string; actions?: ReactNode; eyebrow?: string }) {
  // The menu icon of the current page (from AppShell) gives every page a recognisable mark.
  const Icon = usePageIcon();
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3.5">
        {Icon && (
          <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-50 to-blue-100 text-blue-600 ring-1 ring-blue-100 sm:flex">
            <Icon className="size-5" />
          </span>
        )}
        <div className="min-w-0">
          {eyebrow && <p className="mb-0.5 text-xs font-medium text-slate-600">{eyebrow}</p>}
          <h1 className="text-[1.45rem] font-semibold leading-tight tracking-tight text-slate-900">{title}</h1>
          {description && <p className="mt-1 max-w-3xl text-sm text-slate-600">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Friendly "nothing here yet" message, ideally with the next step. */
export function EmptyState({ title, description, action, icon: Icon = Inbox }: { title: string; description?: string; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
        <Icon className="size-5" />
      </div>
      <div className="space-y-1">
        <p className="font-semibold text-foreground">{title}</p>
        {description && <p className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3.5 p-5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-4 animate-pulse rounded-full bg-slate-100" style={{ width: `${92 - i * 11}%` }} />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-lg bg-red-50 text-destructive">
        <AlertTriangle className="size-5" />
      </div>
      <p className="max-w-md text-sm text-slate-700">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function SearchBar({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative w-full max-w-sm">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      <Input className="pl-9" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? 'Search…'} type="search" />
    </div>
  );
}

/** "From … to …" date filter with visible labels (bare date boxes only show dd-mm-yyyy). */
export function DateRange({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  const box = 'h-full min-w-0 bg-transparent text-sm text-foreground outline-none [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60';
  return (
    // Phones: full width, From and To wrap onto two lines instead of running off the screen.
    <div className="flex min-h-9 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-slate-300 bg-white px-3 py-1 transition focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 sm:h-9 sm:w-auto sm:flex-nowrap sm:py-0">
      <CalendarDays className="size-4 shrink-0 text-slate-400" />
      <label className="flex min-w-0 items-center gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">From</span>
        <input type="date" value={from} max={to || undefined} onChange={(e) => onFrom(e.target.value)} className={box} />
      </label>
      <span className="hidden text-slate-300 sm:inline">→</span>
      <label className="flex min-w-0 items-center gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">To</span>
        <input type="date" value={to} min={from || undefined} onChange={(e) => onTo(e.target.value)} className={box} />
      </label>
      {(from || to) && (
        <button
          type="button"
          aria-label="Clear dates"
          className="ml-1 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          onClick={() => {
            onFrom('');
            onTo('');
          }}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm text-muted-foreground">
      <span>
        {total === 0 ? 'No records' : `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <span className="px-2 tabular">
          {page} / {pages}
        </span>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
