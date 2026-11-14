import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MoreHorizontal, UserPlus } from 'lucide-react';
import { BROKER_LEVELS, LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { useAction, useApi, useDebounced } from '@/hooks/useApi';
import { formatINRCompact } from '@/lib/money';
import { formatDate, formatMobile } from '@/lib/format';
import type { Broker } from '@/mock/types';
import { PageHeader, Toolbar } from '@/components/ui/Page';
import { Avatar, Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { Badge, LevelBadge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ErrorState } from '@/components/ui/States';
import { BrokerFormModal, SponsorModal } from '@/components/forms/BrokerForms';

function RowMenu({ broker, onEdit, onSponsor, onToggle }: { broker: Broker; onEdit: () => void; onSponsor: () => void; onToggle: () => void }) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const open = !!pos;
  const setOpen = (o: boolean) => !o && setPos(null);
  const nav = useNavigate();
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={`Actions for ${broker.fullName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded-lg p-1.5 text-ink-3 hover:bg-slate-100 hover:text-ink"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const top = r.bottom + 260 > window.innerHeight ? r.top - 260 : r.bottom + 4;
          setPos(open ? null : { top, right: window.innerWidth - r.right });
        }}
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden />
          <div role="menu" style={{ top: pos.top, right: pos.right }} className="fixed z-40 w-52 rounded-lg border border-line bg-white py-1 text-sm shadow-pop">
            {[
              ['View profile', () => nav(`/brokers/${broker.id}`)],
              ['View sales history', () => nav(`/brokers/${broker.id}?tab=sales`)],
              ['View commission history', () => nav(`/brokers/${broker.id}?tab=commission`)],
              ['Edit broker', onEdit],
              ['Assign sponsor', onSponsor],
            ].map(([l, fn]) => (
              <button key={l as string} role="menuitem" type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setOpen(false); (fn as () => void)(); }}>
                {l as string}
              </button>
            ))}
            <button role="menuitem" type="button" className={`block w-full px-3 py-2 text-left hover:bg-slate-50 ${broker.isActive ? 'text-red-700' : 'text-emerald-700'}`} onClick={() => { setOpen(false); onToggle(); }}>
              {broker.isActive ? 'Deactivate' : 'Activate'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function BrokersPage() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [level, setLevel] = useState('');
  const [role, setRole] = useState(params.get('role') ?? '');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ broker?: Broker; role?: 'BROKER' | 'ASSISTANT' } | null>(null);
  const [sponsorFor, setSponsorFor] = useState<Broker | null>(null);
  const [toggle, setToggle] = useState<Broker | null>(null);
  const { run } = useAction();
  const { data, error, loading, reload } = useApi(
    () => api.brokers.listBrokers({ search: q || undefined, level: level || undefined, role: role || undefined, status: status || undefined, page, pageSize: 15 }),
    [q, level, role, status, page],
  );
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const c = data?.counts;
  return (
    <>
      <PageHeader
        title="Brokers & Assistants"
        subtitle="Profiles, levels, sponsors and earnings of your sales network."
        crumbs={[{ label: 'People' }, { label: 'Brokers & Assistants' }]}
        actions={
          <>
            <Button variant="secondary" onClick={() => setForm({ role: 'ASSISTANT' })}>
              Add assistant
            </Button>
            <Button icon={<UserPlus className="size-4" />} onClick={() => setForm({ role: 'BROKER' })}>
              Add broker
            </Button>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ['Total', c?.total, ''],
          ['Active', c?.active, ''],
          ['P3 · Team Leaders', c?.P3, 'P3'],
          ['P2 · Senior Brokers', c?.P2, 'P2'],
          ['P1 · Brokers', c?.P1, 'P1'],
          ['Assistants', c?.assistants, 'A'],
        ].map(([l, v, k]) => (
          <button
            key={l as string}
            type="button"
            className="card px-4 py-3 text-left hover:border-navy-200"
            onClick={() => {
              if (k === 'A') { setRole(role === 'ASSISTANT' ? '' : 'ASSISTANT'); setLevel(''); }
              else if (k) { setLevel(level === k ? '' : (k as string)); setRole(''); }
              setPage(1);
            }}
          >
            <span className="block text-xs text-ink-3">{l as string}</span>
            <span className="block text-xl font-semibold tabular-nums">{(v as number) ?? '—'}</span>
          </button>
        ))}
      </div>
      <Card>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Name, ID, mobile, referral code" className="w-full sm:w-72" />
          <FilterSelect label="Level" value={level} onChange={(v) => { setLevel(v); setPage(1); }} allLabel="All levels" options={BROKER_LEVELS.map((l) => ({ value: l, label: `${l} – ${LEVEL_LABELS[l]}` }))} />
          <FilterSelect label="Role" value={role} onChange={(v) => { setRole(v); setPage(1); }} allLabel="All roles" options={[{ value: 'BROKER', label: 'Brokers' }, { value: 'ASSISTANT', label: 'Assistants' }]} />
          <FilterSelect label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} allLabel="Any status" options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} />
        </Toolbar>
        <DataTable
          rows={data?.items}
          loading={loading}
          rowKey={(r) => r.id}
          onRowClick={(r) => nav(`/brokers/${r.id}`)}
          columns={[
            {
              key: 'name',
              header: 'Broker',
              cell: (r) => (
                <span className="flex items-center gap-3">
                  <Avatar name={r.fullName} size="sm" />
                  <span>
                    <span className="block font-medium">{r.fullName}</span>
                    <span className="block text-xs text-ink-3">
                      {r.code} · {r.referralCode}
                    </span>
                  </span>
                </span>
              ),
            },
            { key: 'level', header: 'Level', cell: (r) => (r.role === 'ASSISTANT' ? <Badge tone="slate" dot={false}>Assistant</Badge> : <LevelBadge level={r.level} />) },
            { key: 'mobile', header: 'Mobile', cell: (r) => formatMobile(r.mobile) },
            { key: 'sponsor', header: 'Sponsor', cell: (r) => r.sponsorName ?? <span className="text-ink-3">Admin</span> },
            { key: 'joined', header: 'Joined', cell: (r) => formatDate(r.joiningDate) },
            { key: 'personal', header: 'Personal sales', align: 'right', cell: (r) => formatINRCompact(r.stats.personalSalesPaise) },
            { key: 'team', header: 'Team sales', align: 'right', cell: (r) => formatINRCompact(r.stats.teamSalesPaise) },
            { key: 'earned', header: 'Comm. earned', align: 'right', cell: (r) => formatINRCompact(r.stats.commissionEarnedPaise) },
            { key: 'paid', header: 'Comm. paid', align: 'right', cell: (r) => formatINRCompact(r.stats.commissionPaidPaise) },
            { key: 'status', header: 'Status', cell: (r) => <Badge tone={r.isActive ? 'green' : 'slate'}>{r.isActive ? 'Active' : 'Inactive'}</Badge> },
            { key: 'menu', header: <span className="sr-only">Actions</span>, cell: (r) => <RowMenu broker={r} onEdit={() => setForm({ broker: r })} onSponsor={() => setSponsorFor(r)} onToggle={() => setToggle(r)} /> },
          ]}
        />
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <BrokerFormModal open={!!form} onClose={() => setForm(null)} broker={form?.broker} defaultRole={form?.role} />
      {sponsorFor && <SponsorModal open onClose={() => setSponsorFor(null)} broker={sponsorFor} />}
      <ConfirmDialog
        open={!!toggle}
        onClose={() => setToggle(null)}
        title={toggle?.isActive ? `Deactivate ${toggle?.fullName}?` : `Activate ${toggle?.fullName}?`}
        tone={toggle?.isActive ? 'danger' : 'success'}
        confirmLabel={toggle?.isActive ? 'Deactivate' : 'Activate'}
        requireReason={toggle?.isActive}
        reasonLabel="Reason"
        message={toggle?.isActive ? 'The broker will not be able to sign in or receive new commission while inactive (if required by the active commission rules).' : 'The broker will regain access immediately.'}
        onConfirm={(reason) => run(() => api.brokers.setBrokerStatus(toggle!.id, { isActive: !toggle!.isActive, reason }), toggle!.isActive ? 'Broker deactivated' : 'Broker activated')}
      />
    </>
  );
}
