import { Link } from 'react-router-dom';
import { ArrowRight, Building2, CheckCircle2, ClipboardList, HandCoins, LandPlot, ShieldCheck, Wallet } from 'lucide-react';
import { Button } from '@rems/ui/components/ui/button';

const FEATURES = [
  { icon: Building2, title: 'Projects & layouts', text: 'Plotted developments and towers, with phases, layouts and a visual plot map.' },
  { icon: LandPlot, title: 'Live availability', text: 'Every plot and flat shows its price and whether it is available, reserved, booked or sold.' },
  { icon: ClipboardList, title: 'Bookings', text: 'No double bookings. Confirmation, allotment letters and cancellations with approval.' },
  { icon: Wallet, title: 'Payments & installments', text: 'Receipts, payment schedules and reminders. Money only counts once it is verified.' },
  { icon: HandCoins, title: 'Brokers & commission', text: 'Brokers see only the projects you assign. Commission is worked out on money collected.' },
  { icon: ShieldCheck, title: 'Your own private workspace', text: 'Your own web address, and each person sees only what their role allows.' },
];

const STEPS = [
  { n: '1', title: 'Choose a plan', text: 'Pick the plan that fits the size of your business.' },
  { n: '2', title: 'Get your workspace', text: 'Your company gets its own private address, ready to use.' },
  { n: '3', title: 'Add your team', text: 'Invite admins and brokers, add projects, and start selling.' },
];

export function HomePage() {
  return (
    <>
      {/* Hero */}
      <section className="brand-gradient relative overflow-hidden text-white">
        <div className="mx-auto max-w-6xl px-5 pb-24 pt-20 text-center sm:pt-28">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-slate-100">
            <span className="size-1.5 rounded-full bg-blue-400" /> Built for developers and real estate companies
          </p>
          <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl">
            Run your real estate business in one calm place.
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-slate-100/90">
            Projects, properties, bookings, customers, payments and brokers, all in a private workspace for your company.
          </p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Link to="/pricing">
              <Button size="lg" className="bg-white text-slate-900 shadow-lg shadow-black/10 hover:bg-slate-100">
                See plans <ArrowRight />
              </Button>
            </Link>
            <Link to="/login">
              <Button size="lg" variant="outline" className="border-white/25 bg-white/5 text-white hover:border-white/40 hover:bg-white/10">
                Sign in to your company
              </Button>
            </Link>
          </div>
          <ul className="mx-auto mt-10 flex max-w-2xl flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-slate-100/80">
            {['Private company address', 'Role-based access', 'GST invoices'].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-blue-400" /> {t}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-6xl px-5 py-24">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Everything in one place</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Simple tools for every part of a sale</h2>
          <p className="mt-4 text-[0.95rem] leading-relaxed text-muted-foreground">From the first enquiry about a plot to the final receipt, your whole team works from the same up-to-date information.</p>
        </div>
        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-lg border border-border bg-white p-6 shadow-card transition-colors hover:border-slate-300">
              <span className="flex size-10 items-center justify-center rounded-md bg-primary-soft text-primary">
                <f.icon className="size-5" />
              </span>
              <p className="mt-5 font-semibold tracking-tight">{f.title}</p>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-border/60 bg-white">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-center text-3xl font-semibold tracking-tight">Up and running in three steps</h2>
          <div className="mt-12 grid gap-8 sm:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n} className="text-center">
                <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-blue-600 text-base font-semibold text-white">
                  {s.n}
                </span>
                <p className="mt-5 font-semibold">{s.title}</p>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-6xl px-5 py-20">
        <div className="brand-gradient flex flex-col items-center gap-6 rounded-xl px-6 py-14 text-center text-white sm:px-12">
          <h2 className="max-w-xl text-3xl font-semibold tracking-tight">Ready to bring your projects together?</h2>
          <Link to="/pricing">
            <Button size="lg" className="bg-white text-slate-900 hover:bg-slate-100">
              Choose your plan <ArrowRight />
            </Button>
          </Link>
        </div>
      </section>
    </>
  );
}
