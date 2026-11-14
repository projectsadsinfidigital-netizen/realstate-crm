import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Network, ShieldCheck, Wallet } from 'lucide-react';
import { loginSchema } from '@estatepro/shared';
import { api, ApiError } from '@/api';
import { homePath, useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import type { z } from 'zod';

type Form = z.input<typeof loginSchema>;

export function LoginPage() {
  const { session, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [demo, setDemo] = useState<{ label: string; email: string; password: string }[]>([]);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<Form>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  useEffect(() => {
    api.auth.demoAccounts().then(setDemo);
  }, []);

  if (session) return <Navigate to={homePath(session.user.role)} replace />;

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      const s = await login(v.email, v.password);
      nav(loc.state?.from && loc.state.from !== '/login' ? loc.state.from : homePath(s.user.role), { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to sign in.');
    }
  });

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-navy-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2.5">
          <svg viewBox="0 0 32 32" className="size-9" aria-hidden>
            <rect width="32" height="32" rx="8" fill="#12305a" />
            <path d="M8 23V14l8-6 8 6v9h-5v-6h-6v6z" fill="none" stroke="#34D399" strokeWidth="2.2" strokeLinejoin="round" />
          </svg>
          <span className="text-xl font-bold tracking-tight">
            Estate<span className="text-emerald-400">Pro</span>
          </span>
        </div>
        <div className="max-w-md">
          <h1 className="text-[32px] leading-tight font-semibold tracking-tight">Plots, brokers and commission in one ledger.</h1>
          <p className="mt-4 text-navy-200">Manage inventory, bookings, verified payments and a transparent P1 / P2 / P3 commission network for your real estate business.</p>
          <ul className="mt-10 space-y-5">
            {[
              { icon: ShieldCheck, t: 'Verified-payment commission', d: 'Commission is calculated only from payments an administrator has verified.' },
              { icon: Network, t: 'Referral hierarchy', d: 'Sponsor relationships with circular-reference protection and team roll-ups.' },
              { icon: Wallet, t: 'Versioned rules', d: 'Changing percentages never rewrites historical commission records.' },
            ].map((f) => (
              <li key={f.t} className="flex gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/10">
                  <f.icon className="size-5 text-emerald-400" aria-hidden />
                </span>
                <span>
                  <span className="block font-semibold">{f.t}</span>
                  <span className="block text-sm text-navy-200">{f.d}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-navy-200/70">© 2026 EstatePro Realty Pvt. Ltd.</p>
        <svg className="pointer-events-none absolute -right-24 -bottom-24 size-[420px] text-white/[0.04]" viewBox="0 0 200 200" aria-hidden>
          {Array.from({ length: 8 }).map((_, r) =>
            Array.from({ length: 8 }).map((__, c) => <rect key={`${r}-${c}`} x={c * 25 + 2} y={r * 25 + 2} width="21" height="21" rx="3" fill="currentColor" />),
          )}
        </svg>
      </div>

      <div className="flex items-center justify-center bg-white px-6 py-12">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
          <p className="mt-1 text-sm text-ink-3">
            Use your EstatePro account to continue. New here?{' '}
            <Link to="/" className="font-medium text-navy-700 hover:underline">
              See plans & pricing
            </Link>
          </p>
          <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
            <TextField label="Email address" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
            <div className="relative">
              <TextField label="Password" type={show ? 'text' : 'password'} autoComplete="current-password" error={errors.password?.message} {...register('password')} />
              <button type="button" className="absolute top-7 right-2 rounded p-1.5 text-ink-3 hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((s) => !s)}>
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" loading={isSubmitting}>
              Sign in
            </Button>
          </form>

          {demo.length > 0 && (
            <div className="mt-8 rounded-xl border border-dashed border-line p-4">
              <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Demo accounts (prototype)</p>
              <div className="mt-3 grid gap-2">
                {demo.map((d) => (
                  <button
                    key={d.email}
                    type="button"
                    className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-left hover:border-navy-200 hover:bg-navy-50/40"
                    onClick={() => {
                      setValue('email', d.email);
                      setValue('password', d.password);
                    }}
                  >
                    <span>
                      <span className="block text-sm font-medium">{d.label}</span>
                      <span className="block text-xs text-ink-3">{d.email}</span>
                    </span>
                    <span className="text-xs font-medium text-navy-700">Use</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
