import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarPlus, Pencil } from 'lucide-react';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate, formatDateTime } from '@/lib/format';
import { PageHeader } from '@/components/ui/Page';
import { Card, CardBody, CardHeader, KeyValue, ProgressBar } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { PlotFormModal } from '@/components/forms/PlotFormModal';
import { BookingFormModal } from '@/components/forms/BookingFormModal';

export default function PlotDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const { data, error, reload } = useApi(() => api.plots.getPlot(id), [id]);
  const [edit, setEdit] = useState(false);
  const [book, setBook] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { plot, project, customer, broker, booking, receipts } = data;
  const paidPct = booking && receipts ? (receipts.net / booking.plotPricePaise) * 100 : 0;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            Plot {plot.plotNumber} <StatusBadge status={plot.status} />
          </span>
        }
        subtitle={`${project.name} · ${project.location}`}
        crumbs={[{ label: 'Plot Inventory', to: '/plots' }, { label: project.name, to: `/projects/${project.id}` }, { label: `Plot ${plot.plotNumber}` }]}
        actions={
          <>
            {can('plots:write') && (
              <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>
                Edit plot
              </Button>
            )}
            {can('bookings:create') && plot.status === 'AVAILABLE' && (
              <Button icon={<CalendarPlus className="size-4" />} onClick={() => setBook(true)}>
                Assign customer
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="Plot details" />
            <CardBody>
              <KeyValue
                cols={3}
                items={[
                  { label: 'Plot number', value: plot.plotNumber },
                  { label: 'Project', value: <Link className="text-navy-700 hover:underline" to={`/projects/${project.id}`}>{project.name}</Link> },
                  { label: 'Facing', value: plot.facing },
                  { label: 'Plot area', value: `${plot.areaSqFt.toLocaleString('en-IN')} sq ft` },
                  { label: 'Price per sq ft', value: formatINR(plot.pricePerSqFtPaise) },
                  { label: 'Total plot price', value: <span className="text-base font-semibold text-navy-800">{formatINR(plot.totalPricePaise)}</span> },
                  { label: 'Booking date', value: formatDate(plot.bookingDate) },
                  { label: 'Last updated', value: formatDateTime(plot.updatedAt) },
                  { label: 'Layout position', value: `Row ${plot.layoutRow + 1}, column ${plot.layoutCol + 1}` },
                ]}
              />
              {plot.notes && <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-ink-2">{plot.notes}</p>}
            </CardBody>
          </Card>

          {booking && receipts && (
            <Card>
              <CardHeader title="Current booking" subtitle={booking.code} actions={<Link to={`/bookings/${booking.id}`} className="text-sm font-medium text-navy-700 hover:underline">Open booking</Link>} />
              <CardBody>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <p className="text-xs text-ink-3">Received (verified)</p>
                    <p className="text-xl font-semibold tabular-nums">{formatINR(receipts.net)}</p>
                  </div>
                  <p className="text-sm text-ink-2">
                    Outstanding <b className="tabular-nums">{formatINR(receipts.outstanding)}</b>
                  </p>
                </div>
                <div className="mt-3">
                  <ProgressBar value={paidPct} tone={paidPct >= 100 ? 'green' : 'navy'} label="Payment progress" />
                </div>
                {receipts.pendingVerification > 0 && <p className="mt-2 text-xs text-amber-700">{formatINR(receipts.pendingVerification)} awaiting verification.</p>}
              </CardBody>
            </Card>
          )}

          {data.bookingHistory.length > 0 && (
            <Card>
              <CardHeader title="Booking history" />
              <DataTable
                rows={data.bookingHistory}
                rowKey={(r) => r.id}
                columns={[
                  { key: 'code', header: 'Booking', cell: (r) => <Link to={`/bookings/${r.id}`} className="font-medium text-navy-700 hover:underline">{r.code}</Link> },
                  { key: 'customer', header: 'Customer', cell: (r) => r.customerName },
                  { key: 'broker', header: 'Broker', cell: (r) => r.brokerName },
                  { key: 'date', header: 'Date', cell: (r) => formatDate(r.bookingDate) },
                  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Customer" />
            <CardBody>
              {customer ? (
                <KeyValue
                  cols={1}
                  items={[
                    { label: 'Name', value: <Link className="text-navy-700 hover:underline" to={`/customers/${customer.id}`}>{customer.fullName}</Link> },
                    { label: 'Customer ID', value: customer.code },
                    { label: 'KYC', value: <StatusBadge status={customer.kycStatus} /> },
                  ]}
                />
              ) : (
                <EmptyState title={plot.status === 'AVAILABLE' ? 'Not assigned' : 'Restricted'} description={plot.status === 'AVAILABLE' ? 'Book this plot to assign a customer.' : 'Customer details are visible to the assigned broker and admins.'} />
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Assigned broker" />
            <CardBody>
              {broker ? (
                <KeyValue
                  cols={1}
                  items={[
                    { label: 'Name', value: <span className="flex items-center gap-2">{broker.fullName} <LevelBadge level={broker.level} /></span> },
                    { label: 'Broker ID', value: broker.code },
                  ]}
                />
              ) : (
                <EmptyState title="No broker" description="The selling broker is set when the plot is booked." />
              )}
            </CardBody>
          </Card>
          {data.activity.length > 0 && (
            <Card>
              <CardHeader title="Activity" />
              <ul className="space-y-3 p-5 text-sm">
                {data.activity.map((a) => (
                  <li key={a.id}>
                    <p className="text-ink">{a.summary}</p>
                    <p className="text-xs text-ink-3">
                      {a.actorName} · {formatDateTime(a.at)}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      <PlotFormModal open={edit} onClose={() => setEdit(false)} plot={plot} />
      <BookingFormModal open={book} onClose={() => setBook(false)} plotId={plot.id} />
    </>
  );
}
