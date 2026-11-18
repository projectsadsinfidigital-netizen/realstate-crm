import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, ClipboardList, CornerDownLeft, FolderKanban, Handshake, LandPlot, Loader2, Search, UserRound, type LucideIcon } from 'lucide-react';
import type { SearchResultDto } from '@rems/shared-types';
import { cn } from '../../lib/utils';
import type { NavSection } from './AppShell';

const TYPE_ICON: Record<SearchResultDto['type'], LucideIcon> = {
  customer: UserRound,
  property: LandPlot,
  booking: ClipboardList,
  project: FolderKanban,
  broker: Handshake,
  company: Building2,
};
const TYPE_LABEL: Record<SearchResultDto['type'], string> = {
  customer: 'Customers',
  property: 'Properties',
  booking: 'Bookings',
  project: 'Projects',
  broker: 'Brokers',
  company: 'Companies',
};

interface Item {
  key: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  href: string;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const SHORTCUT_LABEL = isMac ? '⌘K' : 'Ctrl K';

/** Opens with Ctrl/⌘ + K or "/" (outside text fields). Pages from the menu + records from `search`. */
export function useCommandPaletteShortcut(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName));
      if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        open();
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
}

export function CommandPalette({
  open,
  onClose,
  sections,
  search,
  placeholder,
}: {
  open: boolean;
  onClose: () => void;
  sections: NavSection[];
  search?: (q: string) => Promise<SearchResultDto[]>;
  placeholder?: string;
}) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [records, setRecords] = useState<SearchResultDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setRecords([]);
    setActive(0);
    const t = setTimeout(() => input.current?.focus(), 10);
    return () => clearTimeout(t);
  }, [open]);

  // Records: debounced, only for 2+ characters; stale answers are ignored.
  useEffect(() => {
    const term = q.trim();
    if (!search || term.length < 2) {
      setRecords([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      search(term)
        .then((r) => !cancelled && setRecords(r))
        .catch(() => !cancelled && setRecords([]))
        .finally(() => !cancelled && setLoading(false));
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, search]);

  const items: Item[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pages = sections
      .flatMap((s) => s.items.map((i) => ({ ...i, section: s.title })))
      .filter((i) => !term || i.label.toLowerCase().includes(term) || (i.section ?? '').toLowerCase().includes(term))
      .slice(0, term ? 6 : 8)
      .map((i) => ({ key: `page:${i.to}`, group: 'Go to', title: i.label, subtitle: i.section ?? undefined, icon: i.icon, href: i.to }));
    const recs = records.map((r) => ({ key: `${r.type}:${r.id}`, group: TYPE_LABEL[r.type], title: r.title, subtitle: r.subtitle, icon: TYPE_ICON[r.type], href: r.href }));
    return [...recs, ...pages];
  }, [q, records, sections]);

  useEffect(() => setActive(0), [items.length]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;
  const go = (it: Item | undefined) => {
    if (!it) return;
    onClose();
    navigate(it.href);
  };
  const groups = items.reduce<{ name: string; items: (Item & { index: number })[] }[]>((acc, it, index) => {
    const g = acc.find((x) => x.name === it.group) ?? acc[acc.push({ name: it.group, items: [] }) - 1]!;
    g.items.push({ ...it, index });
    return acc;
  }, []);

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search">
      <div className="absolute inset-0 bg-slate-950/50" onClick={onClose} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-xl border border-border bg-surface shadow-lift">
        <div className="flex items-center gap-3 border-b border-border px-4">
          {loading ? <Loader2 className="size-4 shrink-0 animate-spin text-slate-400" /> : <Search className="size-4 shrink-0 text-slate-400" />}
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(items.length - 1, a + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                go(items[active]);
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
            placeholder={placeholder ?? 'Search pages and records…'}
            className="h-12 w-full bg-transparent text-[0.95rem] text-foreground outline-none placeholder:text-slate-400"
            aria-label="Search"
          />
          <kbd className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 text-[0.65rem] text-slate-500 sm:block">Esc</kbd>
        </div>
        <div ref={list} className="scroll-thin max-h-[55vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-slate-500">{loading ? 'Searching…' : `Nothing found for “${q.trim()}”.`}</p>
          ) : (
            groups.map((g) => (
              <div key={g.name} className="mb-1">
                <p className="px-3 pb-1 pt-2 text-[0.68rem] font-semibold uppercase tracking-wider text-slate-500">{g.name}</p>
                {g.items.map((it) => (
                  <button
                    key={it.key}
                    type="button"
                    data-index={it.index}
                    onMouseMove={() => setActive(it.index)}
                    onClick={() => go(it)}
                    className={cn('flex w-full items-center gap-3 rounded-md px-3 py-2 text-left', it.index === active ? 'bg-primary-soft' : 'hover:bg-slate-50')}
                  >
                    <it.icon className={cn('size-4 shrink-0', it.index === active ? 'text-primary' : 'text-slate-400')} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-900">{it.title}</span>
                      {it.subtitle && <span className="block truncate text-xs text-slate-600">{it.subtitle}</span>}
                    </span>
                    {it.index === active && <CornerDownLeft className="size-3.5 shrink-0 text-slate-400" />}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-[0.7rem] text-slate-500">
          <span>↑ ↓ to move</span>
          <span>Enter to open</span>
          <span className="ml-auto">{search ? 'Type 2+ letters to search records' : 'Search pages'}</span>
        </div>
      </div>
    </div>
  );
}
