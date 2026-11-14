import type { ReactNode } from 'react';
import { Check, Minus } from 'lucide-react';
import { CORE_FEATURES, FEATURE_LABELS, FEATURES, GST_PCT, LIMIT_LABELS, LIMITS, PLANS, type BillingCycle, type Plan, type PlanId } from '@estatepro/shared';
import { formatINR } from '@/lib/money';
import { cn } from '@/lib/format';

export function CycleToggle({ value, onChange }: { value: BillingCycle; onChange: (c: BillingCycle) => void }) {
  return (
    <div role="radiogroup" aria-label="Billing cycle" className="inline-flex rounded-full border border-line bg-white p-1 shadow-sm">
      {(['MONTHLY', 'YEARLY'] as const).map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          onClick={() => onChange(c)}
          className={cn('rounded-full px-4 py-1.5 text-sm font-medium transition', value === c ? 'bg-navy-800 text-white' : 'text-ink-2 hover:text-ink')}
        >
          {c === 'MONTHLY' ? 'Monthly' : 'Yearly'}
          {c === 'YEARLY' && <span className={cn('ml-1.5 text-xs', value === c ? 'text-emerald-300' : 'text-emerald-700')}>2 months free</span>}
        </button>
      ))}
    </div>
  );
}

export function planPriceLine(p: Plan, cycle: BillingCycle) {
  const perMonth = cycle === 'YEARLY' ? Math.round(p.yearlyPaise / 12) : p.monthlyPaise;
  return { perMonth: formatINR(Math.round(perMonth / 100) * 100), billed: cycle === 'YEARLY' ? `${formatINR(p.yearlyPaise)} billed yearly` : 'billed monthly' };
}

/** The three plan cards. `cta` renders the button for each plan. */
export function PlanCards({ cycle, current, focus, cta }: { cycle: BillingCycle; current?: PlanId; focus?: PlanId; cta: (p: Plan) => ReactNode }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {PLANS.map((p) => {
        const price = planPriceLine(p, cycle);
        const featured = focus ? focus === p.id : p.highlight;
        return (
          <div key={p.id} className={cn('relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm', featured ? 'border-navy-700 ring-2 ring-navy-700/15' : 'border-line')}>
            {p.highlight && <span className="absolute -top-3 left-6 rounded-full bg-emerald-500 px-3 py-0.5 text-xs font-semibold text-white">Most popular</span>}
            {current === p.id && <span className="absolute -top-3 right-6 rounded-full bg-navy-800 px-3 py-0.5 text-xs font-semibold text-white">Current plan</span>}
            <h3 className="text-lg font-semibold text-ink">{p.name}</h3>
            <p className="mt-1 min-h-10 text-sm text-ink-3">{p.tagline}</p>
            <p className="mt-5">
              <span className="text-3xl font-bold tracking-tight text-ink">{price.perMonth}</span>
              <span className="text-sm text-ink-3"> / month</span>
            </p>
            <p className="text-xs text-ink-3">+ {GST_PCT}% GST · {price.billed}</p>
            <div className="mt-5">{cta(p)}</div>
            <ul className="mt-6 space-y-2 text-sm">
              {LIMITS.map((k) => (
                <li key={k} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
                  <span>
                    <b>{p.limits[k] === null ? 'Unlimited' : p.limits[k]!.toLocaleString('en-IN')}</b> {LIMIT_LABELS[k].toLowerCase()}
                  </span>
                </li>
              ))}
              {FEATURES.map((f) => {
                const on = p.features.includes(f);
                return (
                  <li key={f} className={cn('flex gap-2', !on && 'text-ink-3')}>
                    {on ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden /> : <Minus className="mt-0.5 size-4 shrink-0 text-slate-300" aria-hidden />}
                    <span className={cn(!on && 'line-through decoration-slate-300')}>{FEATURE_LABELS[f]}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function CoreFeatures() {
  return (
    <ul className="grid gap-x-6 gap-y-2 text-sm text-ink-2 sm:grid-cols-2 lg:grid-cols-4">
      {CORE_FEATURES.map((f) => (
        <li key={f} className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
          {f}
        </li>
      ))}
    </ul>
  );
}
