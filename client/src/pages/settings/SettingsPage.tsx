import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { Check, Minus, ShieldCheck } from 'lucide-react';
import { DEFAULT_ROLE_PERMISSIONS, humanize, PERMISSIONS, ROLES, settingsSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi, useDebounced } from '@/hooks/useApi';
import { formatDateTime } from '@/lib/format';
import { PageHeader, Tabs, Toolbar } from '@/components/ui/Page';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FilterSelect, SearchInput, TextField, Toggle } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ErrorState, PageLoader } from '@/components/ui/States';
import { ROLE_LABEL } from '@/components/layout/nav';

type Tab = 'company' | 'users' | 'roles' | 'audit' | 'data';

function CompanyForm() {
  const { data } = useApi(() => api.system.getSettings(), []);
  const { run, busy } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<z.input<typeof settingsSchema>, unknown, z.output<typeof settingsSchema>>({ resolver: zodResolver(settingsSchema) });
  useEffect(() => {
    if (data)
      reset({
        companyName: data.companyName,
        companyAddress: data.companyAddress ?? '',
        companyPhone: data.companyPhone ?? '',
        companyEmail: data.companyEmail ?? '',
        gstin: data.gstin ?? '',
        receiptPrefix: data.receiptPrefix,
        bookingHoldDays: String(data.bookingHoldDays),
      });
  }, [data, reset]);
  if (!data) return <PageLoader />;
  return (
    <form className="grid max-w-3xl gap-4 p-5 sm:grid-cols-2" noValidate onSubmit={handleSubmit((v) => run(() => api.system.updateSettings(v), 'Settings saved').catch(() => {}))}>
      <TextField label="Company name" required className="sm:col-span-2" error={errors.companyName?.message} {...register('companyName')} />
      <TextField label="Registered address" className="sm:col-span-2" {...register('companyAddress')} />
      <TextField label="Phone" {...register('companyPhone')} />
      <TextField label="Accounts email" type="email" error={errors.companyEmail?.message} {...register('companyEmail')} />
      <TextField label="GSTIN" {...register('gstin')} />
      <TextField label="Receipt number prefix" required hint="Used for receipts issued after verification." error={errors.receiptPrefix?.message} {...register('receiptPrefix')} />
      <TextField label="Booking hold period" suffix="days" inputMode="numeric" hint="Guideline shown to staff for converting a booking." error={errors.bookingHoldDays?.message} {...register('bookingHoldDays')} />
      <div className="flex items-end justify-end sm:col-span-2">
        <Button type="submit" loading={busy} disabled={!isDirty}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

function Users() {
  const { session } = useAuth();
  const { data } = useApi(() => api.system.listUsers(), []);
  const { run } = useAction();
  const [role, setRole] = useState('');
  return (
    <>
      <Toolbar>
        <FilterSelect label="Role" value={role} onChange={setRole} allLabel="All roles" options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
        <span className="text-xs text-ink-3">Broker and customer logins are created from their profiles.</span>
      </Toolbar>
      <DataTable
        rows={data?.filter((u) => !role || u.role === role)}
        rowKey={(u) => u.id}
        columns={[
          { key: 'name', header: 'Name', cell: (u) => <span className="font-medium">{u.name}</span> },
          { key: 'email', header: 'Email (login)', cell: (u) => u.email },
          { key: 'role', header: 'Role', cell: (u) => <Badge tone={u.role === 'SUPER_ADMIN' ? 'navy' : 'slate'} dot={false}>{ROLE_LABEL[u.role]}</Badge> },
          { key: 'last', header: 'Last sign-in', cell: (u) => formatDateTime(u.lastLoginAt) },
          {
            key: 'active',
            header: 'Access',
            cell: (u) =>
              u.id === session?.user.id ? (
                <span className="text-xs text-ink-3">You</span>
              ) : (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
                  <input type="checkbox" className="size-4 accent-emerald-600" checked={u.isActive} onChange={(e) => run(() => api.system.setUserActive(u.id, e.target.checked), e.target.checked ? 'Access enabled' : 'Access disabled').catch(() => {})} />
                  {u.isActive ? 'Enabled' : 'Disabled'}
                </label>
              ),
          },
        ]}
      />
    </>
  );
}

function RoleMatrix() {
  return (
    <div className="overflow-x-auto p-5">
      <p className="mb-4 flex items-center gap-2 text-sm text-ink-2">
        <ShieldCheck className="size-4 text-emerald-600" aria-hidden /> Permissions are checked on every API call. Broker data is further restricted to their own records and downline aggregates.
      </p>
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr>
            <th className="th border-b border-line">Permission</th>
            {ROLES.map((r) => (
              <th key={r} className="th border-b border-line text-center">
                {ROLE_LABEL[r]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PERMISSIONS.map((p) => (
            <tr key={p} className="hover:bg-slate-50">
              <td className="td border-b border-line font-mono text-xs">{p}</td>
              {ROLES.map((r) => (
                <td key={r} className="td border-b border-line text-center">
                  {DEFAULT_ROLE_PERMISSIONS[r].includes(p) ? <Check className="mx-auto size-4 text-emerald-600" aria-label="allowed" /> : <Minus className="mx-auto size-4 text-slate-300" aria-label="not allowed" />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditLogs() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [action, setAction] = useState('');
  const [financial, setFinancial] = useState(false);
  const [page, setPage] = useState(1);
  const { data, loading } = useApi(() => api.system.listAuditLogs({ search: q || undefined, action: action || undefined, financialOnly: financial || undefined, page, pageSize: 25 }), [q, action, financial, page]);
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search activity or user" className="w-full sm:w-72" />
        <FilterSelect label="Action" value={action} onChange={(v) => { setAction(v); setPage(1); }} allLabel="All actions" options={(data?.actions ?? []).map((a) => ({ value: a, label: humanize(a) }))} />
        <Toggle label="Financial only" className="py-1.5" checked={financial} onChange={(e) => { setFinancial(e.target.checked); setPage(1); }} />
      </Toolbar>
      <DataTable
        rows={data?.items}
        loading={loading}
        rowKey={(a) => a.id}
        columns={[
          { key: 'at', header: 'When', cell: (a) => <span className="text-xs">{formatDateTime(a.at)}</span> },
          { key: 'who', header: 'User', cell: (a) => a.actorName },
          { key: 'action', header: 'Action', cell: (a) => <Badge tone={a.financial ? 'orange' : 'slate'} dot={a.financial}>{humanize(a.action)}</Badge> },
          { key: 'entity', header: 'Entity', cell: (a) => a.entityType },
          { key: 'summary', header: 'Details', className: 'whitespace-normal min-w-80', cell: (a) => a.summary },
        ]}
      />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('company');
  const [reset, setReset] = useState(false);
  const { logout } = useAuth();
  const nav = useNavigate();
  const { error } = useApi(() => api.system.getSettings(), []);
  if (error) return <ErrorState error={error} />;
  return (
    <>
      <PageHeader title="Settings" subtitle="Company profile, users, permissions and audit trail." crumbs={[{ label: 'Insights' }, { label: 'Settings' }]} />
      <Card>
        <div className="px-4 pt-2">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'company', label: 'Company' },
              { id: 'users', label: 'Users' },
              { id: 'roles', label: 'Roles & permissions' },
              { id: 'audit', label: 'Audit logs' },
              { id: 'data', label: 'Demo data' },
            ]}
          />
        </div>
        {tab === 'company' && <CompanyForm />}
        {tab === 'users' && <Users />}
        {tab === 'roles' && <RoleMatrix />}
        {tab === 'audit' && <AuditLogs />}
        {tab === 'data' && (
          <div className="max-w-2xl p-5">
            <Card>
              <CardHeader title="Reset demo data" subtitle="Prototype only" />
              <CardBody className="space-y-4 text-sm text-ink-2">
                <p>All data in this prototype is stored in your browser. Resetting replays the original 12 months of sample activity (projects, plots, bookings, verified payments, commission and promotions).</p>
                <Button variant="danger" onClick={() => setReset(true)}>
                  Reset demo data
                </Button>
              </CardBody>
            </Card>
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={reset}
        onClose={() => setReset(false)}
        title="Reset all demo data?"
        tone="danger"
        confirmLabel="Reset"
        message="Every change made in this browser will be lost. You will be signed out."
        onConfirm={async () => {
          await api.system.resetDemoData();
          logout();
          nav('/login');
        }}
      />
    </>
  );
}
