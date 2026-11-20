import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { registerCompanySchema, type BillingCycle, type PlanDto, type PublicPricing } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@rems/ui/components/ui/primitives';
import { FormField } from '@rems/ui/components/ui/form';
import { CycleToggle, PlanCards } from '@rems/ui/features/PlanCards';
import { api, ApiError } from '@rems/ui/services/api';
import { rootDomain, tenantUrl } from '@rems/ui/lib/tenant';

const root = rootDomain;
const workspaceUrl = (slug: string) => tenantUrl(slug, '/login');

type In = z.input<typeof registerCompanySchema>;
type Out = z.output<typeof registerCompanySchema>;

/** Public sign-up on the platform host: pick a plan, create the company and its first admin. */
export function RegisterPage() {
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [plan, setPlan] = useState<PlanDto | null>(null);
  const [done, setDone] = useState<{ slug: string; trialDays: number } | null>(null);
  const pricing = useQuery({ queryKey: ['pricing'], queryFn: () => api.get<PublicPricing>('/plans') });
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(registerCompanySchema),
    defaultValues: { companyName: '', slug: '', adminName: '', email: '', password: '', planCode: '', billingCycle: 'MONTHLY' },
  });
  const m = useMutation({
    mutationFn: (v: Out) => api.post<{ slug: string; trialDays: number }>('/auth/register', v),
    onSuccess: setDone,
  });
  const e = form.formState.errors;

  const choose = (p: PlanDto, c: BillingCycle = cycle) => {
    setPlan(p);
    form.setValue('planCode', p.code);
    form.setValue('billingCycle', c);
    setTimeout(() => document.getElementById('signup')?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  // Coming from the home page with ?plan=CODE&cycle=ANNUAL: that plan is already chosen.
  const [params] = useSearchParams();
  useEffect(() => {
    const code = params.get('plan')?.toUpperCase();
    const wanted = params.get('cycle') === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
    const p = pricing.data?.plans.find((x) => x.code === code);
    if (p && !plan) {
      setCycle(wanted);
      choose(p, wanted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once when the plans arrive
  }, [pricing.data]);

  if (done) {
    return (
      <Shell>
        <Card className="mx-auto max-w-lg text-center">
          <CardContent className="space-y-3 py-10">
            <CheckCircle2 className="mx-auto size-10 text-emerald-600" />
            <h2 className="text-xl font-semibold">Your company is ready</h2>
            <p className="text-sm text-muted-foreground">
              {done.trialDays > 0 ? `Your ${done.trialDays}-day free trial has started.` : 'Choose a plan after signing in to activate your account.'}
            </p>
            <a href={workspaceUrl(done.slug)}>
              <Button className="mt-2">Go to {done.slug}.{root}</Button>
            </a>
          </CardContent>
        </Card>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight">Run your real estate business in one place</h1>
        <p className="mt-2 text-muted-foreground">
          Projects, plots and flats, customers, ownership, bookings, payments and broker commissions.
          {pricing.data && pricing.data.trialDays > 0 && ` Start with a ${pricing.data.trialDays}-day free trial.`}
        </p>
        <div className="mt-5">
          <CycleToggle value={cycle} onChange={setCycle} />
        </div>
      </div>
      {pricing.isLoading ? (
        <LoadingSkeleton />
      ) : pricing.isError ? (
        <ErrorState error={pricing.error} onRetry={() => pricing.refetch()} />
      ) : (
        <PlanCards pricing={pricing.data!} cycle={cycle} currentPlanCode={plan?.code} actionLabel={(p) => (plan?.code === p.code ? 'Selected' : `Start with ${p.name}`)} onChoose={choose} />
      )}

      {plan && (
        <Card id="signup" className="mx-auto mt-10 max-w-2xl">
          <CardHeader>
            <CardTitle>
              Create your company · {plan.name} ({cycle === 'ANNUAL' ? 'annual' : 'monthly'})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit((v) => m.mutate({ ...v, billingCycle: cycle }))} noValidate>
              <FormField label="Company name" required error={e.companyName?.message} className="sm:col-span-2">
                <Input
                  {...form.register('companyName', {
                    onChange: (ev) => {
                      if (!form.formState.dirtyFields.slug) {
                        form.setValue('slug', ev.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32));
                      }
                    },
                  })}
                />
              </FormField>
              <FormField label="Your address" required error={e.slug?.message} hint={`${form.watch('slug') || 'your-company'}.${root}`} className="sm:col-span-2">
                <Input {...form.register('slug')} />
              </FormField>
              <FormField label="Your name" required error={e.adminName?.message}>
                <Input {...form.register('adminName')} autoComplete="name" />
              </FormField>
              <FormField label="Phone" error={e.phone?.message}>
                <Input {...form.register('phone')} autoComplete="tel" />
              </FormField>
              <FormField label="Email (your login)" required error={e.email?.message}>
                <Input type="email" {...form.register('email')} autoComplete="username" />
              </FormField>
              <FormField label="Password" required error={e.password?.message} hint="At least 8 characters">
                <Input type="password" {...form.register('password')} autoComplete="new-password" />
              </FormField>
              {m.isError && (
                <p className="rounded-md bg-red-50 p-2 text-sm text-red-700 sm:col-span-2">
                  {m.error instanceof ApiError ? m.error.message : 'Registration failed.'}
                </p>
              )}
              <Button type="submit" className="sm:col-span-2" disabled={m.isPending}>
                {m.isPending && <Loader2 className="animate-spin" />} Create company
              </Button>
              <p className="text-center text-xs text-muted-foreground sm:col-span-2">
                By creating a company you agree to our{' '}
                <Link to="/terms" target="_blank" className="text-primary hover:underline">
                  Terms of Service
                </Link>{' '}
                and{' '}
                <Link to="/privacy" target="_blank" className="text-primary hover:underline">
                  Privacy Policy
                </Link>
                .
              </p>
            </form>
          </CardContent>
        </Card>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-6xl px-6 py-12">{children}</div>;
}
