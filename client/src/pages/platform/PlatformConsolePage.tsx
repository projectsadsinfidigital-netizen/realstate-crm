import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Building2, Copy, ExternalLink, IndianRupee, Inbox, KeyRound, LogOut, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { BILLING_CYCLES, PLANS, planById, type BillingCycle, type PlanId } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR, formatINRCompact } from '@/lib/money';
import { cn, formatAgo, formatDate, formatMobile } from '@/lib/format';
import { Tabs } from '@/components/ui/Page';
import { Card, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField, Toggle } from '@/components/ui/Field';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { EmptyState, PageLoader } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';

type Tenants = Awaited<ReturnType<typeof api.platform.listTenants>>;
type TenantRow = Tenants['tenants'][number];
type Enquiry = Awaited<ReturnType<typeof api.platform.listEnquiries>>[number];

/** Readable starting password, e.g. "Rajinfra@4821". */
function suggestPassword(company: string) {
  const word = (company.replace(/[^a-z]/gi, '').slice(0, 8) || 'Estate').toLowerCase();
  return `${word[0]!.toUpperCase()}${word.slice(1)}@${Math.floor(1000 + Math.random() * 9000)}`;
}

function loginText(company: string, email: string, password: string) {
  return [
    `Welcome to EstatePro, ${company}!`,
    '',
    `Sign in: ${window.location.origin}/login`,
    `Email: ${email}`,
    `Password: ${password}`,
    '',
    'Please change your password after your first sign-in.',
  ].join('\n');
}

// ---------------------------------------------------------------- create company
function CreateCompanyModal({ open, onClose, enquiry, onCreated }: { open: boolean; onClose: () => void; enquiry?: Enquiry; onCreated: (r: { companyName: string; email: string; password: string }) => void }) {
  const { run, busy, fieldErrors } = useAction();
  const blank = { companyName: '', ownerName: '', ownerEmail: '', ownerMobile: '', city: '', plan: 'COMMERCIAL' as PlanId, cycle: 'YEARLY' as BillingCycle, startAs: 'PAID' as 'PAID' | 'TRIAL', paymentReference: '', password: '', withDefaults: true, notes: '' };
  const [f, setF] = useState(blank);
  useEffect(() => {
    if (!open) return;
    const company = enquiry?.companyName ?? '';
    setF({
      ...blank,
      companyName: company,
      ownerName: enquiry?.name ?? '',
      ownerEmail: enquiry?.email ?? '',
      ownerMobile: enquiry?.mobile ?? '',
      city: enquiry?.city ?? '',
      plan: enquiry?.plan ?? 'COMMERCIAL',
      cycle: enquiry?.cycle ?? 'YEARLY',
      password: suggestPassword(company),
      notes: enquiry?.message ?? '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, enquiry]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const p = planById(f.plan);
  const submit = async () => {
    await run(() => api.platform.createTenant({ ...f, enquiryId: enquiry?.id }), (r) => `${r.companyName} is ready`);
    onCreated({ companyName: f.companyName, email: f.ownerEmail.trim().toLowerCase(), password: f.password });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Create company account"
      description="Creates a separate, empty CRM for this company with its own admin login."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Create account
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase sm:col-span-2">Company</p>
        <TextField label="Company name" required value={f.companyName} onChange={set('companyName')} error={fieldErrors.companyName} />
        <TextField label="City" value={f.city} onChange={set('city')} />
        <p className="mt-2 text-xs font-semibold tracking-wide text-ink-3 uppercase sm:col-span-2">Owner (company admin login)</p>
        <TextField label="Owner name" required value={f.ownerName} onChange={set('ownerName')} error={fieldErrors.ownerName} />
        <TextField label="Mobile" required prefix="+91" inputMode="tel" value={f.ownerMobile} onChange={set('ownerMobile')} error={fieldErrors.ownerMobile} />
        <TextField label="Login email" type="email" required value={f.ownerEmail} onChange={set('ownerEmail')} error={fieldErrors.ownerEmail} />
        <TextField label="Starting password" required value={f.password} onChange={set('password')} error={fieldErrors.password} hint="Shared with the owner; they should change it after signing in." />
        <p className="mt-2 text-xs font-semibold tracking-wide text-ink-3 uppercase sm:col-span-2">Plan</p>
        <SelectField label="Plan" value={f.plan} onChange={set('plan')} options={PLANS.map((x) => ({ value: x.id, label: x.name }))} />
        <SelectField label="Billing" value={f.cycle} onChange={set('cycle')} options={BILLING_CYCLES.map((c) => ({ value: c, label: c === 'YEARLY' ? `Yearly · ${formatINR(p.yearlyPaise)}` : `Monthly · ${formatINR(p.monthlyPaise)}` }))} />
        <SelectField
          label="Start as"
          value={f.startAs}
          onChange={set('startAs')}
          options={[
            { value: 'PAID', label: 'Paid – payment received' },
            { value: 'TRIAL', label: '14-day free trial' },
          ]}
        />
        {f.startAs === 'PAID' ? (
          <TextField label="Payment reference" required placeholder="UTR / cheque no. / gateway id" value={f.paymentReference} onChange={set('paymentReference')} error={fieldErrors.paymentReference} />
        ) : (
          <div className="self-end rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-ink-3">Full plan features for 14 days, then convert from this console.</div>
        )}
        <Toggle className="sm:col-span-2" label="Add default commission & promotion rules" description="P1 2% · P2 2.5% · P3 3% with upline override. The company can edit them." checked={f.withDefaults} onChange={(e) => setF((x) => ({ ...x, withDefaults: e.target.checked }))} />
        <TextAreaField label="Internal notes" className="sm:col-span-2" value={f.notes} onChange={set('notes')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- change plan
function PlanModal({ tenant, onClose }: { tenant: TenantRow | null; onClose: () => void }) {
  const { run, busy } = useAction();
  const [plan, setPlan] = useState<PlanId>('COMMERCIAL');
  const [cycle, setCycle] = useState<BillingCycle>('YEARLY');
  const [ref, setRef] = useState('');
  useEffect(() => {
    if (tenant?.subscription) {
      setPlan(tenant.subscription.plan);
      setCycle(tenant.subscription.cycle);
      setRef('');
    }
  }, [tenant]);
  if (!tenant) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={`Plan for ${tenant.companyName}`}
      description="Starts a new billing period today and records a paid invoice in the company’s account."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => run(() => api.platform.setTenantPlan(tenant.id, { plan, cycle, paymentReference: ref }), `${tenant.companyName} → ${planById(plan).name}`).then(onClose)}>
            Activate plan
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Plan" value={plan} onChange={(e) => setPlan(e.target.value as PlanId)} options={PLANS.map((x) => ({ value: x.id, label: x.name }))} />
        <SelectField label="Billing" value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)} options={BILLING_CYCLES.map((c) => ({ value: c, label: c === 'YEARLY' ? 'Yearly' : 'Monthly' }))} />
        <TextField label="Payment reference" className="sm:col-span-2" placeholder="UTR / cheque no." value={ref} onChange={(e) => setRef(e.target.value)} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- login details
function LoginDetailsModal({ details, onClose }: { details: { companyName: string; email: string; password: string } | null; onClose: () => void }) {
  const toast = useToast();
  if (!details) return null;
  const text = loginText(details.companyName, details.email, details.password);
  return (
    <Modal
      open
      onClose={onClose}
      title="Send these login details"
      description="Share with the company owner by WhatsApp or email. The password isn’t shown again."
      footer={
        <>
          <a className="inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm font-medium text-emerald-700 hover:bg-emerald-50" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
            Share on WhatsApp
          </a>
          <Button
            icon={<Copy className="size-4" />}
            onClick={() =>
              navigator.clipboard.writeText(text).then(
                () => toast.success('Copied'),
                () => toast.error('Could not copy', 'Select the text and copy it manually.'),
              )
            }
          >
            Copy
          </Button>
        </>
      }
    >
      <pre className="rounded-lg border border-line bg-slate-50 p-4 text-sm whitespace-pre-wrap text-ink">{text}</pre>
    </Modal>
  );
}

function ResetPasswordModal({ tenant, onClose, onDone }: { tenant: TenantRow | null; onClose: () => void; onDone: (d: { companyName: string; email: string; password: string }) => void }) {
  const { run, busy, fieldErrors } = useAction();
  const [pw, setPw] = useState('');
  useEffect(() => {
    if (tenant) setPw(suggestPassword(tenant.companyName));
  }, [tenant]);
  if (!tenant) return null;
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Reset owner password"
      description={`${tenant.ownerName} · ${tenant.adminEmail ?? tenant.ownerEmail}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={() =>
              run(() => api.platform.resetOwnerPassword(tenant.id, { password: pw }), 'Password reset').then((r) => {
                onClose();
                onDone({ companyName: tenant.companyName, email: r.email, password: pw });
              })
            }
          >
            Reset password
          </Button>
        </>
      }
    >
      <TextField label="New password" value={pw} onChange={(e) => setPw(e.target.value)} error={fieldErrors.password} />
    </Modal>
  );
}

// ---------------------------------------------------------------- page
export default function PlatformConsolePage() {
  const nav = useNavigate();
  const { run } = useAction();
  const me = useApi(() => api.platform.platformMe(), []);
  const { data, reload } = useApi(() => (me.data ? api.platform.listTenants() : Promise.resolve(undefined)), [me.data?.email]);
  const { data: enquiries } = useApi(() => (me.data ? api.platform.listEnquiries() : Promise.resolve([])), [me.data?.email]);
  const [tab, setTab] = useState<'companies' | 'enquiries'>('companies');
  const [creating, setCreating] = useState<{ enquiry?: Enquiry } | null>(null);
  const [details, setDetails] = useState<{ companyName: string; email: string; password: string } | null>(null);
  const [planFor, setPlanFor] = useState<TenantRow | null>(null);
  const [pwFor, setPwFor] = useState<TenantRow | null>(null);
  const [deleting, setDeleting] = useState<TenantRow | null>(null);

  if (me.error) return <Navigate to="/platform/login" replace />;
  if (!me.data || !data) return <div className="p-8"><PageLoader /></div>;
  const s = data.stats;
  const newEnq = (enquiries ?? []).filter((e) => e.status === 'NEW').length;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-navy-900 text-white">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-lg bg-white/10 text-emerald-400">
              <ShieldCheck className="size-4" aria-hidden />
            </span>
            <span className="font-semibold">
              Estate<span className="text-emerald-400">Pro</span> <span className="font-normal text-navy-200">· Owner console</span>
            </span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Link to="/" target="_blank" className="hidden items-center gap-1 rounded-lg px-3 py-2 text-navy-200 hover:bg-white/10 sm:inline-flex">
              <ExternalLink className="size-4" aria-hidden /> Website
            </Link>
            <span className="hidden text-navy-200 sm:inline">{me.data.name}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-navy-200 hover:bg-white/10"
              onClick={async () => {
                await api.platform.platformLogout();
                nav('/platform/login');
              }}
            >
              <LogOut className="size-4" aria-hidden /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">Companies</h1>
            <p className="mt-1 text-sm text-ink-3">Every real estate business using EstatePro. Each has its own separate CRM.</p>
          </div>
          <Button icon={<Plus className="size-4" />} onClick={() => setCreating({})}>
            Create company account
          </Button>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatCard label="Paying companies" value={s.active} icon={<Building2 className="size-5" />} hint={`${s.companies} total`} />
          <StatCard label="Monthly recurring revenue" value={formatINRCompact(s.mrrPaise)} icon={<IndianRupee className="size-5" />} tone="green" hint="Excl. GST, yearly ÷ 12" />
          <StatCard label="On free trial" value={s.trials} icon={<Sparkles className="size-5" />} tone="blue" />
          <StatCard label="New enquiries" value={newEnq} icon={<Inbox className="size-5" />} tone={newEnq ? 'orange' : 'slate'} />
        </div>

        <Card>
          <div className="px-4 pt-2">
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'companies', label: 'Companies', count: data.tenants.length },
                { id: 'enquiries', label: 'Enquiries', count: newEnq },
              ]}
            />
          </div>
          {tab === 'companies' ? (
            <DataTable
              rows={data.tenants}
              rowKey={(r) => r.id}
              empty={<EmptyState title="No companies yet" description="Create an account when a customer buys a plan." />}
              columns={[
                {
                  key: 'co',
                  header: 'Company',
                  cell: (r) => (
                    <span>
                      <span className="block font-medium">
                        {r.companyName} {r.isDemo && <Badge tone="slate" dot={false}>Demo</Badge>}
                      </span>
                      <span className="block text-xs text-ink-3">
                        {r.city ? `${r.city} · ` : ''}since {formatDate(r.createdAt)}
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'owner',
                  header: 'Owner / login',
                  cell: (r) => (
                    <span>
                      <span className="block">{r.ownerName}</span>
                      <span className="block text-xs text-ink-3">
                        {r.adminEmail ?? r.ownerEmail} · {formatMobile(r.ownerMobile)}
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'plan',
                  header: 'Plan',
                  cell: (r) =>
                    r.subscription ? (
                      <span>
                        <span className="flex items-center gap-2">
                          <b>{r.planName}</b> <span className="text-xs text-ink-3">{r.subscription.cycle.toLowerCase()}</span> <StatusBadge status={r.subscription.status} />
                        </span>
                        <span className="block text-xs text-ink-3">
                          {r.subscription.status === 'TRIAL' ? 'Trial ends' : r.subscription.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {formatDate(r.subscription.currentPeriodEnd)}
                        </span>
                      </span>
                    ) : (
                      <span className="text-red-700">Data missing</span>
                    ),
                },
                {
                  key: 'usage',
                  header: 'Usage',
                  cell: (r) =>
                    r.usage && r.limits ? (
                      <span className="text-xs text-ink-2">
                        {(['projects', 'users', 'leads'] as const).map((k) => (
                          <span key={k} className={cn('block', r.limits![k] !== null && r.usage![k] > r.limits![k]! && 'font-medium text-red-700')}>
                            {r.usage![k]}
                            {r.limits![k] !== null ? ` / ${r.limits![k]}` : ''} {k}
                          </span>
                        ))}
                      </span>
                    ) : (
                      '—'
                    ),
                },
                { key: 'mrr', header: 'MRR', align: 'right', cell: (r) => (r.isDemo ? '—' : formatINR(r.mrrPaise)) },
                { key: 'login', header: 'Last active', cell: (r) => (r.lastLoginAt ? formatAgo(r.lastLoginAt) : <span className="text-ink-3">Never</span>) },
                { key: 'status', header: 'Account', cell: (r) => <StatusBadge status={r.status === 'ACTIVE' ? 'ACTIVE' : 'BLOCKED'} label={r.status === 'ACTIVE' ? 'Active' : 'Suspended'} /> },
                {
                  key: 'act',
                  header: '',
                  align: 'right',
                  cell: (r) => (
                    <span className="flex justify-end gap-1">
                      <Button size="sm" variant="secondary" disabled={r.missing} onClick={() => setPlanFor(r)}>
                        Plan
                      </Button>
                      {!r.isDemo && (
                        <>
                          <Button size="sm" variant="ghost" icon={<KeyRound className="size-3.5" />} onClick={() => setPwFor(r)} title="Reset owner password">
                            Password
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => run(() => api.platform.setTenantStatus(r.id, r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'), r.status === 'ACTIVE' ? `${r.companyName} suspended` : `${r.companyName} reactivated`).then(reload)}>
                            {r.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                          </Button>
                          <Button size="sm" variant="ghost" className="text-red-700" onClick={() => setDeleting(r)} title="Delete company">
                            <Trash2 className="size-3.5" />
                          </Button>
                        </>
                      )}
                    </span>
                  ),
                },
              ]}
            />
          ) : (
            <DataTable
              rows={enquiries}
              rowKey={(r) => r.id}
              empty={<EmptyState title="No enquiries yet" description="Requests from the website’s “Buy” buttons appear here." />}
              columns={[
                { key: 'date', header: 'Received', cell: (r) => formatAgo(r.createdAt) },
                {
                  key: 'who',
                  header: 'Contact',
                  cell: (r) => (
                    <span>
                      <span className="block font-medium">{r.companyName}</span>
                      <span className="block text-xs text-ink-3">
                        {r.name}
                        {r.city ? ` · ${r.city}` : ''}
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'reach',
                  header: 'Reach',
                  cell: (r) => (
                    <span className="text-xs">
                      <a href={`tel:+91${r.mobile}`} className="block text-navy-700 hover:underline">
                        {formatMobile(r.mobile)}
                      </a>
                      <a href={`mailto:${r.email}`} className="block text-ink-3 hover:underline">
                        {r.email}
                      </a>
                    </span>
                  ),
                },
                { key: 'plan', header: 'Wants', cell: (r) => `${planById(r.plan).name} · ${r.cycle.toLowerCase()}` },
                { key: 'msg', header: 'Message', cell: (r) => <span className="line-clamp-2 max-w-xs text-xs text-ink-2">{r.message ?? '—'}</span> },
                {
                  key: 'status',
                  header: 'Status',
                  cell: (r) => (
                    <select
                      aria-label="Enquiry status"
                      className="input h-8 w-auto text-xs"
                      value={r.status}
                      onChange={(e) => run(() => api.platform.setEnquiryStatus(r.id, e.target.value as Enquiry['status']))}
                    >
                      {['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'].map((x) => (
                        <option key={x} value={x}>
                          {x[0] + x.slice(1).toLowerCase()}
                        </option>
                      ))}
                    </select>
                  ),
                },
                {
                  key: 'act',
                  header: '',
                  align: 'right',
                  cell: (r) =>
                    r.tenantId && data.tenants.some((t) => t.id === r.tenantId) ? (
                      r.message?.startsWith('Existing customer') ? (
                        <Button size="sm" onClick={() => setPlanFor(data.tenants.find((t) => t.id === r.tenantId)!)}>
                          Change plan
                        </Button>
                      ) : (
                        <span className="text-xs text-emerald-700">Account created</span>
                      )
                    ) : (
                      <Button size="sm" onClick={() => setCreating({ enquiry: r })}>
                        Create account
                      </Button>
                    ),
                },
              ]}
            />
          )}
        </Card>
      </main>

      <CreateCompanyModal open={!!creating} onClose={() => setCreating(null)} enquiry={creating?.enquiry} onCreated={(d) => (setDetails(d), reload())} />
      <LoginDetailsModal details={details} onClose={() => setDetails(null)} />
      <PlanModal
        tenant={planFor}
        onClose={() => {
          setPlanFor(null);
          reload();
        }}
      />
      <ResetPasswordModal tenant={pwFor} onClose={() => setPwFor(null)} onDone={setDetails} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.companyName}?`}
        tone="danger"
        confirmLabel="Delete permanently"
        requireReason
        reasonLabel="Type the reason"
        message="All of this company’s CRM data and logins are permanently removed. This cannot be undone."
        onConfirm={async () => {
          if (deleting) await run(() => api.platform.deleteTenant(deleting.id), `${deleting.companyName} deleted`).then(reload);
        }}
      />
    </div>
  );
}
