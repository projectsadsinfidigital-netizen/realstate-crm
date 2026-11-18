import { forwardRef, useLayoutEffect, useRef, type HTMLAttributes, type InputHTMLAttributes, type LabelHTMLAttributes } from 'react';
import { cn } from '@rems/ui/lib/utils';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-lg border border-border bg-surface shadow-card', className)} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-0.5 border-b border-border px-5 py-3.5', className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('text-[0.95rem] font-semibold text-foreground', className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-sm leading-relaxed text-muted-foreground', className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 py-4', className)} {...props} />;
}

export const fieldClass =
  'h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-foreground outline-none transition placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldClass, className)} {...props} />
));
Input.displayName = 'Input';

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-sm font-medium text-slate-700', className)} {...props} />;
}

const badgeTones = {
  neutral: 'bg-slate-100 text-slate-700',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-blue-50 text-blue-700',
} as const;
const dotTones: Record<keyof typeof badgeTones, string> = {
  neutral: 'bg-slate-400',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  blue: 'bg-blue-500',
};

/** Soft pill with a coloured dot, so status is readable without relying on colour alone. */
export function Badge({
  tone = 'neutral',
  dot = true,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof badgeTones; dot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium', badgeTones[tone], className)} {...props}>
      {dot && <span aria-hidden className={cn('size-1.5 rounded-full', dotTones[tone])} />}
      {children}
    </span>
  );
}

/**
 * Data table. On phones (< 640 px) each row turns into a card: every cell shows its column heading
 * as a label (copied from <thead> into data-label). Pass responsive={false} to keep a plain table.
 */
export function Table({ className, responsive = true, ...props }: HTMLAttributes<HTMLTableElement> & { responsive?: boolean }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table || !responsive) return;
    const label = () => {
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
      table.querySelectorAll('tbody tr').forEach((tr) => {
        let col = 0;
        for (const cell of Array.from(tr.children)) {
          const text = heads[col] ?? '';
          if (cell.getAttribute('data-label') !== text) cell.setAttribute('data-label', text);
          col += Number(cell.getAttribute('colspan') ?? 1);
        }
      });
    };
    label();
    // Rows come and go with paging and filters; only structure changes are watched (no attribute loop).
    const observer = new MutationObserver(label);
    observer.observe(table, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [responsive]);
  return (
    <div className="w-full overflow-x-auto">
      <table
        ref={ref}
        className={cn(
          'w-full text-left text-sm [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-slate-50/70 [&_tbody_tr:last-child_td]:border-b-0',
          responsive && 'rt-table',
          className,
        )}
        {...props}
      />
    </div>
  );
}

export function Th({ className, ...props }: HTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn('border-b border-border bg-slate-50 px-4 py-2.5 text-[0.7rem] font-semibold uppercase tracking-wider text-slate-600', className)} {...props} />;
}

export function Td({ className, ...props }: HTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('border-b border-slate-100 px-4 py-3 align-middle text-slate-800', className)} {...props} />;
}
