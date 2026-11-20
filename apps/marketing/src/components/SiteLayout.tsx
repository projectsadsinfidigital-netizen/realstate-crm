import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { Button } from '@rems/ui/components/ui/button';
import { BrandMark } from '@rems/ui/components/layout/BrandMark';
import { useTheme } from '@rems/ui/lib/theme';
import { cn } from '@rems/ui/lib/utils';

/** One-page site: menu items jump to sections of the home page. */
const SECTIONS = [
  { id: 'features', label: 'Features' },
  { id: 'product', label: 'Product' },
  { id: 'roles', label: 'Who it’s for' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'partners', label: 'Partners' },
  { id: 'faq', label: 'FAQ' },
];

/** Which home-page section is on screen (for the menu highlight). */
function useActiveSection(enabled: boolean) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !('IntersectionObserver' in window)) return;
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (hit) setActive(hit.target.id);
      },
      { rootMargin: '-35% 0px -55% 0px', threshold: [0, 0.25, 0.5] },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [enabled]);
  return enabled ? active : null;
}

function ThemeButton() {
  const [theme, setTheme] = useTheme();
  const dark = theme === 'dark' || (theme === 'system' && document.documentElement.classList.contains('dark'));
  return (
    <Button variant="ghost" size="icon" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

export function SiteLayout() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { pathname } = useLocation();
  const onHome = pathname === '/';
  const active = useActiveSection(onHome);
  // On the home page the links scroll; elsewhere they go to the home page section.
  const href = (id: string) => (onHome ? `#${id}` : `/#${id}`);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div className="flex min-h-full flex-col bg-background">
      <header className={cn('sticky top-0 z-40 border-b transition-colors duration-300', scrolled ? 'border-border bg-surface/85 backdrop-blur-md' : 'border-transparent bg-surface')}>
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <Link to="/" className="flex items-center gap-2.5 text-[0.95rem] font-semibold tracking-tight text-slate-900" onClick={() => onHome && window.scrollTo({ top: 0 })}>
            <BrandMark size="sm" /> Real Estate Management
          </Link>
          <nav className="hidden items-center gap-0.5 md:flex" aria-label="Main">
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={href(s.id)}
                className={cn(
                  'rounded-md px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900',
                  active === s.id && 'text-primary hover:text-primary',
                )}
              >
                {s.label}
              </a>
            ))}
          </nav>
          <div className="hidden items-center gap-1 md:flex">
            <ThemeButton />
            <Link to="/login" className="rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:text-slate-900">
              Sign in
            </Link>
            <a href={href('pricing')}>
              <Button size="sm" className="h-9 px-4">
                Get started
              </Button>
            </a>
          </div>
          <div className="flex items-center gap-1 md:hidden">
            <ThemeButton />
            <Button variant="ghost" size="icon" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((o) => !o)}>
              {open ? <X /> : <Menu />}
            </Button>
          </div>
        </div>
        {open && (
          <nav className="flex flex-col gap-1 border-t border-border bg-surface px-5 py-3 md:hidden" aria-label="Mobile">
            {SECTIONS.map((s) => (
              <a key={s.id} href={href(s.id)} onClick={() => setOpen(false)} className="rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                {s.label}
              </a>
            ))}
            <Link to="/login" className="rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Sign in
            </Link>
            <a href={href('pricing')} onClick={() => setOpen(false)}>
              <Button className="mt-1 w-full">Get started</Button>
            </a>
          </nav>
        )}
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-border bg-surface">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <span className="flex items-center gap-2 font-semibold text-slate-900">
              <BrandMark size="sm" /> Real Estate Management
            </span>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-slate-600">Projects, inventory, bookings, EMIs, brokers and reports for real estate developers.</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Product</p>
            <ul className="mt-3 space-y-2 text-sm">
              {SECTIONS.slice(0, 4).map((s) => (
                <li key={s.id}>
                  <a href={href(s.id)} className="text-slate-600 hover:text-slate-900">
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Account</p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <a href={href('pricing')} className="text-slate-600 hover:text-slate-900">
                  Start free trial
                </a>
              </li>
              <li>
                <Link to="/login" className="text-slate-600 hover:text-slate-900">
                  Sign in to your company
                </Link>
              </li>
              <li>
                <a href={href('faq')} className="text-slate-600 hover:text-slate-900">
                  FAQ
                </a>
              </li>
            </ul>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Company</p>
            <ul className="mt-3 space-y-2 text-sm">
              {(
                [
                  ['/contact', 'Contact us'],
                  ['/partners', 'Partner programme'],
                  ['/terms', 'Terms of Service'],
                  ['/privacy', 'Privacy Policy'],
                ] as const
              ).map(([to, label]) => (
                <li key={to}>
                  <Link to={to} className="text-slate-600 hover:text-slate-900">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="border-t border-border">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 text-xs text-slate-500">
            <p>© {new Date().getFullYear()} Real Estate Management. All rights reserved.</p>
            <p className="flex gap-4">
              <Link to="/terms" className="hover:text-slate-900">
                Terms
              </Link>
              <Link to="/privacy" className="hover:text-slate-900">
                Privacy
              </Link>
              <Link to="/contact" className="hover:text-slate-900">
                Contact
              </Link>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
