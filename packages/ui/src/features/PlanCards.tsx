import { Check } from 'lucide-react';
import { gstBreakdown, humanize, type BillingCycle, type PlanDto, type PublicPricing } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Card } from '@rems/ui/components/ui/primitives';
import { formatINR } from '@rems/utils/format';
import { cn } from '@rems/ui/lib/utils';

export function CycleToggle({ value, onChange }: { value: BillingCycle; onChange: (c: BillingCycle) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-white p-1 text-sm">
      {(['MONTHLY', 'ANNUAL'] as const).map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          className={cn('rounded-md px-4 py-1.5 font-medium', value === c ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          {c === 'MONTHLY' ? 'Monthly' : 'Annual · 2 months free'}
        </button>
      ))}
    </div>
  );
}

function limit(v: number | null, unit = '') {
  if (v === null) return 'Unlimited';
  if (v === 0) return 'No';
  return `${v.toLocaleString('en-IN')}${unit}`;
}

export function PlanCards({
  pricing,
  cycle,
  currentPlanCode,
  actionLabel,
  onChoose,
  disabled,
}: {
  pricing: PublicPricing;
  cycle: BillingCycle;
  currentPlanCode?: string | null;
  actionLabel: (p: PlanDto) => string;
  onChoose: (p: PlanDto) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {pricing.plans.map((p, i) => {
        const price = cycle === 'ANNUAL' ? p.annualPrice : p.monthlyPrice;
        const gst = pricing.gst.enabled ? gstBreakdown(price, pricing.gst.ratePercent, pricing.gst.inclusive) : null;
        const highlight = i === 1;
        return (
          <Card key={p.id} className={cn('flex flex-col p-6', highlight && 'border-primary ring-1 ring-primary')}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">{p.name}</h3>
              {currentPlanCode === p.code && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700">Current</span>}
            </div>
            {p.description && <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>}
            <p className="mt-4 text-3xl font-bold tracking-tight">
              {formatINR(price, { decimals: false })}
              <span className="text-sm font-normal text-muted-foreground">/{cycle === 'ANNUAL' ? 'year' : 'month'}</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {gst
                ? pricing.gst.inclusive
                  ? `Includes ${pricing.gst.ratePercent}% GST`
                  : `+ ${pricing.gst.ratePercent}% GST (${formatINR(gst.taxAmount)}) = ${formatINR(gst.totalAmount)}`
                : 'No GST applied'}
            </p>
            {cycle === 'ANNUAL' && Number(p.annualSavings) > 0 && (
              <p className="mt-2 text-sm font-medium text-emerald-700">You save {formatINR(p.annualSavings, { decimals: false })} a year</p>
            )}
            <ul className="mt-5 flex-1 space-y-2 text-sm">
              <Li>{limit(p.limits.projects)} projects</Li>
              <Li>{limit(p.limits.admins)} admin users (plus the owner)</Li>
              <Li>{limit(p.limits.brokers)} brokers</Li>
              <Li>{limit(p.limits.customers)} customers</Li>
              {p.limits.properties !== null && <Li>{limit(p.limits.properties)} properties</Li>}
              <Li>
                {p.limits.storageMb === null
                  ? 'Unlimited'
                  : p.limits.storageMb >= 1024
                    ? `${(p.limits.storageMb / 1024).toFixed(p.limits.storageMb % 1024 ? 1 : 0)} GB`
                    : `${p.limits.storageMb} MB`}{' '}
                document storage
              </Li>
              <Li>{p.modules === null ? 'All modules' : p.modules.map((m) => humanize(m.replace(/-/g, '_'))).join(', ')}</Li>
              {p.supportLevel && <Li>{p.supportLevel}</Li>}
            </ul>
            <Button className="mt-6" variant={highlight ? 'default' : 'outline'} disabled={disabled} onClick={() => onChoose(p)}>
              {actionLabel(p)}
            </Button>
          </Card>
        );
      })}
    </div>
  );
}

function Li({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />
      {children}
    </li>
  );
}
