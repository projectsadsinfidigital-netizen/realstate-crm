import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Building2, ChevronDown, ChevronRight, LogOut, Menu, Monitor, Moon, Search, Sun, X, type LucideIcon } from 'lucide-react';
import type { PermissionKey, SearchResultDto } from '@rems/shared-types';
import { useTheme, type ThemeChoice } from '../../lib/theme';
import { CommandPalette, SHORTCUT_LABEL, useCommandPaletteShortcut } from './CommandPalette';
import { Button } from '../ui/button';
import { StatusBadge } from '../common';
import { useAuth } from '../../auth/AuthProvider';
import { cn } from '../../lib/utils';
import { Avatar, BrandMark } from './BrandMark';
import { PageIconContext } from './page-context';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Shown only if the user has ANY of these permissions (empty = everyone in the workspace). */
  anyOf: PermissionKey[];
}

export interface NavSection {
  title: string | null;
  items: NavItem[];
}

const KIND_LABEL = { OWNER: 'Owner', ADMIN: 'Team', BROKER: 'Broker', CUSTOMER: 'Customer' } as const;

function roleLabel(me: NonNullable<ReturnType<typeof useAuth>['me']>) {
  if (me.context === 'PLATFORM') return 'Platform administrator';
  if (me.context === 'RESELLER') return me.roles.map((r) => r.name).join(', ');
  if (me.isOwner) return 'Owner';
  return me.roles.map((r) => r.name).join(', ') || (me.memberKind ? KIND_LABEL[me.memberKind] : '');
}

/** Pages that live under another menu item (e.g. a layout's plot grid belongs to Projects). */
const PATH_ALIASES: Record<string, string> = { '/layouts': '/projects' };
/** Last URL segment → page name; anything else under a menu item is "Details". */
const SUB_PAGES: Record<string, string> = { new: 'New', grid: 'Plot grid', statement: 'Statement' };

/** "Section / Page" for the current URL, from the navigation itself (detail pages add "Details"). */
function useBreadcrumb(sections: NavSection[]) {
  const location = useLocation();
  const alias = Object.keys(PATH_ALIASES).find((p) => location.pathname.startsWith(`${p}/`));
  const pathname = alias ? location.pathname.replace(alias, PATH_ALIASES[alias]!) : location.pathname;
  let best: { section: string | null; item: NavItem } | null = null;
  for (const s of sections) {
    for (const item of s.items) {
      const match = item.to === '/' ? pathname === '/' : pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (match && (!best || item.to.length > best.item.to.length)) best = { section: s.title, item };
    }
  }
  if (!best) return { crumbs: [] as string[], icon: null };
  const crumbs = [best.section !== best.item.label ? best.section : null, best.item.label].filter((x): x is string => !!x);
  if (pathname !== best.item.to && best.item.to !== '/') crumbs.push(SUB_PAGES[pathname.split('/').pop() ?? ''] ?? 'Details');
  return { crumbs, icon: best.item.icon };
}

function Sidebar({ sections, brandIcon, onNavigate }: { sections: NavSection[]; brandIcon: LucideIcon; onNavigate?: () => void }) {
  const { me } = useAuth();
  if (!me) return null;
  return (
    <div className="sidebar-surface flex h-full flex-col text-slate-300">
      <div className="flex h-16 items-center gap-3 border-b border-white/[0.07] px-5">
        <BrandMark icon={brandIcon} size="sm" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{me.company?.name ?? 'Platform Admin'}</p>
          <p className="truncate text-xs text-slate-400">{me.context === 'RESELLER' ? 'Partner portal' : me.company ? 'Real Estate Management' : 'Super Admin panel'}</p>
        </div>
      </div>
      <nav className="scroll-dark flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
        {sections.map((section, i) => (
          <div key={section.title ?? i}>
            {section.title && <p className="px-2.5 pb-1.5 text-[0.7rem] font-semibold uppercase tracking-wider text-slate-400">{section.title}</p>}
            <div className="space-y-px">
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'group flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-sm font-medium text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white',
                      isActive && 'bg-white/[0.08] text-white hover:bg-white/[0.08]',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className={cn('size-4 shrink-0', isActive ? 'text-blue-400' : 'text-slate-400 group-hover:text-slate-200')} />
                      <span className="truncate">{item.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/[0.07] px-5 py-4">
        <div className="flex items-center gap-3">
          <Avatar name={me.user.fullName} className="size-8 bg-slate-700 text-slate-100" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{me.user.fullName}</p>
            <p className="truncate text-xs text-slate-300">{roleLabel(me)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

const THEMES: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

function ThemePicker() {
  const [theme, setTheme] = useTheme();
  return (
    <div className="border-b border-border px-4 py-3">
      <p className="mb-2 text-xs font-medium text-slate-600">Appearance</p>
      <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-0.5" role="radiogroup" aria-label="Appearance">
        {THEMES.map((t) => (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={theme === t.value}
            onClick={() => setTheme(t.value)}
            className={cn(
              'flex items-center justify-center gap-1 rounded px-1.5 py-1 text-xs font-medium transition',
              theme === t.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            <t.icon className="size-3.5" /> {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Quick light ↔ dark switch in the top bar. */
function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const dark = theme === 'dark' || (theme === 'system' && document.documentElement.classList.contains('dark'));
  return (
    <Button variant="ghost" size="icon" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

function UserMenu() {
  const { me, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  if (!me) return null;
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-slate-100"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Avatar name={me.user.fullName} className="size-7 text-[0.7rem]" />
        <span className="hidden max-w-40 truncate text-sm font-medium text-slate-800 sm:block">{me.user.fullName}</span>
        <ChevronDown className="size-3.5 text-slate-400" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1.5 w-60 overflow-hidden rounded-lg border border-border bg-white shadow-lift">
          <div className="border-b border-border px-4 py-3">
            <p className="truncate text-sm font-medium">{me.user.fullName}</p>
            <p className="truncate text-xs text-muted-foreground">{me.user.email}</p>
            <p className="mt-1 text-xs text-slate-500">{roleLabel(me)}</p>
          </div>
          <ThemePicker />
          <button type="button" role="menuitem" onClick={signOut} className="flex w-full items-center gap-2 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50">
            <LogOut className="size-4 text-slate-400" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** Sidebar + top bar layout shared by the Super Admin and tenant apps. On phones the sidebar becomes a slide-in menu. */
export function AppShell({
  sections,
  topBar,
  brandIcon = Building2,
  search,
  searchPlaceholder,
}: {
  sections: NavSection[];
  topBar?: ReactNode;
  brandIcon?: LucideIcon;
  /** Record search for the Ctrl + K palette (pages are always searchable). */
  search?: (q: string) => Promise<SearchResultDto[]>;
  searchPlaceholder?: string;
}) {
  const { me, can } = useAuth();
  // The phone menu closes itself when a link is tapped (onNavigate).
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  useCommandPaletteShortcut(openPalette);
  const visible = (me ? sections : [])
    .map((s) => ({ ...s, items: s.items.filter((i) => i.anyOf.length === 0 || i.anyOf.some(can)) }))
    .filter((s) => s.items.length > 0);
  const { crumbs, icon: pageIcon } = useBreadcrumb(visible);
  if (!me) return null;
  const readOnly = me.subscription?.access === 'READ_ONLY';

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 lg:block">
        <Sidebar sections={visible} brandIcon={brandIcon} />
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-slate-950/50" onClick={() => setMenuOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 max-w-[85vw] shadow-lift">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close menu"
              className="absolute right-2 top-3.5 z-10 text-slate-400 hover:bg-white/10 hover:text-white"
              onClick={() => setMenuOpen(false)}
            >
              <X />
            </Button>
            <Sidebar sections={visible} brandIcon={brandIcon} onNavigate={() => setMenuOpen(false)} />
          </aside>
        </div>
      )}

      <main className="scroll-thin min-w-0 flex-1 overflow-y-auto">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-white px-4 sm:px-8">
          <Button variant="ghost" size="icon" aria-label="Open menu" className="lg:hidden" onClick={() => setMenuOpen(true)}>
            <Menu />
          </Button>
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
            {crumbs.map((c, i) => (
              <span key={`${c}-${i}`} className="flex min-w-0 items-center gap-1.5">
                {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-slate-300" />}
                <span className={cn('truncate', i === crumbs.length - 1 ? 'font-semibold text-slate-900' : 'text-slate-600')}>{c}</span>
              </span>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={openPalette}
              className="mr-1 hidden h-9 items-center gap-2 rounded-md border border-border bg-slate-50 px-3 text-sm text-slate-500 transition hover:border-slate-300 hover:text-slate-700 md:flex md:w-56 lg:w-64"
              aria-label="Search"
            >
              <Search className="size-4" />
              <span className="flex-1 text-left">Search…</span>
              <kbd className="rounded border border-border bg-white px-1.5 text-[0.65rem] font-medium text-slate-500">{SHORTCUT_LABEL}</kbd>
            </button>
            <Button variant="ghost" size="icon" aria-label="Search" className="md:hidden" onClick={openPalette}>
              <Search />
            </Button>
            <ThemeToggle />
            {topBar}
            <span className="mx-1 hidden h-6 w-px bg-border sm:block" />
            <UserMenu />
          </div>
        </header>
        {readOnly && (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 sm:px-8">
            <StatusBadge status={me.subscription?.status ?? 'EXPIRED'} />
            {me.context === 'RESELLER'
              ? 'Your partner account is suspended. Your data is safe; pay the overdue licence invoice to restore company access.'
              : 'Your subscription is not active. Your data is safe, but changes are turned off until it is renewed.'}
          </div>
        )}
        <div className="mx-auto max-w-[1280px] px-4 py-7 sm:px-8">
          <PageIconContext.Provider value={pageIcon}>
            <Outlet />
          </PageIconContext.Provider>
        </div>
      </main>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} sections={visible} search={search} placeholder={searchPlaceholder} />
    </div>
  );
}
