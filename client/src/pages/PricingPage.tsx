import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, CheckCircle2, Gift, MapPinned, ShieldCheck, Target, Wallet } from 'lucide-react';
import { PLANS, TRIAL_DAYS, type BillingCycle, type PlanId } from '@estatepro/shared';
import { api, ApiError } from '@/api';
import { homePath, useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { CoreFeatures, CycleToggle, PlanCards, planPriceLine } from '@/components/PlanCards';

const HIGHLIGHTS = [
  { icon: Target, t: 'Lead pipeline', d: 'Capture enquiries from ads, portals, walk-ins and referrals. Drag them from New to Won.' },
  { icon: CalendarClock, t: 'Never miss a follow-up', d: 'Overdue, today and upcoming calls for every broker – one tap to call or WhatsApp.' },
  { icon: MapPinned, t: 'Site visits', d: 'Schedule visits with pickup, then record interest and feedback on the spot.' },
  { icon: Gift, t: 'Referral rewards', d: 'Customers refer friends; rewards are calculated automatically when the booking is approved.' },
  { icon: Wallet, t: 'Commission you can trust', d: 'Commission only on verified payments, with versioned rules and a full audit trail.' },
  { icon: ShieldCheck, t: 'Built for Indian real estate', d: 'Plots, KYC, GST receipts, rupee formatting and P1 / P2 / P3 broker networks.' },
];

const FAQ = [
  { q: 'How do I get started?', a: 'Choose a plan and send the request. We call you, confirm payment and set up your company’s own CRM with your admin login – usually the same day.' },
  { q: 'Is there a free trial?', a: `Yes – ask for a ${TRIAL_DAYS}-day free trial when we call and we’ll set up your account before you pay.` },
  { q: 'Can I change plans later?', a: 'Upgrade any time and the unused part of your current period is credited. You can also move to a smaller plan; nothing is deleted.' },
  { q: 'What happens if I go over a limit?', a: 'Your existing data stays. You just can’t add more projects, team members or leads until you upgrade.' },
  { q: 'Do you charge GST?', a: 'Prices are exclusive of 18% GST. A GST invoice is issued for every payment.' },
];

/** "Buy this plan" – the request goes to the owner console, where the account is created. */
function EnquiryModal({ plan, cycle, onClose }: { plan: PlanId | null; cycle: BillingCycle; onClose: () => void }) {
  const [form, setForm] = useState({ name: '', companyName: '', email: '', mobile: '', city: '', message: '', plan: plan ?? 'COMMERCIAL', cycle });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (plan) {
      setForm((f) => ({ ...f, plan, cycle }));
      setDone(false);
      setErrors({});
    }
  }, [plan, cycle]);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async () => {
    setBusy(true);
    setErrors({});
    try {
      await api.platform.submitEnquiry(form);
      setDone(true);
    } catch (e) {
      setErrors(e instanceof ApiError ? (e.fieldErrors ?? { _: e.message }) : { _: 'Something went wrong. Please try again.' });
    } finally {
      setBusy(false);
    }
  };
  const p = PLANS.find((x) => x.id === form.plan)!;
  return (
    <Modal
      open={!!plan}
      onClose={onClose}
      title={done ? 'Thank you!' : `Get the ${p.name} plan`}
      description={done ? undefined : `${planPriceLine(p, form.cycle as BillingCycle).perMonth} / month + GST, ${planPriceLine(p, form.cycle as BillingCycle).billed}. We’ll call you to confirm and set up your account.`}
      footer={
        done ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={submit} loading={busy}>
              Request this plan
            </Button>
          </>
        )
      }
    >
      {done ? (
        <div className="flex flex-col items-center py-4 text-center">
          <CheckCircle2 className="size-12 text-emerald-500" aria-hidden />
          <p className="mt-3 font-semibold text-ink">We’ve received your request for {p.name}.</p>
          <p className="mt-1 max-w-sm text-sm text-ink-3">Our team will contact you on {form.mobile} within one working day. Once payment is confirmed, you’ll receive your login for your own EstatePro CRM.</p>
        </div>
      ) : (
        <form
          className="grid gap-4 sm:grid-cols-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <TextField label="Your name" required value={form.name} onChange={set('name')} error={errors.name} autoComplete="name" />
          <TextField label="Company name" required value={form.companyName} onChange={set('companyName')} error={errors.companyName} autoComplete="organization" />
          <TextField label="Email" type="email" required value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" />
          <TextField label="Mobile" required prefix="+91" inputMode="tel" value={form.mobile} onChange={set('mobile')} error={errors.mobile} autoComplete="tel" />
          <TextField label="City" value={form.city} onChange={set('city')} />
          <SelectField
            label="Plan"
            value={`${form.plan}:${form.cycle}`}
            onChange={(e) => {
              const [pl, cy] = e.target.value.split(':');
              setForm((f) => ({ ...f, plan: pl as PlanId, cycle: cy as BillingCycle }));
            }}
            options={PLANS.flatMap((x) => [
              { value: `${x.id}:MONTHLY`, label: `${x.name} · monthly` },
              { value: `${x.id}:YEARLY`, label: `${x.name} · yearly (2 months free)` },
            ])}
          />
          <TextAreaField label="Anything we should know?" className="sm:col-span-2" placeholder="Number of projects, brokers, current software…" value={form.message} onChange={set('message')} />
          {errors._ && <p className="text-sm text-red-700 sm:col-span-2">{errors._}</p>}
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  );
}

export default function PricingPage() {
  const [cycle, setCycle] = useState<BillingCycle>('YEARLY');
  const [buying, setBuying] = useState<PlanId | null>(null);
  const { session } = useAuth();
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-navy-900">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5" aria-label="EstatePro">
            <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
              <rect width="32" height="32" rx="8" fill="#12305a" />
              <path d="M8 23V14l8-6 8 6v9h-5v-6h-6v6z" fill="none" stroke="#34D399" strokeWidth="2.2" strokeLinejoin="round" />
            </svg>
            <span className="text-[17px] font-bold tracking-tight text-white">
              Estate<span className="text-emerald-400">Pro</span>
            </span>
          </Link>
          {session ? (
            <Link to={homePath(session.user.role)} className="rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-600">
              Open my CRM
            </Link>
          ) : (
            <Link to="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-navy-100 hover:bg-white/10">
              Sign in
            </Link>
          )}
        </div>
        <div className="mx-auto max-w-3xl px-4 pt-10 pb-24 text-center sm:px-6">
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">The CRM built for plotted developments and broker networks</h1>
          <p className="mt-4 text-navy-200">From the first enquiry to the final payment and every broker’s commission – one system, priced for Indian real estate businesses.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button variant="success" onClick={() => setBuying('COMMERCIAL')}>
              Book a free demo
            </Button>
            <Link to="/login" className="inline-flex h-10 items-center rounded-lg border border-white/20 px-4 text-sm font-medium text-white hover:bg-white/10">
              Try the live demo
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto -mt-14 max-w-6xl px-4 pb-16 sm:px-6">
        <div className="mb-6 flex justify-center">
          <CycleToggle value={cycle} onChange={setCycle} />
        </div>
        <PlanCards
          cycle={cycle}
          cta={(p) => (
            <Button className="w-full" variant={p.highlight ? 'primary' : 'secondary'} onClick={() => setBuying(p.id)}>
              {p.id === 'ENTERPRISE' ? 'Talk to sales' : `Buy ${p.name}`}
            </Button>
          )}
        />
        <p className="mt-4 text-center text-sm text-ink-3">
          Want to look around first?{' '}
          <Link to="/login" className="font-medium text-navy-700 hover:underline">
            Try the live demo
          </Link>{' '}
          with sample data.
        </p>

        <section className="mt-10 rounded-2xl border border-line bg-white p-6">
          <h2 className="mb-4 text-base font-semibold text-ink">Every plan includes</h2>
          <CoreFeatures />
        </section>

        <section className="mt-12">
          <h2 className="text-center text-xl font-semibold text-ink">Why teams switch to EstatePro</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {HIGHLIGHTS.map((h) => (
              <div key={h.t} className="rounded-xl border border-line bg-white p-5">
                <span className="flex size-10 items-center justify-center rounded-lg bg-navy-50 text-navy-700">
                  <h.icon className="size-5" aria-hidden />
                </span>
                <p className="mt-3 font-semibold text-ink">{h.t}</p>
                <p className="mt-1 text-sm text-ink-3">{h.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto mt-12 max-w-3xl">
          <h2 className="text-center text-xl font-semibold text-ink">Questions</h2>
          <dl className="mt-6 divide-y divide-line rounded-xl border border-line bg-white">
            {FAQ.map((f) => (
              <div key={f.q} className="p-5">
                <dt className="font-medium text-ink">{f.q}</dt>
                <dd className="mt-1 text-sm text-ink-3">{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <footer className="border-t border-line py-6 text-center text-xs text-ink-3">© 2026 EstatePro · Prices in INR, exclusive of GST</footer>
      <EnquiryModal plan={buying} cycle={cycle} onClose={() => setBuying(null)} />
    </div>
  );
}
