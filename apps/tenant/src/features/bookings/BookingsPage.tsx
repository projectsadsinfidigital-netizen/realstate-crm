import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Loader2, Plus } from 'lucide-react';
import { useToast } from '@rems/ui/components/common/feedback';
import { BOOKING_STATUSES, humanize, type BookingDto, type Paginated, type ProjectDto } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

export function BookingsPage() {
  const { can, me } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [projectId, setProjectId] = useState('');
  const term = useDebounced(search);
  const [exporting, setExporting] = useState(false);
  const toast = useToast();
  const readOnly = me?.subscription?.access === 'READ_ONLY';
  const isBroker = can('self:broker');

  const projects = useQuery({
    queryKey: ['projects', 'options'],
    queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100'),
    enabled: can('projects:read'),
  });
  const q = useQuery({
    queryKey: ['bookings', page, term, status, projectId],
    queryFn: () => api.get<Paginated<BookingDto>>(`/bookings${qs({ page, pageSize: 25, search: term, status, projectId })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title={isBroker ? 'My bookings' : 'Bookings'}
        description="Reservations, confirmations and sales with their collection status."
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={exporting || !q.data?.total}
              title="Download all bookings matching the search and filters, with complete details"
              onClick={async () => {
                setExporting(true);
                try {
                  await api.download(`/bookings${qs({ format: 'csv', search: term, status, projectId })}`, `bookings-${new Date().toISOString().slice(0, 10)}.csv`);
                } catch (err) {
                  toast.error(err);
                } finally {
                  setExporting(false);
                }
              }}
            >
              {exporting ? <Loader2 className="animate-spin" /> : <Download />} Export (Excel)
            </Button>
            {can('bookings:manage') && (
              <Link to="/bookings/new">
                <Button disabled={readOnly}>
                  <Plus /> New booking
                </Button>
              </Link>
            )}
          </div>
        }
      />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Booking no., customer, property" />
          <Select className="w-44" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
            <option value="">All statuses</option>
            {BOOKING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          {projects.data && (
            <Select className="w-52" value={projectId} onChange={(e) => (setProjectId(e.target.value), setPage(1))}>
              <option value="">All projects</option>
              {projects.data.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName}
                </option>
              ))}
            </Select>
          )}
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No bookings found" description={can('bookings:manage') ? 'Create a booking from here or from a plot on the layout grid.' : undefined} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Booking</Th>
                  <Th>Property</Th>
                  <Th>Customer</Th>
                  {!isBroker && <Th>Broker</Th>}
                  <Th className="text-right">Agreed price</Th>
                  <Th className="text-right">Received</Th>
                  <Th className="text-right">Outstanding</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((b) => (
                  <tr key={b.id} className="hover:bg-muted/40">
                    <Td>
                      <Link to={`/bookings/${b.id}`} className="font-medium text-primary hover:underline">
                        {b.bookingNumber}
                      </Link>
                      <p className="text-xs text-muted-foreground">{formatDate(b.bookingDate)}</p>
                    </Td>
                    <Td>
                      <p className="font-medium">{b.property.propertyCode}</p>
                      <p className="text-xs text-muted-foreground">{b.project.projectName}</p>
                    </Td>
                    <Td>{b.customer.fullName}</Td>
                    {!isBroker && <Td className="text-sm">{b.broker?.fullName ?? <span className="text-muted-foreground">Direct</span>}</Td>}
                    <Td className="text-right">{formatINR(b.summary.payable, { decimals: false })}</Td>
                    <Td className="text-right">{formatINR(b.summary.netCollected, { decimals: false })}</Td>
                    <Td className="text-right">{formatINR(b.summary.outstanding, { decimals: false })}</Td>
                    <Td>
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge status={b.status} />
                        <StatusBadge status={b.paymentStatus} />
                      </div>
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
