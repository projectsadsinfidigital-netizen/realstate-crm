import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarPlus } from 'lucide-react';
import { BOOKING_STATUSES, humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi, useDebounced } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate } from '@/lib/format';
import { PageHeader, Tabs, Toolbar } from '@/components/ui/Page';
import { Card, ProgressBar } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { DataTable, Pagination } from '@/components/ui/Table';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { BookingFormModal } from '@/components/forms/BookingFormModal';

export default function BookingsPage() {
  const { session, can } = useAuth();
  const role = session?.user.role;
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [projectId, setProjectId] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const { data: projects } = useApi(() => (role === 'CUSTOMER' ? Promise.resolve([]) : api.projects.listProjects()), [role]);
  const { data, error, loading, reload } = useApi(
    () => api.bookings.listBookings({ status: status || undefined, search: q || undefined, projectId: projectId || undefined, page, pageSize: 15 }),
    [status, q, projectId, page],
  );
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : undefined;
  return (
    <>
      <PageHeader
        title={role === 'SUPER_ADMIN' ? 'Booking Management' : 'My Bookings'}
        subtitle="Registration → plot selection → booking → admin approval → payments → verification → commission."
        crumbs={[{ label: 'Sales & Finance' }, { label: 'Bookings' }]}
        actions={
          can('bookings:create') && (
            <Button icon={<CalendarPlus className="size-4" />} onClick={() => setOpen(true)}>
              New booking
            </Button>
          )
        }
      />
      <Card>
        <div className="px-4 pt-2">
          <Tabs
            value={status as '' | (typeof BOOKING_STATUSES)[number]}
            onChange={(s) => {
              setParams(s ? { status: s } : {}, { replace: true });
              setPage(1);
            }}
            tabs={[{ id: '' as const, label: 'All', count: total }, ...BOOKING_STATUSES.map((s) => ({ id: s, label: humanize(s), count: data?.counts[s] }))]}
          />
        </div>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Booking ID, customer, plot, broker" className="w-full sm:w-80" />
          {role !== 'CUSTOMER' && <FilterSelect label="Project" value={projectId} onChange={(v) => { setProjectId(v); setPage(1); }} allLabel="All projects" options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} />}
        </Toolbar>
        <DataTable
          rows={data?.items}
          loading={loading}
          rowKey={(r) => r.id}
          onRowClick={(r) => nav(`/bookings/${r.id}`)}
          empty={<EmptyState title="No bookings" description={status ? `No ${status.toLowerCase()} bookings.` : 'Bookings will appear here.'} />}
          columns={[
            { key: 'code', header: 'Booking ID', cell: (r) => <span className="font-medium">{r.code}</span> },
            { key: 'customer', header: 'Customer', cell: (r) => r.customerName },
            { key: 'project', header: 'Project', cell: (r) => r.projectName },
            { key: 'plot', header: 'Plot', cell: (r) => r.plotNumber },
            { key: 'price', header: 'Plot price', align: 'right', cell: (r) => formatINR(r.plotPricePaise) },
            { key: 'amt', header: 'Booking amt.', align: 'right', cell: (r) => formatINR(r.bookingAmountPaise) },
            {
              key: 'paid',
              header: 'Paid',
              cell: (r) => (
                <div className="w-28">
                  <ProgressBar value={(r.receipts.net / r.plotPricePaise) * 100} size="sm" tone={r.receipts.net >= r.plotPricePaise ? 'green' : 'navy'} label="Paid" />
                  <span className="text-[11px] text-ink-3 tabular-nums">{Math.round((r.receipts.net / r.plotPricePaise) * 100)}%</span>
                </div>
              ),
            },
            ...(role !== 'CUSTOMER' ? [{ key: 'broker', header: 'Broker', cell: (r: NonNullable<typeof data>['items'][number]) => r.brokerName }] : []),
            { key: 'date', header: 'Booking date', cell: (r) => formatDate(r.bookingDate) },
            { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <BookingFormModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
