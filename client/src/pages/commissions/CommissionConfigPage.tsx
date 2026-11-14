import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Info, Send } from 'lucide-react';
import { BROKER_LEVELS, COMMISSION_BASE_LABELS, COMMISSION_BASES, commissionConfigSchema, LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { applyPct, formatINR, pctUnitsToString, toPaise, toPctUnits } from '@/lib/money';
import { formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge, LevelBadge } from '@/components/ui/Badge';
import { SelectField, TextAreaField, TextField, Toggle } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ErrorState, PageLoader } from '@/components/ui/States';

type FormIn = z.input<typeof commissionConfigSchema>;
type FormOut = z.output<typeof commissionConfigSchema>;

export default function CommissionConfigPage() {
  const { data: versions, error, reload } = useApi(() => api.commissions.listCommissionConfigs(), []);
  const { run } = useAction();
  const [pending, setPending] = useState<FormOut | null>(null);
  const [example, setExample] = useState('2500000');
  const active = versions?.find((v) => v.isActive);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isDirty },
  } = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(commissionConfigSchema) });

  useEffect(() => {
    if (!active) return;
    reset({
      name: active.name,
      base: active.base,
      approvalRequired: active.approvalRequired,
      uplineEnabled: active.uplineEnabled,
      uplineDepth: String(active.uplineDepth),
      requireApprovedBooking: active.requireApprovedBooking,
      requireKycVerified: active.requireKycVerified,
      requireActiveBroker: active.requireActiveBroker,
      notes: active.notes ?? '',
      rates: BROKER_LEVELS.map((l) => {
        const r = active.rates.find((x) => x.level === l)!;
        return { level: l, directPercent: pctUnitsToString(r.directPctUnits), uplinePercent: pctUnitsToString(r.uplinePctUnits) };
      }),
    });
  }, [active, reset]);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!versions) return <PageLoader />;

  const w = watch();
  const uplineOn = !!w.uplineEnabled;
  const rate = (lvl: string, k: 'directPercent' | 'uplinePercent') => {
    try {
      return toPctUnits(String(w.rates?.find((r) => r.level === lvl)?.[k] ?? '0'));
    } catch {
      return 0;
    }
  };
  let exPaise = 0;
  try {
    exPaise = toPaise(example || '0');
  } catch {
    exPaise = 0;
  }
  const depth = Number(w.uplineDepth) || 0;
  const exampleRows = [
    { who: 'Selling broker', level: 'P1', kind: 'Direct', pct: rate('P1', 'directPercent') },
    ...(uplineOn && depth >= 1 ? [{ who: 'Sponsor (1st upline)', level: 'P2', kind: 'Upline', pct: rate('P2', 'uplinePercent') }] : []),
    ...(uplineOn && depth >= 2 ? [{ who: 'Sponsor’s sponsor (2nd upline)', level: 'P3', kind: 'Upline', pct: rate('P3', 'uplinePercent') }] : []),
  ];
  const err = (path: string) => {
    const parts = path.split('.');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let e: any = errors;
    for (const p of parts) e = e?.[p];
    return e?.message as string | undefined;
  };

  return (
    <>
      <PageHeader
        title="Commission Configuration"
        subtitle="Rates, base, upline rules and eligibility. Saving publishes a new version – historical records are never recalculated."
        crumbs={[{ label: 'Commission', to: '/commissions' }, { label: 'Configuration' }]}
        actions={
          <Button icon={<Send className="size-4" />} disabled={!isDirty} onClick={handleSubmit((v) => setPending(v))}>
            Publish as v{(versions[0]?.version ?? 0) + 1}
          </Button>
        }
      />
      <form className="grid gap-4 xl:grid-cols-3" onSubmit={handleSubmit((v) => setPending(v))} noValidate>
        <div className="space-y-4 xl:col-span-2">
          <Card>
            <CardHeader title="Level percentages" subtitle="Direct = selling broker’s own sale. Upline = override earned on the downline’s sales." />
            <CardBody>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px]">
                  <thead>
                    <tr className="text-left text-xs text-ink-3">
                      <th className="pb-2 font-medium">Level</th>
                      <th className="pb-2 font-medium">Direct commission</th>
                      <th className="pb-2 font-medium">Upline / team commission</th>
                    </tr>
                  </thead>
                  <tbody>
                    {BROKER_LEVELS.map((l, i) => (
                      <tr key={l} className="border-t border-line">
                        <td className="py-3 pr-4">
                          <span className="flex items-center gap-2">
                            <LevelBadge level={l} /> <span className="text-sm">{LEVEL_LABELS[l]}</span>
                          </span>
                          <input type="hidden" {...register(`rates.${i}.level` as const)} />
                        </td>
                        <td className="py-3 pr-4">
                          <TextField aria-label={`${l} direct percent`} suffix="%" inputMode="decimal" error={err(`rates.${i}.directPercent`)} {...register(`rates.${i}.directPercent` as const)} />
                        </td>
                        <td className="py-3">
                          <TextField aria-label={`${l} upline percent`} suffix="%" inputMode="decimal" disabled={!uplineOn} error={err(`rates.${i}.uplinePercent`)} {...register(`rates.${i}.uplinePercent` as const)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Rules" />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <TextField label="Policy name" required className="sm:col-span-2" error={err('name')} {...register('name')} />
              <SelectField
                label="Commission calculation base"
                className="sm:col-span-2"
                options={COMMISSION_BASES.map((b) => ({ value: b, label: COMMISSION_BASE_LABELS[b] }))}
                hint="Commission is never calculated from the full plot price automatically – choose the base explicitly."
                {...register('base')}
              />
              <Toggle label="Enable upline / team commission" description="Sponsors above the selling broker earn their level’s upline rate." {...register('uplineEnabled')} />
              <TextField label="Upline generations" inputMode="numeric" disabled={!uplineOn} hint="How many sponsors up the chain are paid." error={err('uplineDepth')} {...register('uplineDepth')} />
              <Toggle label="Require admin approval" description="Otherwise commission is auto-approved when generated." {...register('approvalRequired')} />
              <div />
              <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase sm:col-span-2">Eligibility conditions</p>
              <Toggle label="Booking must be approved" {...register('requireApprovedBooking')} />
              <Toggle label="Customer KYC must be verified" {...register('requireKycVerified')} />
              <Toggle label="Beneficiary must be active" description="Inactive brokers do not receive new commission." {...register('requireActiveBroker')} />
              <div className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs text-ink-2">
                <Info className="mt-0.5 size-4 shrink-0 text-navy-600" aria-hidden />
                Always enforced: only verified payments earn commission; one commission per payment per beneficiary; refunds and cancellations post reversals.
              </div>
              <TextAreaField label="Notes / approval reference" className="sm:col-span-2" placeholder="e.g. Board resolution dated…" {...register('notes')} />
            </CardBody>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Worked example" subtitle="Uses the values in the form" />
            <CardBody className="space-y-4">
              <TextField label={w.base === 'PLOT_PRICE_ON_FULL_PAYMENT' ? 'Plot price (fully paid)' : 'Verified payment received'} prefix="₹" inputMode="decimal" value={example} onChange={(e) => setExample(e.target.value)} />
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {exampleRows.map((r) => (
                  <li key={r.who} className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <span>
                      <span className="flex items-center gap-2 font-medium">
                        {r.who} <LevelBadge level={r.level} />
                      </span>
                      <span className="text-xs text-ink-3">
                        {r.kind} · {pctUnitsToString(r.pct)}%
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">{formatINR(applyPct(exPaise, r.pct), { exact: true })}</span>
                  </li>
                ))}
                <li className="flex items-center justify-between bg-slate-50 px-3 py-2.5 text-sm font-semibold">
                  <span>Total payout</span>
                  <span className="tabular-nums">{formatINR(exampleRows.reduce((s, r) => s + applyPct(exPaise, r.pct), 0), { exact: true })}</span>
                </li>
              </ul>
              <p className="text-xs text-ink-3">Example hierarchy: P1 seller → P2 sponsor → P3 team leader. Each beneficiary’s level is captured at calculation time.</p>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Version history" />
            <DataTable
              rows={versions}
              rowKey={(v) => v.id}
              columns={[
                { key: 'v', header: 'Version', cell: (v) => <span className="flex items-center gap-2 font-medium">v{v.version} {v.isActive && <Badge tone="green">Active</Badge>}</span> },
                { key: 'rates', header: 'P1 / P2 / P3', cell: (v) => <span className="tabular-nums">{v.rates.map((r) => pctUnitsToString(r.directPctUnits)).join(' / ')}%</span> },
                { key: 'used', header: 'Records', align: 'right', cell: (v) => v.recordsUsing },
                { key: 'when', header: 'Published', cell: (v) => <span className="text-xs">{formatDateTime(v.createdAt)}<br />{v.createdBy}</span> },
              ]}
            />
          </Card>
        </div>
      </form>
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        title={`Publish configuration v${(versions[0]?.version ?? 0) + 1}?`}
        confirmLabel="Publish"
        message="New verified payments will use these rules from now on. Existing commission records keep the version they were calculated with – nothing is recalculated."
        summary={
          pending && (
            <ul className="space-y-1 text-sm">
              {pending.rates.map((r) => (
                <li key={r.level} className="flex justify-between">
                  <span>{r.level} direct / upline</span>
                  <b className="tabular-nums">
                    {r.directPercent}% / {pending.uplineEnabled ? `${r.uplinePercent}%` : '—'}
                  </b>
                </li>
              ))}
            </ul>
          )
        }
        onConfirm={() => run(() => api.commissions.publishCommissionConfig(pending), (c) => `Configuration v${c.version} published`)}
      />
    </>
  );
}
