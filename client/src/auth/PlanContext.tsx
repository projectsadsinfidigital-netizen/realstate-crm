import { createContext, useContext, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Lock, Sparkles } from 'lucide-react';
import { FEATURE_LABELS, planFor, type Feature } from '@estatepro/shared';
import { api } from '@/api';
import { useApi } from '@/hooks/useApi';
import { buttonClass } from '@/components/ui/Button';
import { useAuth } from './AuthContext';

type PlanInfo = Awaited<ReturnType<typeof api.billing.getSubscription>>;

interface PlanValue {
  info: PlanInfo | undefined;
  has: (f: Feature) => boolean;
}

const Ctx = createContext<PlanValue>({ info: undefined, has: () => true });

/** Loads the company's subscription once per session and keeps it fresh on every change. */
export function PlanProvider({ children }: { children: ReactNode }) {
  const { data } = useApi(() => api.billing.getSubscription(), []);
  // Until the plan is known, don't flash locks on features the company may well have.
  const has = (f: Feature) => (data ? data.features.includes(f) : true);
  return <Ctx.Provider value={{ info: data, has }}>{children}</Ctx.Provider>;
}

export const usePlan = () => useContext(Ctx);

/** Full-page prompt shown in place of a feature the current plan doesn't include. */
export function UpgradeState({ feature }: { feature: Feature }) {
  const { session } = useAuth();
  const plan = planFor(feature);
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  return (
    <div className="card mx-auto mt-8 flex max-w-xl flex-col items-center px-8 py-12 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-navy-50 text-navy-700">
        <Lock className="size-5" aria-hidden />
      </div>
      <h1 className="text-lg font-semibold text-ink">{FEATURE_LABELS[feature]}</h1>
      <p className="mt-2 text-sm text-ink-3">
        This is part of the <b className="text-ink">{plan.name}</b> plan. {isAdmin ? 'Upgrade to unlock it for your whole team – your data stays as it is.' : 'Ask your administrator to upgrade the plan.'}
      </p>
      {isAdmin && (
        <Link to={`/billing?upgrade=${plan.id}`} className={buttonClass('primary', 'md', 'mt-6')}>
          <Sparkles className="size-4" aria-hidden /> See {plan.name} plan
        </Link>
      )}
    </div>
  );
}
