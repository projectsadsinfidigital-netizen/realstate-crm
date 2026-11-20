import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { PartnerPlanCards } from './PartnersPage';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  BellRing,
  Building2,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  FileLock2,
  Globe,
  HandCoins,
  History,
  KeyRound,
  LandPlot,
  Layers,
  Receipt,
  ShieldCheck,
  UserCog,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { BillingCycle, PublicPricing } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { CycleToggle, PlanCards } from '@rems/ui/features/PlanCards';
import { cn } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

// ------------------------------------------------------------------ motion helpers

/** Adds .is-visible to every .reveal element once it scrolls into view. */
function useReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>('.reveal:not(.is-visible)')];
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible');
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  });
}

const delay = (ms: number) => ({ '--reveal-delay': `${ms}ms` }) as CSSProperties;

/** Counts from 0 to `to` once, ~1.2 s. */
function useCountUp(to: number) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setN(to);
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 1200);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return n;
}

// ------------------------------------------------------------------ content

const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: LandPlot, title: 'Plot maps', text: 'Every layout as a colour-coded site plan. See what is available, booked or sold at a glance.' },
  { icon: Building2, title: 'Towers & flats', text: 'Buildings floor by floor. Create a whole tower of units – 101, 102 … – in one step.' },
  { icon: ClipboardList, title: 'Bookings', text: 'No double bookings. Confirmations, allotment letters, cancellations and refunds with approval.' },
  { icon: Wallet, title: 'Payments & receipts', text: 'PDF receipts and customer statements. Money only counts once it is verified.' },
  { icon: BellRing, title: 'EMI reminders', text: 'Instalment schedules with automatic reminders before and after the due date.' },
  { icon: HandCoins, title: 'Brokers & commission', text: 'Broker network, levels and commission on money actually collected – with approvals and payouts.' },
  { icon: Receipt, title: 'Expenses', text: 'Record project and office costs with receipts. Wrong entries are voided, never deleted.' },
  { icon: BarChart3, title: 'Reports', text: 'Sales, collections, dues by age, inventory, brokers and project cash – exportable to Excel.' },
];

const ROLES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: KeyRound, title: 'Owner', text: 'Full control of the company workspace, plan and team. Decides what each admin may do.' },
  { icon: UserCog, title: 'Admins & staff', text: 'Managers, accountants and assistants work with exactly the permissions the owner gives them.' },
  { icon: Users, title: 'Brokers', text: 'See only the projects assigned to them, their own bookings and their commission.' },
  { icon: UserRound, title: 'Customers', text: 'Optional portal: their own bookings, payment schedule, receipts and statement.' },
];

const STEPS = [
  { title: 'Choose a plan', text: 'Monthly or annual. Start with a free trial.' },
  { title: 'Get your workspace', text: 'Your company gets its own private web address straight away.' },
  { title: 'Add projects & team', text: 'Create projects and units, invite admins and brokers, and start selling.' },
];

const SECURITY: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Globe, title: 'Private workspace', text: 'Each company has its own address and its data is kept strictly separate – enforced in the database itself.' },
  { icon: ShieldCheck, title: 'Role-based access', text: 'Every screen and every action is checked against the user’s permissions on the server.' },
  { icon: History, title: 'Audit log', text: 'Important changes – prices, payments, limits, ownership – are recorded with who and when.' },
  { icon: FileLock2, title: 'Private documents', text: 'KYC and agreements are stored privately and opened only through short-lived links.' },
];

// ------------------------------------------------------------------ hero preview

type Status = 'AVAILABLE' | 'RESERVED' | 'BOOKED' | 'SOLD';
const TILE: Record<Status, string> = {
  AVAILABLE: 'bg-emerald-400/15 border-emerald-400/40 text-emerald-200',
  RESERVED: 'bg-amber-400/15 border-amber-400/40 text-amber-200',
  BOOKED: 'bg-blue-400/20 border-blue-400/50 text-blue-100',
  SOLD: 'bg-white/85 border-white text-slate-900',
};
const START: Status[] = [
  'SOLD', 'BOOKED', 'AVAILABLE', 'AVAILABLE', 'SOLD', 'RESERVED',
  'AVAILABLE', 'BOOKED', 'SOLD', 'AVAILABLE', 'AVAILABLE', 'BOOKED',
  'AVAILABLE', 'SOLD', 'AVAILABLE', 'RESERVED', 'AVAILABLE', 'AVAILABLE',
];
const NEXT: Record<Status, Status> = { AVAILABLE: 'RESERVED', RESERVED: 'BOOKED', BOOKED: 'SOLD', SOLD: 'SOLD' };

function HeroPreview() {
  const [tiles, setTiles] = useState(START);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => {
      setTiles((prev) => {
        const open = prev.map((s, i) => (s !== 'SOLD' ? i : -1)).filter((i) => i >= 0);
        if (open.length <= 4) return START; // loop the demo
        const i = open[Math.floor(Math.random() * open.length)]!;
        return prev.map((s, j) => (j === i ? NEXT[s] : s));
      });
    }, 1400);
    return () => clearInterval(t);
  }, []);
  const sold = tiles.filter((s) => s === 'SOLD').length;
  const booked = tiles.filter((s) => s === 'BOOKED' || s === 'RESERVED').length;
  const collected = useCountUp(42);
  const bars = [38, 52, 46, 61, 58, 72, 66, 84];

  return (
    <div className="animate-float relative">
      <div className="absolute -inset-6 rounded-[2rem] bg-blue-500/20 blur-3xl" aria-hidden />
      <div className="relative overflow-hidden rounded-2xl border border-white/15 bg-slate-900/70 shadow-2xl shadow-black/40 backdrop-blur" aria-label="Product preview" role="img">
        <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-red-400/80" />
          <span className="size-2.5 rounded-full bg-amber-400/80" />
          <span className="size-2.5 rounded-full bg-emerald-400/80" />
          <span className="ml-3 truncate rounded bg-white/5 px-2 py-0.5 font-mono text-[0.65rem] text-slate-400">yourcompany.realestate · Phase A</span>
        </div>
        <div className="grid gap-3 p-4 sm:grid-cols-[1.35fr_1fr]">
          <div>
            <div className="mb-2 flex items-center justify-between text-[0.7rem] text-slate-400">
              <span className="font-semibold uppercase tracking-wider">Plot map</span>
              <span>
                {sold} sold · {booked} booked
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {tiles.map((s, i) => (
                <div key={i} className={cn('tile flex h-9 items-center justify-center rounded-md border text-[0.68rem] font-semibold', TILE[s])}>
                  {i + 1}
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[0.62rem] text-slate-400">
              {(['AVAILABLE', 'RESERVED', 'BOOKED', 'SOLD'] as const).map((s) => (
                <span key={s} className="flex items-center gap-1">
                  <span className={cn('size-2 rounded-sm border', TILE[s])} />
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </span>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <div className="rounded-xl border border-white/10 bg-white/5 p-3">
              <p className="text-[0.65rem] font-medium uppercase tracking-wider text-slate-400">Collected this month</p>
              <p className="mt-1 text-xl font-semibold text-white tabular">₹{collected}.5 L</p>
              <div className="mt-2 flex h-12 items-end gap-1">
                {bars.map((h, i) => (
                  <div key={i} className="animate-grow flex-1 rounded-t-sm bg-blue-400/80" style={{ height: `${h}%`, animationDelay: `${300 + i * 90}ms` }} />
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 p-3">
              <span className="animate-ping-soft flex size-7 shrink-0 items-center justify-center rounded-full bg-blue-500/20 text-blue-300">
                <BellRing className="size-3.5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[0.72rem] font-medium text-white">EMI reminder sent</p>
                <p className="truncate text-[0.62rem] text-slate-400">Plot 14 · due in 3 days</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <p className="mt-3 text-center text-[0.7rem] text-slate-400">Illustrative preview</p>
    </div>
  );
}

// ------------------------------------------------------------------ small building blocks

function SectionHead({ eyebrow, title, text }: { eyebrow: string; title: string; text?: string }) {
  return (
    <div className="reveal mx-auto max-w-2xl text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">{title}</h2>
      {text && <p className="mt-4 text-[0.98rem] leading-relaxed text-slate-600">{text}</p>}
    </div>
  );
}

function Showcase({ flip, eyebrow, title, points, children }: { flip?: boolean; eyebrow: string; title: string; points: string[]; children: ReactNode }) {
  return (
    <div className={cn('grid items-center gap-10 lg:grid-cols-2 lg:gap-16', flip && 'lg:[&>*:first-child]:order-2')}>
      <div className="reveal">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{eyebrow}</p>
        <h3 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">{title}</h3>
        <ul className="mt-6 space-y-3">
          {points.map((p) => (
            <li key={p} className="flex items-start gap-3 text-[0.95rem] text-slate-700">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-500" /> {p}
            </li>
          ))}
        </ul>
      </div>
      <div className="reveal" style={delay(120)}>
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-lift">{children}</div>
      </div>
    </div>
  );
}

/** Mini tower view for the showcase. */
function TowerMock() {
  const floors = [
    ['SOLD', 'SOLD', 'BOOKED', 'AVAILABLE'],
    ['SOLD', 'AVAILABLE', 'AVAILABLE', 'RESERVED'],
    ['BOOKED', 'SOLD', 'AVAILABLE', 'AVAILABLE'],
    ['AVAILABLE', 'AVAILABLE', 'SOLD', 'AVAILABLE'],
  ] as const;
  const c: Record<string, string> = {
    SOLD: 'bg-slate-700 border-slate-700 text-white',
    BOOKED: 'bg-blue-50 border-blue-300 text-blue-900',
    RESERVED: 'bg-amber-50 border-amber-300 text-amber-900',
    AVAILABLE: 'bg-emerald-50 border-emerald-300 text-emerald-900',
  };
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold text-slate-900">Tower A</p>
        <span className="text-xs text-slate-500">Ground + 4 · 16 units</span>
      </div>
      <div className="space-y-1.5">
        {floors.map((row, fi) => (
          <div key={fi} className="flex gap-1.5">
            <span className="flex w-16 shrink-0 items-center rounded-md bg-slate-100 px-2 text-[0.7rem] font-medium text-slate-600">Floor {4 - fi}</span>
            {row.map((s, ui) => (
              <span key={ui} className={cn('flex h-10 flex-1 items-center justify-center rounded-md border text-xs font-semibold', c[s])}>
                {4 - fi}0{ui + 1}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function EmiMock() {
  const rows = [
    { n: 'EMI 1', d: '05 Oct', a: '₹1,25,000', s: 'Paid', tone: 'bg-emerald-50 text-emerald-700' },
    { n: 'EMI 2', d: '05 Nov', a: '₹1,25,000', s: 'Paid', tone: 'bg-emerald-50 text-emerald-700' },
    { n: 'EMI 3', d: '05 Dec', a: '₹1,25,000', s: 'Reminder sent', tone: 'bg-blue-50 text-blue-700' },
    { n: 'EMI 4', d: '05 Jan', a: '₹1,25,000', s: 'Upcoming', tone: 'bg-slate-100 text-slate-600' },
  ];
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold text-slate-900">Payment schedule</p>
        <span className="text-xs text-slate-500">Booking BK-0012</span>
      </div>
      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {rows.map((r) => (
          <div key={r.n} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
            <span className="font-medium text-slate-800">{r.n}</span>
            <span className="text-slate-500">{r.d}</span>
            <span className="tabular text-slate-800">{r.a}</span>
            <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium', r.tone)}>{r.s}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
        <div className="animate-draw h-full w-1/2 rounded-full bg-emerald-500" />
      </div>
      <p className="mt-1.5 text-xs text-slate-500">50% collected · statement ready as PDF and Excel</p>
    </div>
  );
}

function ReportMock() {
  const bars = [30, 44, 38, 56, 50, 68, 62, 78, 70, 88, 80, 96];
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold text-slate-900">Collections by month</p>
        <span className="text-xs text-slate-500">Last 12 months</span>
      </div>
      <div className="flex h-40 items-end gap-1.5 border-b border-slate-200">
        {bars.map((h, i) => (
          <div key={i} className="animate-grow flex-1 rounded-t-[4px] bg-blue-600" style={{ height: `${h}%`, animationDelay: `${i * 70}ms` }} />
        ))}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          ['Sales', 'Bookings'],
          ['Dues', 'By age'],
          ['Cash', 'In vs out'],
        ].map(([a, b]) => (
          <div key={a} className="rounded-lg bg-slate-50 px-2 py-2">
            <p className="text-sm font-semibold text-slate-900">{a}</p>
            <p className="text-xs text-slate-500">{b}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="reveal rounded-xl border border-border bg-surface">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left" aria-expanded={open}>
        <span className="font-medium text-slate-900">{q}</span>
        <ChevronDown className={cn('size-5 shrink-0 text-slate-500 transition-transform duration-300', open && 'rotate-180')} />
      </button>
      <div className={cn('grid transition-all duration-300', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
        <div className="overflow-hidden">
          <p className="px-5 pb-5 text-[0.95rem] leading-relaxed text-slate-600">{children}</p>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ page

export function HomePage() {
  useReveal();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const pricing = useQuery({ queryKey: ['pricing'], queryFn: () => api.get<PublicPricing>('/plans') });
  const trialDays = pricing.data?.trialDays ?? 0;

  // Arriving from another page with /#pricing etc.
  useEffect(() => {
    if (hash) setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 50);
  }, [hash]);

  return (
    <>
      {/* ---------------------------------------------------------- hero */}
      <section className="brand-gradient relative overflow-hidden text-white">
        <div className="animate-glow pointer-events-none absolute -left-40 top-20 size-[28rem] rounded-full bg-blue-600/25 blur-3xl" aria-hidden />
        <div className="animate-glow pointer-events-none absolute -right-32 -top-24 size-[24rem] rounded-full bg-indigo-500/20 blur-3xl [animation-delay:-6s]" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-5 pb-24 pt-16 sm:pt-24 lg:grid-cols-[1.05fr_1fr]">
          <div className="text-center lg:text-left">
            <p className="reveal inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-slate-100">
              <span className="size-1.5 rounded-full bg-emerald-400" /> Real estate management software for developers
            </p>
            <h1 className="reveal mt-6 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.6rem]" style={delay(80)}>
              Sell plots and flats.
              <br />
              <span className="bg-gradient-to-r from-blue-300 via-sky-300 to-emerald-300 bg-clip-text text-transparent">Track every rupee.</span>
            </h1>
            <p className="reveal mx-auto mt-6 max-w-xl text-lg leading-relaxed text-slate-200/90 lg:mx-0" style={delay(160)}>
              Projects, inventory, bookings, EMIs, brokers and reports – in one private workspace for your company.
            </p>
            <div className="reveal mt-9 flex flex-wrap justify-center gap-3 lg:justify-start" style={delay(240)}>
              <a href="#pricing">
                <Button size="lg" className="bg-white text-slate-900 shadow-lg shadow-black/20 hover:bg-slate-100">
                  {trialDays > 0 ? `Start ${trialDays}-day free trial` : 'See plans'} <ArrowRight />
                </Button>
              </a>
              <a href="#product">
                <Button size="lg" variant="outline" className="border-white/25 bg-white/5 text-white hover:border-white/40 hover:bg-white/10 hover:text-white">
                  See how it works
                </Button>
              </a>
            </div>
            <ul className="reveal mt-9 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-slate-200/80 lg:justify-start" style={delay(320)}>
              {['Your own web address', 'Role-based access', 'GST invoices'].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-4 text-emerald-400" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="reveal" style={delay(200)}>
            <HeroPreview />
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- module strip */}
      <div className="overflow-hidden border-b border-border bg-surface py-4" aria-label="Modules">
        <div className="animate-marquee flex w-max gap-10 pr-10">
          {[...FEATURES, ...FEATURES].map((f, i) => (
            <span key={i} className="flex items-center gap-2 whitespace-nowrap text-sm font-medium text-slate-500">
              <f.icon className="size-4 text-primary" /> {f.title}
            </span>
          ))}
        </div>
      </div>

      {/* ---------------------------------------------------------- features */}
      <section id="features" className="mx-auto max-w-6xl px-5 py-24">
        <SectionHead
          eyebrow="Everything in one place"
          title="Built for the way real estate is sold"
          text="From the first site visit to the final receipt, your whole team works from the same live information."
        />
        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f, i) => (
            <div
              key={f.title}
              className="reveal group rounded-2xl border border-border bg-surface p-6 shadow-card transition duration-300 hover:-translate-y-1 hover:border-blue-300 hover:shadow-lift"
              style={delay((i % 4) * 80)}
            >
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary transition group-hover:scale-110">
                <f.icon className="size-5" />
              </span>
              <p className="mt-5 font-semibold tracking-tight text-slate-900">{f.title}</p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ---------------------------------------------------------- product */}
      <section id="product" className="border-y border-border bg-muted/40">
        <div className="mx-auto max-w-6xl space-y-24 px-5 py-24">
          <SectionHead eyebrow="See it in action" title="Clear screens for everyday work" />
          <Showcase
            eyebrow="Inventory"
            title="Every unit, floor by floor"
            points={['Towers and blocks with floors and basements', 'Create all units of a floor range in one go', 'Book an available unit straight from the map']}
          >
            <TowerMock />
          </Showcase>
          <Showcase
            flip
            eyebrow="Collections"
            title="EMIs that remind themselves"
            points={['Payment schedules for every booking', 'Automatic reminders before and after due dates', 'Receipts and customer statements as PDF or Excel']}
          >
            <EmiMock />
          </Showcase>
          <Showcase
            eyebrow="Reports"
            title="Know where the money is"
            points={['Sales, collections and dues by age', 'Broker performance and commission', 'Project cash: money in versus expenses']}
          >
            <ReportMock />
          </Showcase>
        </div>
      </section>

      {/* ---------------------------------------------------------- roles */}
      <section id="roles" className="mx-auto max-w-6xl px-5 py-24">
        <SectionHead eyebrow="For the whole team" title="Everyone sees exactly what they need" />
        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {ROLES.map((r, i) => (
            <div key={r.title} className="reveal rounded-2xl border border-border bg-surface p-6" style={delay(i * 80)}>
              <span className="flex size-10 items-center justify-center rounded-full bg-slate-900 text-white">
                <r.icon className="size-5" />
              </span>
              <p className="mt-5 font-semibold text-slate-900">{r.title}</p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{r.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ---------------------------------------------------------- how it works */}
      <section className="border-y border-border bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-24">
          <SectionHead eyebrow="Get started" title="Up and running in three steps" />
          <div className="reveal relative mt-14 grid gap-10 sm:grid-cols-3">
            <div className="absolute left-[16%] right-[16%] top-6 hidden h-0.5 bg-slate-200 sm:block" aria-hidden>
              <div className="animate-draw h-full bg-blue-600" />
            </div>
            {STEPS.map((s, i) => (
              <div key={s.title} className="relative text-center">
                <span className="relative mx-auto flex size-12 items-center justify-center rounded-full bg-blue-600 text-base font-semibold text-white ring-8 ring-surface">
                  {i + 1}
                </span>
                <p className="mt-5 font-semibold text-slate-900">{s.title}</p>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-slate-600">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- pricing */}
      <section id="pricing" className="mx-auto max-w-6xl px-5 py-24">
        <SectionHead
          eyebrow="Pricing"
          title="Simple plans that grow with you"
          text={trialDays > 0 ? `Every plan starts with a ${trialDays}-day free trial. Pay monthly, or annually and save.` : 'Pay monthly, or annually and save.'}
        />
        <div className="reveal mt-8 flex justify-center">
          <CycleToggle value={cycle} onChange={setCycle} />
        </div>
        <div className="reveal mt-10" style={delay(100)}>
          {pricing.isLoading ? (
            <div className="grid gap-4 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-96 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : pricing.data ? (
            <PlanCards
              pricing={pricing.data}
              cycle={cycle}
              actionLabel={(p) => `Start with ${p.name}`}
              onChoose={(p) => navigate(`/pricing?plan=${p.code}&cycle=${cycle}`)}
            />
          ) : (
            <p className="text-center text-sm text-slate-600">
              Plans could not be loaded. <Link to="/pricing" className="text-primary hover:underline">Open the pricing page</Link>.
            </p>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------------- security */}
      <section id="security" className="brand-gradient relative overflow-hidden text-white">
        <div className="mx-auto max-w-6xl px-5 py-24">
          <div className="reveal mx-auto max-w-2xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-300">Security</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Your data stays yours</h2>
          </div>
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {SECURITY.map((s, i) => (
              <div key={s.title} className="reveal rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur" style={delay(i * 80)}>
                <s.icon className="size-6 text-blue-300" />
                <p className="mt-4 font-semibold">{s.title}</p>
                <p className="mt-2 text-sm leading-relaxed text-slate-300">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- partners */}
      <section id="partners" className="border-y border-border bg-muted/40">
        <div className="mx-auto max-w-6xl px-5 py-24">
          <SectionHead
            eyebrow="Partner with us"
            title="Sell it under your own brand"
            text="IT firms, consultants and channel partners: one licence covers many builder companies. You set your price and keep the margin."
          />
          <div className="reveal mt-12">
            <PartnerPlanCards annual={false} />
          </div>
          <div className="mt-10 text-center">
            <Link to="/partners">
              <Button size="lg">
                Become a partner <ArrowRight />
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-5 py-24">
        <SectionHead eyebrow="FAQ" title="Questions, answered" />
        <div className="mt-12 space-y-3">
          <Faq q="Is there a free trial?">
            {trialDays > 0 ? `Yes – every plan starts with a ${trialDays}-day free trial. ` : ''}You choose monthly or annual billing; annual plans cost less per month.
          </Faq>
          <Faq q="Does my company get its own address?">
            Yes. Your workspace has its own web address, and your data is kept completely separate from every other company.
          </Faq>
          <Faq q="Can brokers see all my projects?">
            No. Brokers only see the projects you assign to them, their own bookings and their own commission.
          </Faq>
          <Faq q="What happens to my data if the subscription ends?">
            Nothing is deleted. After the grace period the workspace becomes read-only, and everything works again as soon as you renew.
          </Faq>
          <Faq q="Are prices shown with GST?">
            {pricing.data?.gst.enabled
              ? pricing.data.gst.inclusive
                ? `Prices include ${pricing.data.gst.ratePercent}% GST, and you receive a GST invoice for every payment.`
                : `GST (${pricing.data.gst.ratePercent}%) is added at checkout, and you receive a GST invoice for every payment.`
              : 'The applicable taxes are shown at checkout, with an invoice for every payment.'}
          </Faq>
          <Faq q="Can I export my data?">Yes. Customer statements, inventory, expenses and every report can be downloaded for Excel; receipts and statements also as PDF.</Faq>
        </div>
      </section>

      {/* ---------------------------------------------------------- final CTA */}
      <section className="mx-auto max-w-6xl px-5 pb-24">
        <div className="reveal brand-gradient relative overflow-hidden rounded-3xl px-6 py-16 text-center text-white sm:px-12">
          <div className="animate-glow pointer-events-none absolute -right-20 -top-20 size-80 rounded-full bg-blue-500/25 blur-3xl" aria-hidden />
          <Layers className="relative mx-auto size-10 text-blue-300" />
          <h2 className="relative mx-auto mt-5 max-w-xl text-3xl font-semibold tracking-tight sm:text-4xl">Bring all your projects into one place</h2>
          <p className="relative mx-auto mt-4 max-w-lg text-slate-300">Set up your workspace in minutes and invite your team today.</p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <a href="#pricing">
              <Button size="lg" className="bg-white text-slate-900 hover:bg-slate-100">
                Choose your plan <ArrowRight />
              </Button>
            </a>
            <Link to="/login">
              <Button size="lg" variant="outline" className="border-white/25 bg-white/5 text-white hover:bg-white/10 hover:text-white">
                Sign in
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
