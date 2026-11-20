import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Loader2, Pencil, Play } from 'lucide-react';
import {
  PLAN_MODULES,
  PLAN_STATUSES,
  annualSavings,
  humanize,
  platformSettingsSchema,
  type Paginated,
  LIMIT_INFO,
  LIMIT_KEYS,
  SAMPLE_PLAN_LIMITS,
  type LimitKey,
  type PlanDto,
  type PlanModule,
  type PlatformSettings,
  type SubscriptionDto,
  type SubscriptionPaymentDto,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatINR } from '@rems/utils/format';
import { formatDate, formatDateTime } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

// ------------------------------------------------------------------ plans

export function PlansAdminPage() {
  const [editing, setEditing] = useState<PlanDto | null>(null);
  const q = useQuery({ queryKey: ['admin-plans'], queryFn: () => api.get<{ data: PlanDto[] }>('/platform/plans') });
  const lim = (v: number | null) => (v === null ? '∞' : v === 0 ? 'none' : v.toLocaleString('en-IN'));
  return (
    <>
      <PageHeader title="Plans" description="Prices, limits and modules. Changes apply to new purchases; existing subscriptions keep their price." />
      <Card>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Plan</Th>
                <Th className="text-right">Monthly</Th>
                <Th className="text-right">Annual</Th>
                <Th className="text-right">Savings</Th>
                <Th>Limits (users/brokers/projects/properties/MB)</Th>
                <Th>Modules</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data!.data.map((p) => (
                <tr key={p.id}>
                  <Td className="font-medium">
                    {p.name}
                    <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
                  </Td>
                  <Td className="text-right">{formatINR(p.monthlyPrice, { decimals: false })}</Td>
                  <Td className="text-right">{formatINR(p.annualPrice, { decimals: false })}</Td>
                  <Td className="text-right text-emerald-700">{formatINR(p.annualSavings, { decimals: false })}</Td>
                  <Td className="text-xs">
                    {LIMIT_KEYS.map((k) => `${LIMIT_INFO[k].label}: ${lim(p.limits[k])}`).join(' · ')}
                  </Td>
                  <Td className="max-w-48 text-xs">{p.modules === null ? 'All' : p.modules.join(', ')}</Td>
                  <Td>
                    <StatusBadge status={p.status} />
                  </Td>
                  <Td>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>
                      <Pencil /> Edit
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {editing && <PlanDialog plan={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function PlanDialog({ plan, onClose }: { plan: PlanDto; onClose: () => void }) {
  const [v, setV] = useState({
    name: plan.name,
    description: plan.description ?? '',
    monthlyPrice: plan.monthlyPrice,
    annualPrice: plan.annualPrice,
    limits: { ...plan.limits },
    supportLevel: plan.supportLevel ?? '',
    status: plan.status,
    sortOrder: plan.sortOrder,
    modules: plan.modules,
  });
  const m = useCrudMutation(() => api.patch(`/plans/${plan.id}`, v), {
    success: 'Plan saved.',
    invalidate: [['admin-plans'], ['pricing']],
    onSuccess: onClose,
  });
  const num = (k: LimitKey) => (
    <FormField label={`${LIMIT_INFO[k].label}${k === 'storageMb' ? ' (MB)' : ''}`} hint="Empty = unlimited · 0 = not included">
      <Input
        type="number"
        min={0}
        placeholder="Unlimited"
        value={v.limits[k] ?? ''}
        onChange={(e) =>
          setV({ ...v, limits: { ...v.limits, [k]: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value))) } })
        }
      />
    </FormField>
  );
  let savings = '';
  try {
    savings = annualSavings(v.monthlyPrice, v.annualPrice);
  } catch {
    savings = '—';
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${plan.name}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="Name" required>
          <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </FormField>
        <FormField label="Monthly price (₹, excl. GST)" required>
          <Input inputMode="decimal" value={v.monthlyPrice} onChange={(e) => setV({ ...v, monthlyPrice: e.target.value })} />
        </FormField>
        <FormField label="Annual price (₹, excl. GST)" required hint={`Saves ${savings === '—' ? '—' : formatINR(savings, { decimals: false })} vs monthly`}>
          <Input inputMode="decimal" value={v.annualPrice} onChange={(e) => setV({ ...v, annualPrice: e.target.value })} />
        </FormField>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4 sm:col-span-3">
          <span className="text-sm font-semibold text-slate-800">Package limits</span>
          <span className="text-xs text-slate-600">Fill with sample values:</span>
          {(Object.keys(SAMPLE_PLAN_LIMITS) as (keyof typeof SAMPLE_PLAN_LIMITS)[]).map((s) => (
            <Button key={s} type="button" size="sm" variant="outline" onClick={() => setV({ ...v, limits: { ...SAMPLE_PLAN_LIMITS[s] } })}>
              {humanize(s)}
            </Button>
          ))}
        </div>
        {LIMIT_KEYS.map((k) => (
          <div key={k}>{num(k)}</div>
        ))}
        <FormField label="Support level">
          <Input value={v.supportLevel} onChange={(e) => setV({ ...v, supportLevel: e.target.value })} placeholder="Email, priority…" />
        </FormField>
        <FormField label="Status">
          <Select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as PlanDto['status'] })}>
            {PLAN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Description" className="sm:col-span-3">
          <Textarea value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </FormField>
        <div className="sm:col-span-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={v.modules === null} onChange={(e) => setV({ ...v, modules: e.target.checked ? null : [...PLAN_MODULES] })} />
            All modules included
          </label>
          {v.modules !== null && (
            <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
              {PLAN_MODULES.map((mod) => (
                <label key={mod} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={v.modules!.includes(mod)}
                    onChange={(e) =>
                      setV({ ...v, modules: e.target.checked ? [...(v.modules as PlanModule[]), mod] : (v.modules as PlanModule[]).filter((x) => x !== mod) })
                    }
                  />
                  {humanize(mod.replace(/-/g, '_'))}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ subscriptions & payments

type SubRow = SubscriptionDto & { company: { id: string; name: string; slug: string } };

export function SubscriptionsAdminPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const term = useDebounced(search);
  const { can } = useAuth();
  const job = useCrudMutation(() => api.post<{ trialsExpired: number; movedToPastDue: number; expired: number }>('/platform/jobs/subscription-lifecycle', {}), {
    invalidate: [['admin-subs'], ['platform-dashboard']],
    success: 'Expiry check complete.',
  });
  const q = useQuery({
    queryKey: ['admin-subs', page, status, term],
    queryFn: () => api.get<Paginated<SubRow>>(`/platform/subscriptions${qs({ page, pageSize: 25, status, search: term })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title="Subscriptions"
        description="Every subscription period, newest first. Expiry and grace are checked hourly."
        actions={
          can('platform:subscriptions:manage') && (
            <Button variant="outline" onClick={() => job.mutate(undefined)} disabled={job.isPending}>
              <Play /> Run expiry check now
            </Button>
          )
        }
      />
      <Card>
        <div className="flex gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Company name" />
          <Select className="w-44" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
            <option value="">All statuses</option>
            {['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'SUSPENDED', 'CANCELLED'].map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No subscriptions" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Company</Th>
                  <Th>Plan</Th>
                  <Th className="text-right">Price</Th>
                  <Th>Period</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((s) => (
                  <tr key={s.id}>
                    <Td>
                      <Link to={`/companies/${s.company.id}`} className="font-medium text-primary hover:underline">
                        {s.company.name}
                      </Link>
                    </Td>
                    <Td>
                      {s.plan.name} · {humanize(s.billingCycle)}
                    </Td>
                    <Td className="text-right">{formatINR(s.priceSnapshot, { decimals: false })}</Td>
                    <Td className="text-xs">
                      {formatDate(s.currentPeriodStart)} – {formatDate(s.currentPeriodEnd)}
                      {s.graceEndsAt && <div className="text-amber-700">grace until {formatDate(s.graceEndsAt)}</div>}
                    </Td>
                    <Td>
                      <StatusBadge status={s.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

export function PaymentsAdminPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const q = useQuery({
    queryKey: ['admin-payments', page, status],
    queryFn: () => api.get<Paginated<SubscriptionPaymentDto>>(`/platform/payments${qs({ page, pageSize: 25, status })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Subscription payments" description="All checkouts and their outcome." />
      <Card>
        <div className="border-b border-border p-4">
          <Select className="w-44" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
            <option value="">All statuses</option>
            {['CREATED', 'SUCCESS', 'FAILED', 'REFUNDED'].map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No payments" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Company</Th>
                  <Th>Plan</Th>
                  <Th className="text-right">Amount</Th>
                  <Th className="text-right">GST</Th>
                  <Th className="text-right">Total</Th>
                  <Th>Status</Th>
                  <Th>Invoice</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((p) => (
                  <tr key={p.id}>
                    <Td className="whitespace-nowrap text-xs">{formatDateTime(p.createdAt)}</Td>
                    <Td>
                      <Link to={`/companies/${p.companyId}`} className="text-primary hover:underline">
                        {p.companyName}
                      </Link>
                    </Td>
                    <Td>
                      {p.planName} · {humanize(p.billingCycle)}
                    </Td>
                    <Td className="text-right">{formatINR(p.amount)}</Td>
                    <Td className="text-right">{formatINR(p.taxAmount)}</Td>
                    <Td className="text-right font-medium">{formatINR(p.totalAmount)}</Td>
                    <Td>
                      <StatusBadge status={p.status} />
                      {p.failureReason && <p className="text-xs text-muted-foreground">{p.failureReason}</p>}
                    </Td>
                    <Td className="font-mono text-xs">{p.invoiceNumber ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ settings

type SIn = z.input<typeof platformSettingsSchema>;

export function PlatformSettingsPage() {
  const q = useQuery({ queryKey: ['platform-settings'], queryFn: () => api.get<PlatformSettings>('/platform/settings') });
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState error={q.error} />;
  return <SettingsForm initial={q.data!} />;
}

function SettingsForm({ initial }: { initial: PlatformSettings }) {
  const form = useForm<SIn, unknown, PlatformSettings>({ resolver: zodResolver(platformSettingsSchema), values: initial });
  const m = useCrudMutation((v: PlatformSettings) => api.put('/platform/settings', v), {
    success: 'Settings saved.',
    invalidate: [['platform-settings'], ['pricing']],
  });
  const e = form.formState.errors;
  const int = { setValueAs: (v: string) => (v === '' ? undefined : Number(v)) };
  return (
    <>
      <PageHeader title="Platform settings" description="Apply to new trials, renewals and checkouts. All changes are audited." />
      <Card>
        <CardContent className="grid gap-5 py-5 sm:grid-cols-2">
          <FormField label="Free trial (days)" error={e.trialDays?.message} hint="0 = no trial; companies must pay before using the app">
            <Input type="number" min={0} {...form.register('trialDays', int)} />
          </FormField>
          <FormField label="Grace period after a missed renewal (days)" error={e.graceDays?.message} hint="Full access while PAST_DUE; then read-only">
            <Input type="number" min={0} {...form.register('graceDays', int)} />
          </FormField>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" {...form.register('gstEnabled')} /> Charge GST on subscriptions
          </label>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" {...form.register('gstInclusive')} /> Plan prices already include GST
          </label>
          <FormField label="GST rate (%)" error={e.gstRatePercent?.message}>
            <Input inputMode="decimal" {...form.register('gstRatePercent')} />
          </FormField>
          <div />
          <FormField label="Seller name (on invoices)" error={e.sellerName?.message}>
            <Input {...form.register('sellerName')} />
          </FormField>
          <FormField label="Seller GSTIN" error={e.sellerGstin?.message}>
            <Input {...form.register('sellerGstin')} />
          </FormField>
          <FormField label="Seller address" className="sm:col-span-2" error={e.sellerAddress?.message}>
            <Textarea {...form.register('sellerAddress')} />
          </FormField>
          <p className="text-sm font-semibold sm:col-span-2">
            Public contact details <span className="font-normal text-muted-foreground">– shown on the website's Contact, Terms and Privacy pages (with the seller name and address above)</span>
          </p>
          <FormField label="Support email" error={e.supportEmail?.message}>
            <Input type="email" {...form.register('supportEmail')} />
          </FormField>
          <FormField label="Support phone" error={e.supportPhone?.message}>
            <Input inputMode="tel" {...form.register('supportPhone')} />
          </FormField>
          <FormField label="WhatsApp number" error={e.supportWhatsapp?.message} hint="With country code, e.g. 919876543210">
            <Input inputMode="tel" {...form.register('supportWhatsapp')} />
          </FormField>
          <div className="flex justify-end sm:col-span-2">
            <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
              {m.isPending && <Loader2 className="animate-spin" />} Save settings
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
