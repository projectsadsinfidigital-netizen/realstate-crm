import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { ArchiveRestore, ArrowLeft, ArrowUpDown, CalendarPlus, CheckCircle2, DoorClosed, Loader2, PauseCircle, PlayCircle, Power, Trash2, XCircle } from 'lucide-react';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { cn } from '@rems/ui/lib/utils';
import {
  humanize,
  LIMIT_INFO,
  registerCompanySchema,
  updateCompanySchema,
  type CompanyDetailDto,
  type CompanyMemberItem,
  type LimitKey,
  type PlanDto,
  type PublicPricing,
  type SubdomainCheckDto,
} from '@rems/shared-types';
import { OwnerCard } from '@rems/ui/features/OwnerCard';
import { UsageBars } from '@rems/ui/features/UsageBars';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { CompanyProfileFields, companyFormValues } from '@rems/ui/features/CompanyProfileFields';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

type RIn = z.input<typeof registerCompanySchema>;
type ROut = z.output<typeof registerCompanySchema>;

export function RegisterCompanyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pricing = useQuery({ queryKey: ['pricing'], queryFn: () => api.get<PublicPricing>('/plans') });
  const form = useForm<RIn, unknown, ROut>({
    resolver: zodResolver(registerCompanySchema),
    defaultValues: { companyName: '', slug: '', adminName: '', email: '', password: '', planCode: 'BASIC', billingCycle: 'MONTHLY' },
  });
  const m = useCrudMutation((v: ROut) => api.post('/companies', v), {
    success: 'Company registered with a trial subscription.',
    invalidate: [['companies'], ['platform-dashboard']],
    onSuccess: () => (form.reset(), onClose()),
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Register company"
      description="Creates the company, its owner login and a trial subscription. If the email already has a login it is linked."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Register
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Company name" required error={e.companyName?.message}>
          <Input {...form.register('companyName')} />
        </FormField>
        <FormField label="Subdomain" required error={e.slug?.message}>
          <Input {...form.register('slug')} />
        </FormField>
        <FormField label="Owner name" required error={e.adminName?.message}>
          <Input {...form.register('adminName')} />
        </FormField>
        <FormField label="Owner email" required error={e.email?.message}>
          <Input type="email" {...form.register('email')} />
        </FormField>
        <FormField label="Initial password" required error={e.password?.message}>
          <Input type="password" {...form.register('password')} autoComplete="new-password" />
        </FormField>
        <FormField label="Phone" error={e.phone?.message}>
          <Input {...form.register('phone')} />
        </FormField>
        <FormField label="Plan" required>
          <Select {...form.register('planCode')}>
            {pricing.data?.plans.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Billing cycle" required>
          <Select {...form.register('billingCycle')}>
            <option value="MONTHLY">Monthly</option>
            <option value="ANNUAL">Annual</option>
          </Select>
        </FormField>
      </div>
    </Dialog>
  );
}

type UIn = z.input<typeof updateCompanySchema>;
type UOut = z.output<typeof updateCompanySchema>;

export function CompanyAdminDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [action, setAction] = useState<'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | null>(null);
  const [lifecycle, setLifecycle] = useState<'ARCHIVE' | 'RESTORE' | null>(null);
  const [editing, setEditing] = useState(false);
  const [override, setOverride] = useState<LimitKey | null>(null);
  const [dialog, setDialog] = useState<'address' | 'extend' | 'plan' | null>(null);
  const q = useQuery({ queryKey: ['company', id], queryFn: () => api.get<CompanyDetailDto>(`/companies/${id}`) });
  const invalidate = [['company', id], ['companies'], ['platform-dashboard'], ['closure-requests']];
  const status = useCrudMutation((v: { status: string; reason: string }) => api.patch(`/companies/${id}/status`, v), {
    success: 'Company status changed.',
    invalidate,
    onSuccess: () => setAction(null),
  });
  const archive = useCrudMutation((reason: string) => api.post(`/companies/${id}/archive`, { reason }), {
    success: 'Company deleted. It can be restored any time.',
    invalidate,
    onSuccess: () => setLifecycle(null),
  });
  const restore = useCrudMutation((reason: string) => api.post(`/companies/${id}/restore`, { reason }), {
    success: 'Company restored.',
    invalidate,
    onSuccess: () => setLifecycle(null),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data!;
  const manage = can('platform:companies:manage');
  const canOverride = can('platform:subscriptions:manage');
  const u = c.usage;
  const archived = c.status === 'ARCHIVED';

  return (
    <>
      <Link to="/companies" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Companies
      </Link>
      <PageHeader
        title={c.name}
        description={`${c.slug} · registered ${formatDate(c.createdAt)} · viewing is recorded in the company's audit log`}
        actions={
          manage &&
          (archived ? (
            <Button onClick={() => setLifecycle('RESTORE')}>
              <ArchiveRestore /> Restore company
            </Button>
          ) : (
            <>
              {c.status !== 'ACTIVE' && (
                <Button variant="outline" onClick={() => setAction('ACTIVE')}>
                  <PlayCircle /> Activate
                </Button>
              )}
              {c.status === 'ACTIVE' && (
                <Button variant="outline" onClick={() => setAction('SUSPENDED')}>
                  <PauseCircle /> Suspend
                </Button>
              )}
              {c.status !== 'DEACTIVATED' && (
                <Button variant="outline" onClick={() => setAction('DEACTIVATED')}>
                  <Power /> Deactivate
                </Button>
              )}
              <Button variant="outline" className="text-red-700 hover:bg-red-50 hover:text-red-800" onClick={() => setLifecycle('ARCHIVE')}>
                <Trash2 /> Delete
              </Button>
              <Button onClick={() => setEditing(true)}>Edit</Button>
            </>
          ))
        }
      />
      {archived && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <Trash2 className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-semibold">Deleted{c.archivedAt ? ` on ${formatDate(c.archivedAt)}` : ''}</p>
            <p className="mt-0.5">
              {c.archiveReason ? `Reason: ${c.archiveReason}. ` : ''}Nobody from this company can sign in. All its records are kept and come back unchanged
              when you restore it.
            </p>
          </div>
        </div>
      )}
      {c.closureRequest && <ClosureRequestBanner company={c} canDecide={manage} />}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Company</CardTitle>
            <StatusBadge status={c.status} />
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <div className="mb-2 flex items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2">
              <span className="min-w-0 truncate">
                <span className="text-slate-600">Address </span>
                <span className="font-mono font-medium text-slate-900">{c.slug}</span>
              </span>
              {can('platform:domains:manage') && !archived && (
                <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={() => setDialog('address')}>
                  Change
                </Button>
              )}
            </div>
            <p>{c.legalName ?? c.name}</p>
            {c.gstin && <p>GSTIN {c.gstin}</p>}
            <p className="text-muted-foreground">{[c.address, c.city, c.state, c.pincode].filter(Boolean).join(', ') || 'No address'}</p>
            <p className="text-muted-foreground">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Subscription</CardTitle>
            {c.subscription && <StatusBadge status={c.subscription.status} />}
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            {c.subscription ? (
              <>
                <p>
                  {c.subscription.plan.name} · {humanize(c.subscription.billingCycle)} · {formatINR(c.subscription.priceSnapshot)}
                </p>
                <p className="text-muted-foreground">
                  {c.subscription.status === 'TRIAL' ? 'Trial ends' : 'Period ends'} {formatDate(c.subscription.currentPeriodEnd)}
                </p>
                {c.subscription.graceEndsAt && <p className="text-muted-foreground">Grace until {formatDate(c.subscription.graceEndsAt)}</p>}
                {canOverride && !archived && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button size="sm" variant="outline" onClick={() => setDialog('extend')}>
                      <CalendarPlus /> Extend
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setDialog('plan')}>
                      <ArrowUpDown /> Change plan
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted-foreground">No subscription</p>
            )}
          </CardContent>
        </Card>
        <CompanyOwner company={c} canTransfer={manage} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Package limits &amp; usage</CardTitle>
            <CardDescription>
              {u.planName ? `${u.planName} plan values` : 'No plan'} unless a custom limit is set for this company. Lowering a limit never deletes data – it only
              blocks new records.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <UsageBars
              usage={u}
              action={(k) =>
                canOverride && (
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setOverride(k)}>
                    Change
                  </Button>
                )
              }
            />
          </CardContent>
        </Card>
        <LimitHistory companyId={c.id} />
      </div>
      {dialog === 'address' && <AddressDialog company={c} onClose={() => setDialog(null)} />}
      {dialog === 'extend' && <ExtendDialog company={c} onClose={() => setDialog(null)} />}
      {dialog === 'plan' && <ChangePlanDialog company={c} onClose={() => setDialog(null)} />}
      {override && <LimitOverrideDialog company={c} limitKey={override} onClose={() => setOverride(null)} />}
      {editing && <EditCompanyDialog company={c} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={!!action}
        title={`${action === 'ACTIVE' ? 'Activate' : action === 'SUSPENDED' ? 'Suspend' : 'Deactivate'} ${c.name}?`}
        message={
          action === 'ACTIVE'
            ? 'Users of this company can sign in again.'
            : 'Users of this company will not be able to sign in. No data is deleted.'
        }
        confirmLabel="Confirm"
        destructive={action !== 'ACTIVE'}
        requireReason
        pending={status.isPending}
        onConfirm={(reason) => action && status.mutate({ status: action, reason })}
        onClose={() => setAction(null)}
      />
      <ConfirmDialog
        open={!!lifecycle}
        title={lifecycle === 'ARCHIVE' ? `Delete ${c.name}?` : `Restore ${c.name}?`}
        message={
          lifecycle === 'ARCHIVE' ? (
            <div className="space-y-2">
              <p>The company is removed from the company list and nobody from it can sign in.</p>
              <p className="text-muted-foreground">
                Nothing is erased – customers, bookings, payments and invoices are kept, and you can restore the company from <b>Companies → Deleted</b>.
              </p>
            </div>
          ) : (
            'The company becomes active again and its users can sign in with all their data as it was.'
          )
        }
        confirmLabel={lifecycle === 'ARCHIVE' ? 'Delete company' : 'Restore'}
        destructive={lifecycle === 'ARCHIVE'}
        requireReason
        pending={archive.isPending || restore.isPending}
        onConfirm={(reason) => (lifecycle === 'ARCHIVE' ? archive.mutate(reason) : restore.mutate(reason))}
        onClose={() => setLifecycle(null)}
      />
    </>
  );
}

/** Shows the owner's closure request; a pending one can be approved (→ deactivated) or rejected. */
function ClosureRequestBanner({ company, canDecide }: { company: CompanyDetailDto; canDecide: boolean }) {
  const r = company.closureRequest!;
  const [deciding, setDeciding] = useState<'APPROVE' | 'REJECT' | null>(null);
  const m = useCrudMutation((v: { decision: 'APPROVE' | 'REJECT'; note: string }) => api.post(`/companies/closure-requests/${r.id}/decision`, { decision: v.decision, note: v.note || undefined }), {
    success: 'Decision saved.',
    invalidate: [['company', company.id], ['companies'], ['closure-requests'], ['platform-dashboard']],
    onSuccess: () => setDeciding(null),
  });
  if (r.status === 'CANCELLED') return null;
  const pending = r.status === 'PENDING';
  return (
    <div
      className={
        pending
          ? 'mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950'
          : 'mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-800'
      }
    >
      <div className="flex min-w-0 items-start gap-3">
        <DoorClosed className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="font-semibold">
            {pending ? 'The owner has asked to close this company' : `Closure request ${r.status.toLowerCase()}`}
            <span className="font-normal"> · {formatDate(r.createdAt)}</span>
          </p>
          <p className="mt-0.5">
            “{r.reason}” — {r.requestedBy.fullName} ({r.requestedBy.email})
          </p>
          {!pending && (r.decisionNote || r.decidedByEmail) && (
            <p className="mt-0.5 text-slate-600">
              {r.decisionNote ? `Note: ${r.decisionNote}` : ''}
              {r.decidedByEmail ? ` · by ${r.decidedByEmail}` : ''}
            </p>
          )}
        </div>
      </div>
      {pending && canDecide && (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setDeciding('REJECT')}>
            Reject
          </Button>
          <Button size="sm" onClick={() => setDeciding('APPROVE')}>
            Approve &amp; deactivate
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={deciding === 'APPROVE'}
        title={`Close ${company.name}?`}
        message="The company is deactivated: nobody from it can sign in. All data is kept. You can delete (archive) it afterwards if you want it out of the list."
        confirmLabel="Approve & deactivate"
        destructive
        pending={m.isPending}
        onConfirm={(note) => m.mutate({ decision: 'APPROVE', note })}
        onClose={() => setDeciding(null)}
      />
      <ConfirmDialog
        open={deciding === 'REJECT'}
        title="Reject the closure request?"
        message="The company stays active. The owner is notified with your note."
        confirmLabel="Reject request"
        requireReason
        pending={m.isPending}
        onConfirm={(note) => m.mutate({ decision: 'REJECT', note })}
        onClose={() => setDeciding(null)}
      />
    </div>
  );
}

// ------------------------------------------------------------------ address & subscription dialogs

const invalidateCompany = (id: string) => [['company', id], ['companies'], ['subdomains'], ['platform-dashboard'], ['platform-reports']];

function ReasonField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <FormField label="Reason" required hint="Saved in the company's audit log">
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </FormField>
  );
}

/** Change <slug>.yourdomain.com with a live availability check. */
function AddressDialog({ company, onClose }: { company: CompanyDetailDto; onClose: () => void }) {
  const [slug, setSlug] = useState(company.slug);
  const [reason, setReason] = useState('');
  const clean = slug.trim().toLowerCase();
  const term = useDebounced(clean);
  const check = useQuery({
    queryKey: ['subdomain-check', term, company.id],
    queryFn: () => api.get<SubdomainCheckDto>(`/platform/subdomains/check?slug=${encodeURIComponent(term)}&companyId=${company.id}`),
    enabled: term.length >= 3 && term !== company.slug,
  });
  const m = useCrudMutation(() => api.patch(`/companies/${company.id}/subdomain`, { slug: clean, reason }), {
    success: 'Address changed. The old address stays reserved for this company.',
    invalidate: invalidateCompany(company.id),
    onSuccess: onClose,
  });
  const ok = check.data?.slug === clean && check.data.available;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Change workspace address"
      description={`Currently ${company.slug}. Users sign in at the new address straight away; the old one stops working.`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={!ok || reason.trim().length < 3 || m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Change address
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <FormField label="New address" required>
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} className="font-mono" autoFocus />
        </FormField>
        {clean !== company.slug && clean.length >= 3 && (
          <p className={cn('flex items-center gap-1.5 text-sm', check.isFetching ? 'text-slate-500' : ok ? 'text-emerald-700' : 'text-red-700')}>
            {check.isFetching ? (
              <Loader2 className="size-4 animate-spin" />
            ) : ok ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <XCircle className="size-4" />
            )}
            {check.isFetching ? 'Checking…' : ok ? 'Available' : (check.data?.problem ?? '')}
          </p>
        )}
        <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
          The old address <b className="font-mono">{company.slug}</b> stays reserved for this company, so nobody else can take it. Release it later on the
          Subdomains page if needed.
        </p>
        <ReasonField value={reason} onChange={setReason} placeholder="e.g. Company renamed" />
      </div>
    </Dialog>
  );
}

function ExtendDialog({ company, onClose }: { company: CompanyDetailDto; onClose: () => void }) {
  const s = company.subscription!;
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState('');
  const end = new Date(s.currentPeriodEnd);
  const base = end.getTime() > Date.now() ? end : new Date();
  const newEnd = new Date(base.getTime() + days * 86_400_000);
  const m = useCrudMutation(() => api.post(`/companies/${company.id}/subscription/extend`, { days, reason }), {
    success: 'Subscription extended.',
    invalidate: invalidateCompany(company.id),
    onSuccess: onClose,
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Extend subscription"
      description={`${s.plan.name} · ${humanize(s.status)} · ends ${formatDate(s.currentPeriodEnd)}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={days < 1 || reason.trim().length < 3 || m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Extend
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap gap-2">
          {[7, 14, 30, 90, 365].map((d) => (
            <Button key={d} size="sm" variant={days === d ? 'default' : 'outline'} onClick={() => setDays(d)}>
              {d === 365 ? '1 year' : `${d} days`}
            </Button>
          ))}
        </div>
        <FormField label="Days to add">
          <Input type="number" min={1} max={730} value={days} onChange={(e) => setDays(Math.max(0, Math.min(730, Math.floor(Number(e.target.value) || 0))))} />
        </FormField>
        <p className="rounded-md bg-slate-50 px-3 py-2 text-slate-700">
          New end date: <b>{formatDate(newEnd.toISOString())}</b>
          {end.getTime() <= Date.now() && ' (counted from today, because the period has already ended)'}. No invoice or payment is created.
          {(s.status === 'EXPIRED' || s.status === 'PAST_DUE') && ' The company gets full access again.'}
        </p>
        <ReasonField value={reason} onChange={setReason} placeholder="e.g. Compensation for downtime" />
      </div>
    </Dialog>
  );
}

function ChangePlanDialog({ company, onClose }: { company: CompanyDetailDto; onClose: () => void }) {
  const s = company.subscription!;
  const plans = useQuery({ queryKey: ['admin-plans'], queryFn: () => api.get<{ data: PlanDto[] }>('/platform/plans') });
  const [planCode, setPlanCode] = useState(s.plan.code);
  const [cycle, setCycle] = useState<'MONTHLY' | 'ANNUAL'>(s.billingCycle as 'MONTHLY' | 'ANNUAL');
  const [reason, setReason] = useState('');
  const options = (plans.data?.data ?? []).filter((p) => p.status !== 'ARCHIVED');
  const chosen = options.find((p) => p.code === planCode);
  const same = planCode === s.plan.code && cycle === s.billingCycle;
  const m = useCrudMutation(() => api.post(`/companies/${company.id}/subscription/plan`, { planCode, billingCycle: cycle, reason }), {
    success: 'Plan changed. New limits apply now.',
    invalidate: invalidateCompany(company.id),
    onSuccess: onClose,
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Change plan"
      description={`Now: ${s.plan.name} · ${humanize(s.billingCycle)} · ${formatINR(s.priceSnapshot)}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={same || !chosen || reason.trim().length < 3 || m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Change plan
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <FormField label="Plan">
          <Select value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
            {options.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
                {p.status !== 'ACTIVE' ? ` (${humanize(p.status)})` : ''}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Billing cycle">
          <Select value={cycle} onChange={(e) => setCycle(e.target.value as 'MONTHLY' | 'ANNUAL')}>
            <option value="MONTHLY">Monthly</option>
            <option value="ANNUAL">Annual</option>
          </Select>
        </FormField>
        {chosen && (
          <p className="rounded-md bg-slate-50 px-3 py-2 text-slate-700">
            New price: <b>{formatINR(cycle === 'ANNUAL' ? chosen.annualPrice : chosen.monthlyPrice)}</b> / {cycle === 'ANNUAL' ? 'year' : 'month'} from the next
            renewal. The change applies now, with the new plan's limits and modules. The current period end stays {formatDate(s.currentPeriodEnd)}; no charge,
            refund or proration is created.
          </p>
        )}
        <ReasonField value={reason} onChange={setReason} placeholder="e.g. Upgrade agreed on call" />
      </div>
    </Dialog>
  );
}

/** Set a custom value for one limit (number, unlimited or not included), or go back to the plan value. */
function LimitOverrideDialog({ company, limitKey, onClose }: { company: CompanyDetailDto; limitKey: LimitKey; onClose: () => void }) {
  const u = company.usage;
  const info = LIMIT_INFO[limitKey];
  const current = u.overrides[limitKey];
  const [mode, setMode] = useState<'NUMBER' | 'UNLIMITED' | 'PLAN'>(current ? (current.max === null ? 'UNLIMITED' : 'NUMBER') : 'NUMBER');
  const [max, setMax] = useState(current?.max ?? u.limits[limitKey] ?? u.used[limitKey]);
  const [reason, setReason] = useState('');
  const [temporary, setTemporary] = useState(!!current?.until);
  const [until, setUntil] = useState(current?.until ?? '');
  const today = new Date().toISOString().slice(0, 10);
  const m = useCrudMutation(
    () =>
      api.patch(
        `/companies/${company.id}/limits`,
        mode === 'PLAN'
          ? { action: 'CLEAR', key: limitKey, reason }
          : { action: 'SET', key: limitKey, max: mode === 'UNLIMITED' ? null : max, reason, until: temporary && until ? until : null },
      ),
    { success: 'Limit updated.', invalidate: [['company', company.id], ['limit-history', company.id]], onSuccess: onClose },
  );
  const plan = u.planLimits[limitKey];
  const below = mode === 'NUMBER' && max < u.used[limitKey];
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${info.label} for ${company.name}`}
      description={`In use: ${u.used[limitKey].toLocaleString('en-IN')}${limitKey === 'storageMb' ? ' MB' : ''} · plan value: ${plan === null ? 'unlimited' : plan === 0 ? 'not included' : plan}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => m.mutate(undefined)}
            disabled={m.isPending || reason.trim().length < 3 || (mode === 'PLAN' && !current) || (mode !== 'PLAN' && temporary && !until)}
          >
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-2">
          {(
            [
              ['NUMBER', 'Custom number'],
              ['UNLIMITED', 'Unlimited for this company'],
              ['PLAN', 'Use the plan value'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} disabled={value === 'PLAN' && !current} />
              {label}
              {value === 'PLAN' && !current && <span className="text-xs text-slate-400">(already)</span>}
            </label>
          ))}
        </div>
        {mode === 'NUMBER' && (
          <FormField label={`Maximum ${info.unit}`} hint="0 = not included">
            <Input type="number" min={0} value={max} onChange={(e) => setMax(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
          </FormField>
        )}
        {below && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
            This is below current use. Existing records stay; the company cannot add new ones until use drops below the limit.
          </p>
        )}
        {mode !== 'PLAN' && (
          <div className="space-y-2 rounded-md border border-slate-200 p-3">
            <label className="flex items-center gap-2 font-medium text-slate-800">
              <input type="checkbox" checked={temporary} onChange={(e) => setTemporary(e.target.checked)} /> Temporary extra capacity
            </label>
            {temporary && (
              <FormField label="Applies until (last day)" hint="After this day the plan value applies again automatically.">
                <Input type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} />
              </FormField>
            )}
          </div>
        )}
        <FormField label="Reason" required hint="Saved in the company's audit log">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Agreed extra projects until renewal" />
        </FormField>
      </div>
    </Dialog>
  );
}

interface LimitHistoryRow {
  id: string;
  action: string;
  actorEmail: string | null;
  metadata: { limit?: LimitKey; from?: number | null; to?: number | null; reason?: string; until?: string | null };
  createdAt: string;
}

function LimitHistory({ companyId }: { companyId: string }) {
  const q = useQuery({ queryKey: ['limit-history', companyId], queryFn: () => api.get<{ data: LimitHistoryRow[] }>(`/companies/${companyId}/limits/history`) });
  const v = (n: number | null | undefined) => (n === null || n === undefined ? 'unlimited' : n === 0 ? 'not included' : n.toLocaleString('en-IN'));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Limit changes</CardTitle>
      </CardHeader>
      {!q.data?.data.length ? (
        <p className="px-5 py-6 text-sm text-slate-600">No custom limits have been set.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.data.map((h) => (
            <li key={h.id} className="px-5 py-3 text-sm">
              <p className="font-medium text-slate-800">
                {h.metadata.limit ? LIMIT_INFO[h.metadata.limit].label : 'Limit'}: {v(h.metadata.from)} → {v(h.metadata.to)}
                {h.action === 'TENANT_LIMIT_OVERRIDE_CLEARED' && <span className="font-normal text-slate-600"> (back to plan)</span>}
                {h.metadata.until && <span className="font-normal text-slate-600"> until {formatDate(h.metadata.until)}</span>}
              </p>
              <p className="text-xs text-slate-600">
                {h.metadata.reason} · {h.actorEmail ?? 'system'} · {formatDate(h.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Owner of the company; the Super Admin can hand ownership to another active team member. */
function CompanyOwner({ company, canTransfer }: { company: CompanyDetailDto; canTransfer: boolean }) {
  const members = useQuery({
    queryKey: ['company', company.id, 'members'],
    queryFn: () => api.get<{ data: CompanyMemberItem[] }>(`/companies/${company.id}/users`),
    enabled: canTransfer,
  });
  const candidates = (members.data?.data ?? []).filter((m) => m.memberKind === 'ADMIN' && m.status === 'ACTIVE');
  const m = useCrudMutation((v: { userId: string; reason: string }) => api.patch(`/companies/${company.id}/owner`, { userId: v.userId, reason: v.reason || undefined }), {
    success: 'Owner changed.',
    invalidate: [['company', company.id]],
  });
  return (
    <OwnerCard
      owner={company.owner}
      candidates={candidates}
      canTransfer={canTransfer}
      pending={m.isPending}
      note="Full control of the workspace. Changes are audited."
      onTransfer={(userId, reason, done) => m.mutate({ userId, reason }, { onSuccess: done })}
    />
  );
}

function EditCompanyDialog({ company, onClose }: { company: CompanyDetailDto; onClose: () => void }) {
  const form = useForm<UIn, unknown, UOut>({ resolver: zodResolver(updateCompanySchema), values: companyFormValues(company) });
  const m = useCrudMutation((v: UOut) => api.patch(`/companies/${company.id}`, v), {
    success: 'Company updated.',
    invalidate: [['company', company.id], ['companies']],
    onSuccess: onClose,
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${company.name}`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <CompanyProfileFields form={form} />
    </Dialog>
  );
}
