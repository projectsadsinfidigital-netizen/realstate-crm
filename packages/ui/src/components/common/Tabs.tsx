import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface TabItem<K extends string> {
  key: K;
  label: string;
  icon?: LucideIcon;
  /** Small count bubble (e.g. overdue items). Hidden when 0 / undefined. */
  badge?: number;
  badgeTone?: 'red' | 'amber' | 'blue';
}

const BADGE = {
  red: 'bg-red-500 text-white',
  amber: 'bg-amber-500 text-white',
  blue: 'bg-blue-600 text-white',
};

/**
 * Animated tab bar.
 *  - "underline": a gradient bar glides under the active tab (page sections)
 *  - "pill":      a raised pill glides behind the active tab (segmented switch)
 * The indicator is measured from the real buttons, so it follows any label width and window resize.
 * Arrow keys / Home / End move between tabs.
 */
export function TabBar<K extends string>({
  tabs,
  value,
  onChange,
  variant = 'underline',
  className,
  ariaLabel,
}: {
  tabs: TabItem<K>[];
  value: K;
  onChange: (k: K) => void;
  variant?: 'underline' | 'pill';
  className?: string;
  ariaLabel?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);
  const [bounce, setBounce] = useState<K | null>(null);

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const measure = () => {
      const btn = el.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
      if (btn) setBox({ x: btn.offsetLeft, w: btn.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, tabs.length]);

  const select = (k: K) => {
    if (k === value) return;
    setBounce(k);
    onChange(k);
  };
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.key === value);
    const go = (j: number) => {
      e.preventDefault();
      const t = tabs[(j + tabs.length) % tabs.length]!;
      select(t.key);
      bar.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(t.key)}"]`)?.focus();
    };
    if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(tabs.length - 1);
  };

  const pill = variant === 'pill';
  return (
    <div
      ref={bar}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKey}
      className={cn(
        'relative flex',
        pill ? 'w-full flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100/70 p-1 sm:inline-flex sm:w-auto' : 'gap-6 border-b border-border',
        className,
      )}
    >
      {/* Gliding indicator */}
      {box && (
        <span
          aria-hidden
          className={cn(
            'ui-tab-indicator pointer-events-none absolute left-0',
            pill
              ? 'top-1 bottom-1 rounded-lg bg-white shadow-[0_1px_3px_rgb(15_23_42/0.12),0_0_0_1px_rgb(15_23_42/0.04)]'
              : '-bottom-px h-[3px] rounded-full bg-gradient-to-r from-blue-600 via-sky-500 to-emerald-400',
          )}
          style={{ transform: `translateX(${box.x}px)`, width: box.w }}
        />
      )}
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            data-tab={t.key}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => select(t.key)}
            className={cn(
              'relative z-10 inline-flex items-center gap-2 whitespace-nowrap text-sm font-medium outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-primary/40',
              pill ? 'rounded-lg px-3.5 py-1.5' : 'rounded-t-md px-0.5 pb-3 pt-1',
              active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            {t.icon && (
              <t.icon
                key={bounce === t.key ? 'b' : 'n'}
                onAnimationEnd={() => setBounce(null)}
                className={cn('size-4 transition-colors', active ? 'text-primary' : 'text-slate-400', bounce === t.key && 'ui-tab-icon-bounce')}
              />
            )}
            {t.label}
            {!!t.badge && (
              <span className={cn('ui-badge-pop min-w-[1.25rem] rounded-full px-1.5 text-center text-[0.7rem] font-semibold leading-5', BADGE[t.badgeTone ?? 'red'])}>
                {t.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Content of the active tab. Remounts on tab change and slides in from the side the user moved
 * towards (right when going to a later tab, left when going back).
 */
export function TabPanel({ tabKey, order, children, className }: { tabKey: string; order: string[]; children: ReactNode; className?: string }) {
  // React's "adjust state when a prop changes" pattern: remember the previous tab to know the direction.
  const [seen, setSeen] = useState<{ key: string; dir: 'left' | 'right' | null }>({ key: tabKey, dir: null });
  if (seen.key !== tabKey) setSeen({ key: tabKey, dir: order.indexOf(tabKey) >= order.indexOf(seen.key) ? 'right' : 'left' });
  return (
    <div key={tabKey} role="tabpanel" className={cn(seen.dir && (seen.dir === 'right' ? 'ui-tab-panel-right' : 'ui-tab-panel-left'), className)}>
      {children}
    </div>
  );
}
