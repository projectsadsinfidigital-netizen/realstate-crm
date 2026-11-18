import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@rems/ui/components/ui/button';
import { Input, Label } from '@rems/ui/components/ui/primitives';
import { BrandMark } from '@rems/ui/components/layout/BrandMark';
import { supabaseConfigured } from '@rems/ui/lib/supabase';
import { canPickDevTenant, currentWorkspace, marketingUrl, setDevTenantSlug } from '@rems/ui/lib/tenant';
import { SignInError, useAuth } from './AuthProvider';
import { Captcha, captchaSiteKey } from './Captcha';

const schema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});
type Form = z.infer<typeof schema>;

const COMPANY_POINTS = [
  'Projects, plots and flats with live availability',
  'Bookings, payments and receipts in one place',
  'Brokers see only the projects you assign them',
];
const PLATFORM_POINTS = ['Companies, plans and subscriptions', 'Payments and invoices', 'Every action recorded in the audit log'];

function DevWorkspacePicker() {
  const ws = currentWorkspace();
  const [slug, setSlug] = useState(ws.kind === 'COMPANY' && ws.slug ? ws.slug : '');
  const apply = (value: string | null) => {
    setDevTenantSlug(value);
    window.location.reload();
  };
  return (
    <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/70 p-3 text-sm">
      <p className="mb-2 font-medium text-amber-900">Development: choose workspace</p>
      <div className="flex gap-2">
        <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="company slug, e.g. sunrise" />
        <Button type="button" variant="outline" disabled={!slug.trim()} onClick={() => apply(slug)}>
          Use
        </Button>
      </div>
      {slug && (
        <button type="button" className="mt-2 text-xs text-amber-900 underline" onClick={() => apply(null)}>
          Clear
        </button>
      )}
      <p className="mt-2 text-xs text-amber-800">
        Or open <code>http://sunrise.localhost:5174</code> directly.
      </p>
    </div>
  );
}

// After a few wrong passwords in a row this browser waits before trying again (30 s, doubling, max 5 min).
// This only slows down guessing in the app; the hard limits are enforced by Supabase Auth per IP (and CAPTCHA when on).
const GUARD_KEY = 'rems-login-guard';
const FREE_ATTEMPTS = 5;
interface Guard {
  fails: number;
  until: number;
}
function readGuard(): Guard {
  try {
    const g = JSON.parse(localStorage.getItem(GUARD_KEY) ?? 'null') as Guard | null;
    return g && typeof g.fails === 'number' ? g : { fails: 0, until: 0 };
  } catch {
    return { fails: 0, until: 0 };
  }
}
function writeGuard(g: Guard | null) {
  try {
    if (g) localStorage.setItem(GUARD_KEY, JSON.stringify(g));
    else localStorage.removeItem(GUARD_KEY);
  } catch {
    /* storage unavailable – the in-memory state still applies */
  }
}

function useCountdown(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export function LoginPage() {
  const { session, signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [guard, setGuard] = useState<Guard>(readGuard);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const wait = useCountdown(guard.until);
  const ws = currentWorkspace();
  const platform = ws.kind === 'PLATFORM';
  const form = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  if (session) return <Navigate to="/" replace />;

  const onSubmit = form.handleSubmit(async (values) => {
    if (wait > 0) return;
    if (captchaSiteKey && !captchaToken) {
      setError('Please complete the security check.');
      return;
    }
    setError(null);
    try {
      await signIn(values.email, values.password, captchaToken ?? undefined);
      writeGuard(null);
    } catch (e) {
      const kind = e instanceof SignInError ? e.kind : 'FAILED';
      if (kind === 'RATE_LIMITED') {
        setError('Too many sign-in attempts from your network. Please wait a few minutes and try again.');
      } else if (kind === 'CAPTCHA') {
        setError('The security check failed. Please try again.');
      } else {
        const fails = guard.fails + 1;
        const over = fails - FREE_ATTEMPTS;
        const next = { fails, until: over >= 0 ? Date.now() + Math.min(300, 30 * 2 ** over) * 1000 : 0 };
        writeGuard(next);
        setGuard(next);
        // Same message for unknown email and wrong password – never reveal which accounts exist.
        setError(
          over >= 0
            ? 'Incorrect email or password. Too many attempts – please wait before trying again.'
            : `Incorrect email or password.${fails >= FREE_ATTEMPTS - 2 ? ` ${FREE_ATTEMPTS - fails} attempt${FREE_ATTEMPTS - fails === 1 ? '' : 's'} left before a short wait.` : ''}`,
        );
      }
    } finally {
      // CAPTCHA tokens are single-use.
      if (captchaSiteKey) setCaptchaReset((n) => n + 1);
    }
  });

  const workspaceName = ws.kind === 'COMPANY' && ws.slug ? ws.slug : null;

  return (
    <div className="grid min-h-full lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <section className="brand-gradient relative hidden flex-col justify-between overflow-hidden p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <BrandMark icon={platform ? ShieldCheck : Building2} />
          <span className="text-[0.95rem] font-semibold tracking-tight">Real Estate Management</span>
        </div>
        <div className="max-w-md">
          <h2 className="text-4xl font-semibold leading-[1.15] tracking-tight">
            {platform ? 'Run the platform with confidence.' : 'Your real estate business, beautifully organised.'}
          </h2>
          <ul className="mt-8 space-y-3.5">
            {(platform ? PLATFORM_POINTS : COMPANY_POINTS).map((p) => (
              <li key={p} className="flex items-start gap-3 text-[0.95rem] text-slate-100">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-blue-400" />
                {p}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-slate-200/80">Private workspace · Secure sign-in · Your data stays yours</p>
      </section>

      {/* Form */}
      <section className="flex items-center justify-center bg-background px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <BrandMark icon={platform ? ShieldCheck : Building2} size="lg" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{platform ? 'Platform sign in' : 'Welcome back'}</h1>
          <p className="mt-1.5 text-[0.95rem] text-muted-foreground">
            {platform
              ? 'For platform administrators only.'
              : workspaceName
                ? (
                    <>
                      Sign in to <span className="font-medium text-foreground">{workspaceName}</span>
                    </>
                  )
                : 'Sign in to your company workspace.'}
          </p>

          <div className="mt-8 space-y-5">
            {!supabaseConfigured ? (
              <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
                Supabase is not configured. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in the root{' '}
                <code>.env</code> file and restart the dev server.
              </div>
            ) : (
              <form className="space-y-4" onSubmit={onSubmit} noValidate>
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" autoComplete="username" placeholder="you@company.com" {...form.register('email')} />
                  {form.formState.errors.email && <p className="text-xs font-medium text-destructive">{form.formState.errors.email.message}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input id="password" type="password" autoComplete="current-password" placeholder="••••••••" {...form.register('password')} />
                  {form.formState.errors.password && (
                    <p className="text-xs font-medium text-destructive">{form.formState.errors.password.message}</p>
                  )}
                </div>
                <Captcha onToken={setCaptchaToken} resetKey={captchaReset} />
                {error && (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                    {error}
                  </p>
                )}
                <Button type="submit" size="lg" className="w-full" disabled={form.formState.isSubmitting || wait > 0}>
                  {form.formState.isSubmitting && <Loader2 className="animate-spin" />}
                  {wait > 0 ? `Try again in ${wait >= 60 ? `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` : `${wait}s`}` : 'Sign in'}
                </Button>
              </form>
            )}
            {!platform && (
              <p className="text-center text-sm text-muted-foreground">
                New to us?{' '}
                <a href={marketingUrl('/pricing')} className="font-medium text-primary hover:underline">
                  See plans and register
                </a>
              </p>
            )}
            {canPickDevTenant() && <DevWorkspacePicker />}
          </div>
        </div>
      </section>
    </div>
  );
}
