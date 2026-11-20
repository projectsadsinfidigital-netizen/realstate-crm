import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { ArrowRight, BadgeIndianRupee, Building2, CheckCircle2, Handshake, Loader2, Palette, ShieldCheck, Users } from 'lucide-react';
import { partnerApplicationSchema, type ResellerPlanDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { FormField, Textarea } from '@rems/ui/components/ui/form';
import { Card, CardContent, Input } from '@rems/ui/components/ui/primitives';
import { partnerPortalUrl } from '@rems/ui/lib/tenant';
import { cn } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

const rupees = (v: string | number) => `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
export const usePartnerPlans = () => useQuery({ queryKey: ['partner-plans-public'], queryFn: () => api.get<{ data: ResellerPlanDto[] }>('/partners/plans'), staleTime: 300_000 });

/** Partner packages from the database (monthly / yearly). */
export function PartnerPlanCards({ annual, onChoose }: { annual: boolean; onChoose?: (p: ResellerPlanDto) => void }) {
  const q = usePartnerPlans();
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
      {q.data?.data.map((p) => (
        <div
          key={p.code}
          className={cn('relative flex flex-col rounded-2xl border bg-surface p-6 shadow-sm', p.isFeatured ? 'border-primary ring-2 ring-primary/20' : 'border-border')}
        >
          {p.isFeatured && <span className="absolute -top-3 left-6 rounded-full bg-primary px-3 py-0.5 text-xs font-semibold text-white">Most popular</span>}
          <p className="font-semibold">{p.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">{p.includedCompanies ? `Up to ${p.includedCompanies} builder companies` : '100+ companies, priced for you'}</p>
          <p className="mt-5">
            <span className="text-3xl font-semibold tracking-tight">
              {p.isCustom ? `from ${rupees(p.monthlyPrice)}` : rupees(annual ? Number(p.annualPrice) / 12 : p.monthlyPrice)}
            </span>
            <span className="text-sm text-muted-foreground"> /month</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {p.isCustom ? 'Custom contract' : annual ? `${rupees(p.annualPrice)} billed yearly (2 months free)` : 'Billed monthly'} · GST extra
          </p>
          <ul className="mt-5 flex-1 space-y-2 text-sm">
            {!p.isCustom && (
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> Extra company {rupees(p.extraCompanyPrice)}/month
              </li>
            )}
            {['Your logo, colours and domain', 'Partner portal and team logins', ...p.features].map((f) => (
              <li key={f} className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {f}
              </li>
            ))}
          </ul>
          {onChoose && (
            <Button className="mt-6" variant={p.isFeatured ? 'default' : 'outline'} onClick={() => onChoose(p)}>
              {p.isCustom ? 'Talk to us' : 'Apply now'}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

type In = z.input<typeof partnerApplicationSchema>;
type Out = z.output<typeof partnerApplicationSchema>;

function ApplicationForm({ chosen }: { chosen: ResellerPlanDto | null }) {
  const [done, setDone] = useState(false);
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(partnerApplicationSchema),
    defaultValues: { businessName: '', contactName: '', email: '', phone: '', password: '', city: '', state: '', gstin: '', pan: '', expectedCompanies: 10, message: '' },
  });
  const m = useMutation({ mutationFn: (v: Out) => api.post('/partners/apply', v), onSuccess: () => setDone(true) });
  const e = form.formState.errors;

  if (done) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <CheckCircle2 className="mx-auto size-12 text-emerald-600" />
          <h3 className="mt-4 text-xl font-semibold">Application received</h3>
          <p className="mx-auto mt-2 max-w-md text-muted-foreground">
            We review applications within two working days. You can already sign in to the partner portal to complete your profile and upload your GST and PAN documents.
          </p>
          <a href={partnerPortalUrl('/login')}>
            <Button className="mt-6">
              Open the partner portal <ArrowRight />
            </Button>
          </a>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="p-6 sm:p-8">
        <form
          className="grid gap-4 sm:grid-cols-2"
          noValidate
          onSubmit={form.handleSubmit((v) => m.mutate({ ...v, message: [chosen ? `Interested in: ${chosen.name}` : null, v.message].filter(Boolean).join('\n') || null }))}
        >
          <FormField label="Business name" required error={e.businessName?.message}>
            <Input {...form.register('businessName')} placeholder="Skyline Realty Solutions" />
          </FormField>
          <FormField label="Your name" required error={e.contactName?.message}>
            <Input {...form.register('contactName')} />
          </FormField>
          <FormField label="Email (your sign-in)" required error={e.email?.message}>
            <Input type="email" autoComplete="email" {...form.register('email')} />
          </FormField>
          <FormField label="Mobile" required error={e.phone?.message}>
            <Input type="tel" {...form.register('phone')} placeholder="+91 98xxx xxxxx" />
          </FormField>
          <FormField label="Password" required error={e.password?.message} hint="At least 8 characters.">
            <Input type="password" autoComplete="new-password" {...form.register('password')} />
          </FormField>
          <FormField label="How many builders could you bring in a year?" required error={e.expectedCompanies?.message}>
            <Input type="number" min={1} {...form.register('expectedCompanies')} />
          </FormField>
          <FormField label="City" required error={e.city?.message}>
            <Input {...form.register('city')} />
          </FormField>
          <FormField label="State" error={e.state?.message}>
            <Input {...form.register('state')} />
          </FormField>
          <FormField label="GSTIN" error={e.gstin?.message} hint="Optional now – needed before your first invoice.">
            <Input {...form.register('gstin')} />
          </FormField>
          <FormField label="PAN" error={e.pan?.message}>
            <Input {...form.register('pan')} />
          </FormField>
          <FormField label="Anything we should know?" className="sm:col-span-2" error={e.message?.message}>
            <Textarea rows={3} {...form.register('message')} />
          </FormField>
          {m.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{m.error.message}</p>}
          <div className="sm:col-span-2">
            <Button type="submit" size="lg" disabled={m.isPending}>
              {m.isPending && <Loader2 className="animate-spin" />} Apply to become a partner
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">No payment now. Your free trial starts when we approve your application.</p>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

const STEPS = [
  { icon: Handshake, title: 'Apply', text: 'Tell us about your business. We review applications within two working days.' },
  { icon: Palette, title: 'Brand it', text: 'Add your logo, colours and your own domain. Builders see your brand.' },
  { icon: Building2, title: 'Sell', text: 'Register builders in a minute – they get their own workspace and login.' },
  { icon: BadgeIndianRupee, title: 'Earn', text: 'You set your price and bill your builders directly. We bill you one licence.' },
];

export function PartnersPage() {
  const [annual, setAnnual] = useState(false);
  const [chosen, setChosen] = useState<ResellerPlanDto | null>(null);
  const plans = usePartnerPlans();
  const p20 = plans.data?.data.find((p) => p.isFeatured) ?? plans.data?.data[1];
  const choose = (p: ResellerPlanDto) => {
    setChosen(p);
    setTimeout(() => document.getElementById('apply')?.scrollIntoView({ behavior: 'smooth' }), 30);
  };

  return (
    <>
      <section className="brand-gradient relative overflow-hidden text-white">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:py-28">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-300">Partner programme</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Sell real estate software under your own brand</h1>
          <p className="mt-5 max-w-2xl text-lg text-slate-300">
            One licence covers many builder companies. You set your price, you keep the margin – we run the platform, the security and the updates.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#apply">
              <Button size="lg" className="bg-white text-slate-900 hover:bg-slate-100">
                Apply now <ArrowRight />
              </Button>
            </a>
            <a href={partnerPortalUrl('/login')}>
              <Button size="lg" variant="outline" className="border-white/25 bg-white/5 text-white hover:bg-white/10 hover:text-white">
                Partner sign in
              </Button>
            </a>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-20">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={s.title}>
              <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <s.icon className="size-5" />
              </div>
              <p className="mt-4 font-semibold">
                {i + 1}. {s.title}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="plans" className="border-y border-border bg-muted/40">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight">Partner packages</h2>
              <p className="mt-2 text-muted-foreground">Start with a free trial. Upgrade any time as you grow.</p>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-surface p-1 text-sm">
              {[false, true].map((a) => (
                <button key={String(a)} type="button" onClick={() => setAnnual(a)} className={cn('rounded-md px-3 py-1.5 font-medium', annual === a ? 'bg-primary text-white' : 'text-slate-600')}>
                  {a ? 'Yearly (2 months free)' : 'Monthly'}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-10">
            <PartnerPlanCards annual={annual} onChoose={choose} />
          </div>
          {p20 && p20.includedCompanies && (
            <div className="mt-10 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-950">
              <p className="font-semibold">Example</p>
              <p className="mt-1 text-sm">
                With {p20.name} you pay {rupees(p20.monthlyPrice)}/month for {p20.includedCompanies} builders. Charge each builder ₹999/month and you earn{' '}
                <b>{rupees(p20.includedCompanies * 999 - Number(p20.monthlyPrice))}/month</b> after the licence.
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-20">
        <div className="grid gap-10 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight">Built for partners</h2>
            <ul className="mt-6 space-y-4 text-sm">
              {[
                { icon: Palette, t: 'White label', d: 'Your name, logo, colours, support contacts and RERA number on your builders’ screens; your own domain for the partner portal.' },
                { icon: Users, t: 'Your team', d: 'Add staff and choose which builders each person handles.' },
                { icon: ShieldCheck, t: 'Builders’ data stays theirs', d: 'Each builder has a separate, private workspace. You get admin access to help them, and every visit is logged.' },
                { icon: BadgeIndianRupee, t: 'Simple billing', d: 'One GST invoice for your licence. Pay by UPI or bank transfer.' },
              ].map((x) => (
                <li key={x.t} className="flex gap-3">
                  <x.icon className="mt-0.5 size-5 shrink-0 text-primary" />
                  <span>
                    <b>{x.t}.</b> <span className="text-muted-foreground">{x.d}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-8 text-sm text-muted-foreground">
              Already a partner?{' '}
              <a href={partnerPortalUrl('/login')} className="font-medium text-primary hover:underline">
                Sign in to the partner portal
              </a>
              . Builder looking for the software?{' '}
              <Link to="/pricing" className="font-medium text-primary hover:underline">
                See builder plans
              </Link>
              .
            </p>
          </div>
          <div id="apply">
            <h2 className="mb-4 text-2xl font-semibold tracking-tight">Apply to become a partner{chosen ? ` – ${chosen.name}` : ''}</h2>
            <ApplicationForm chosen={chosen} />
          </div>
        </div>
      </section>
    </>
  );
}
