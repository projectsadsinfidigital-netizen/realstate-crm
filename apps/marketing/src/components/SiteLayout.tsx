import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { Button } from '@rems/ui/components/ui/button';
import { BrandMark } from '@rems/ui/components/layout/BrandMark';
import { cn } from '@rems/ui/lib/utils';

const LINKS = [
  { to: '/', label: 'Home' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/login', label: 'Sign in' },
];

export function SiteLayout() {
  const [open, setOpen] = useState(false);
  const link = ({ isActive }: { isActive: boolean }) =>
    cn('rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:text-foreground', isActive && 'text-primary');
  return (
    <div className="flex min-h-full flex-col bg-background">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <Link to="/" className="flex items-center gap-2.5 text-[0.95rem] font-semibold tracking-tight">
            <BrandMark size="sm" /> Real Estate Management
          </Link>
          <nav className="hidden items-center gap-1 sm:flex">
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} end className={link}>
                {l.label}
              </NavLink>
            ))}
            <Link to="/pricing" className="ml-2">
              <Button size="sm" className="h-9 px-4">
                Get started
              </Button>
            </Link>
          </nav>
          <Button variant="ghost" size="icon" className="sm:hidden" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((o) => !o)}>
            {open ? <X /> : <Menu />}
          </Button>
        </div>
        {open && (
          <nav className="flex flex-col gap-1 border-t border-border/60 px-5 py-3 sm:hidden">
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} end className={link} onClick={() => setOpen(false)}>
                {l.label}
              </NavLink>
            ))}
            <Link to="/pricing" onClick={() => setOpen(false)}>
              <Button className="mt-1 w-full">Get started</Button>
            </Link>
          </nav>
        )}
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-border/60 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 text-sm text-muted-foreground">
          <span className="flex items-center gap-2">
            <BrandMark size="sm" className="size-6 rounded-md [&_svg]:size-3" /> © {new Date().getFullYear()} Real Estate Management
          </span>
          <span>Projects · Properties · Bookings · Payments · Brokers</span>
        </div>
      </footer>
    </div>
  );
}
