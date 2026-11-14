import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronDown, CircleHelp, Lock, LogOut, Menu, RotateCcw, Search, X } from 'lucide-react';
import { LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { homePath, useAuth } from '@/auth/AuthContext';
import { usePlan } from '@/auth/PlanContext';
import { useApi, useDebounced } from '@/hooks/useApi';
import { cn, formatDate, formatDateTime } from '@/lib/format';
import { Avatar } from '@/components/ui/Card';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { navFor, ROLE_LABEL } from './nav';

function Logo({ compact }: { compact?: boolean }) {
  const { session } = useAuth();
  return (
    <Link to={session ? homePath(session.user.role) : '/'} className="flex items-center gap-2.5" aria-label="EstatePro dashboard">
      <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#12305a" />
        <path d="M8 23V14l8-6 8 6v9h-5v-6h-6v6z" fill="none" stroke="#34D399" strokeWidth="2.2" strokeLinejoin="round" />
      </svg>
      {!compact && (
        <span className="text-[17px] font-bold tracking-tight text-white">
          Estate<span className="text-emerald-400">Pro</span>
        </span>
      )}
    </Link>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { session } = useAuth();
  const { info, has } = usePlan();
  if (!session) return null;
  const groups = navFor(session.user.role);
  const isAdmin = session.user.role === 'SUPER_ADMIN';
  return (
    <div className="flex h-full flex-col bg-navy-900 text-navy-200">
      <div className="flex h-16 flex-col justify-center px-5">
        <Logo />
      </div>
      {session.tenant.name && <p className="-mt-2 mb-2 truncate px-5 text-[11px] font-medium text-navy-200/70" title={session.tenant.name}>{session.tenant.name}</p>}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pt-2 pb-6" aria-label="Main">
        {groups.map((g, i) => (
          <div key={i}>
            {g.title && <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-navy-200/60 uppercase">{g.title}</p>}
            <ul className="space-y-0.5">
              {g.items.map((it) => (
                <li key={it.to}>
                  <NavLink
                    to={it.to}
                    end={it.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition',
                        isActive ? 'bg-navy-700 text-white shadow-inner' : 'text-navy-200 hover:bg-navy-800 hover:text-white',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <it.icon className={cn('size-[18px] shrink-0', isActive ? 'text-emerald-400' : 'text-navy-200/70')} aria-hidden />
                        <span className="flex-1">{it.label}</span>
                        {it.feature && !has(it.feature) && <Lock className="size-3.5 text-navy-200/50" aria-label="Not in your plan" />}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-4 text-[11px] text-navy-200/60">
        {info && isAdmin && (
          <Link to="/billing" onClick={onNavigate} className="mb-2 flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-xs text-navy-200 hover:bg-white/10">
            <span>
              <span className="block font-semibold text-white">{info.plan.name} plan</span>
              <span className="block text-[11px] text-navy-200/70">
                {info.subscription.status === 'CANCELLED' ? 'Ended' : info.subscription.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {formatDate(info.subscription.currentPeriodEnd)}
              </span>
            </span>
            {info.plan.id !== 'ENTERPRISE' && <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">Upgrade</span>}
          </Link>
        )}
        Prototype build · data stored in this browser
      </div>
    </div>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const term = useDebounced(q, 200);
  const nav = useNavigate();
  const { data } = useApi(() => (term.length >= 2 ? api.system.globalSearch(term) : Promise.resolve([])), [term]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={box} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input
        type="search"
        aria-label="Search everything"
        placeholder="Search plots, customers, brokers, bookings…"
        className="input h-9 border-transparent bg-slate-100 pl-9 focus:bg-white"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && term.length >= 2 && (
        <div className="absolute top-11 right-0 left-0 z-40 max-h-96 overflow-y-auto rounded-xl border border-line bg-white py-1 shadow-pop">
          {!data?.length ? (
            <p className="px-4 py-3 text-sm text-ink-3">No matches for “{term}”.</p>
          ) : (
            data.map((r) => (
              <button
                key={r.to + r.label}
                type="button"
                className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50"
                onClick={() => {
                  setOpen(false);
                  setQ('');
                  nav(r.to);
                }}
              >
                <span className="w-20 shrink-0 text-[11px] font-semibold text-ink-3 uppercase">{r.type}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink">{r.label}</span>
                  <span className="block truncate text-xs text-ink-3">{r.sub}</span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const { data } = useApi(() => api.system.listNotifications(), []);
  const unread = data?.filter((n) => !n.read).length ?? 0;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        className="relative inline-flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-slate-100"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[min(380px,calc(100vw-2rem))] rounded-xl border border-line bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button type="button" className="text-xs font-medium text-navy-700 hover:underline" onClick={() => api.system.markNotificationsRead()}>
                Mark all as read
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {!data?.length && <li className="px-4 py-6 text-center text-sm text-ink-3">You are all caught up.</li>}
            {data?.slice(0, 15).map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className={cn('flex w-full gap-3 border-b border-line px-4 py-3 text-left last:border-0 hover:bg-slate-50', !n.read && 'bg-navy-50/40')}
                  onClick={() => {
                    api.system.markNotificationsRead([n.id]);
                    setOpen(false);
                    if (n.link) nav(n.link);
                  }}
                >
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-emerald-500')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{n.title}</span>
                    <span className="block text-xs text-ink-2">{n.body}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-3">{formatDateTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ProfileMenu() {
  const { session, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const nav = useNavigate();
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  if (!session) return null;
  const { user, broker } = session;
  return (
    <div ref={box} className="relative">
      <button type="button" className="flex items-center gap-2 rounded-lg py-1 pr-2 pl-1 hover:bg-slate-100" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Avatar name={user.name} size="sm" />
        <span className="hidden text-left sm:block">
          <span className="block text-[13px] leading-4 font-semibold text-ink">{user.name}</span>
          <span className="block text-[11px] text-ink-3">{broker && user.role === 'BROKER' ? `${broker.level} · ${LEVEL_LABELS[broker.level]}` : ROLE_LABEL[user.role]}</span>
        </span>
        <ChevronDown className="size-4 text-ink-3" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-60 rounded-xl border border-line bg-white py-1 shadow-pop">
          <div className="border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs text-ink-3">{user.email}</p>
            <p className="mt-1 truncate text-xs font-medium text-navy-700">{session.tenant.name}</p>
          </div>
          {broker && (
            <Link role="menuitem" to={`/brokers/${broker.id}`} className="block px-4 py-2 text-sm hover:bg-slate-50" onClick={() => setOpen(false)}>
              My profile
            </Link>
          )}
          {user.role === 'SUPER_ADMIN' && session.tenant.isDemo && (
            <button role="menuitem" type="button" className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setConfirmReset(true)}>
              <RotateCcw className="size-4 text-ink-3" aria-hidden /> Reset demo data
            </button>
          )}
          <button
            role="menuitem"
            type="button"
            className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-red-700 hover:bg-red-50"
            onClick={() => {
              logout();
              nav('/login');
            }}
          >
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </div>
      )}
      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset demo data?"
        tone="danger"
        confirmLabel="Reset data"
        message="All changes made in this browser will be discarded and the original sample data restored. You will be signed out."
        onConfirm={async () => {
          await api.system.resetDemoData();
          toast.success('Demo data restored');
          logout();
          nav('/login');
        }}
      />
    </div>
  );
}

function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label="Help" className="inline-flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-slate-100" onClick={() => setOpen(true)}>
        <CircleHelp className="size-[18px]" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="How EstatePro works" size="md">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-2">
          <li>Capture every enquiry as a <b>lead</b>, schedule <b>follow-ups</b> and <b>site visits</b>, and move it along the pipeline. Converting a lead creates the customer.</li>
          <li>Register the <b>customer</b> (duplicate mobile numbers are blocked) and verify their KYC.</li>
          <li>Create a <b>booking</b> on an available plot – the plot is held immediately so it cannot be double-booked.</li>
          <li>An admin <b>approves</b> the booking.</li>
          <li>Record each <b>payment</b>. It stays “Pending” until an admin verifies it – unverified payments never earn commission.</li>
          <li>On verification the <b>commission engine</b> applies the active, versioned rules: direct commission to the selling broker and optional upline commission.</li>
          <li>Admin approves and pays commission from the <b>ledger</b>. Refunds and cancellations post reversal entries instead of editing history.</li>
          <li>Sales roll up the <b>hierarchy</b> and the <b>promotion engine</b> promotes automatically or requests approval, as configured.</li>
        </ol>
        <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-ink-3">Prototype: all data lives in this browser. Use “Reset demo data” in the profile menu to start over.</p>
      </Modal>
    </>
  );
}

function SubscriptionBanner() {
  const { info } = usePlan();
  const { session } = useAuth();
  if (!info || session?.user.role !== 'SUPER_ADMIN') return null;
  const s = info.subscription;
  if (s.status === 'ACTIVE' && !s.cancelAtPeriodEnd) return null;
  const tone = s.status === 'CANCELLED' || s.status === 'PAST_DUE' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900';
  const msg =
    s.status === 'CANCELLED'
      ? 'Your subscription has ended. Reactivate to keep adding leads, bookings and payments.'
      : s.status === 'PAST_DUE'
        ? 'Your last invoice is unpaid. Pay it to avoid interruption.'
        : s.status === 'TRIAL'
          ? `Free trial – ends ${formatDate(s.trialEndsAt ?? s.currentPeriodEnd)}. Choose a plan to continue without interruption.`
          : `Your ${info.plan.name} plan is set to end on ${formatDate(s.currentPeriodEnd)}.`;
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm sm:px-6 lg:px-8', tone)}>
      <span>{msg}</span>
      <Link to="/billing" className="font-semibold underline underline-offset-2">
        Manage plan
      </Link>
    </div>
  );
}

export function AppLayout() {
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  useEffect(() => setDrawer(false), [loc.pathname]);
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">
        <Sidebar />
      </aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-navy-950/50" onClick={() => setDrawer(false)} aria-hidden />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw]">
            <Sidebar onNavigate={() => setDrawer(false)} />
            <button type="button" aria-label="Close menu" className="absolute top-4 -right-11 rounded-lg bg-white p-2" onClick={() => setDrawer(false)}>
              <X className="size-4" />
            </button>
          </div>
        </div>
      )}
      <div className="min-w-0 [overflow-x:clip] lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
          <button type="button" aria-label="Open menu" className="inline-flex size-9 items-center justify-center rounded-lg hover:bg-slate-100 lg:hidden" onClick={() => setDrawer(true)}>
            <Menu className="size-5" />
          </button>
          <div className="flex-1">
            <GlobalSearch />
          </div>
          <div className="flex items-center gap-1">
            <Notifications />
            <HelpButton />
            <div className="mx-1 h-6 w-px bg-line" aria-hidden />
            <ProfileMenu />
          </div>
        </header>
        <SubscriptionBanner />
        <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
