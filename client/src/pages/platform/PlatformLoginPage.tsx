import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api, ApiError } from '@/api';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';

export default function PlatformLoginPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.platform.platformLogin({ email, password });
      nav('/platform', { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-pop">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-navy-900 text-emerald-400">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-ink">Owner console</h1>
            <p className="text-xs text-ink-3">Manage companies, plans and enquiries</p>
          </div>
        </div>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <TextField label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <TextField label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" loading={busy}>
            Sign in
          </Button>
        </form>
        <div className="mt-6 rounded-lg border border-dashed border-line p-3 text-xs text-ink-3">
          Prototype login: <b className="text-ink-2">owner@estatepro.app</b> / <b className="text-ink-2">Owner@123</b>
          <button type="button" className="ml-2 font-medium text-navy-700 hover:underline" onClick={() => (setEmail('owner@estatepro.app'), setPassword('Owner@123'))}>
            Use
          </button>
        </div>
        <p className="mt-4 text-center text-xs text-ink-3">
          <Link to="/" className="hover:text-ink">
            ← Back to website
          </Link>
        </p>
      </div>
    </div>
  );
}
