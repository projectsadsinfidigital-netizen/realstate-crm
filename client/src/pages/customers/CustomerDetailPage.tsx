import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BadgeCheck, CalendarPlus, ListPlus, Pencil, ShieldX } from 'lucide-react';
import { humanize } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction, useApi } from '@/hooks/useApi';
import { formatINR } from '@/lib/money';
import { formatDate, formatMobile } from '@/lib/format';
import { PageHeader, Tabs } from '@/components/ui/Page';
import { Avatar, Card, CardBody, CardHeader, KeyValue, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { LevelBadge, StatusBadge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/Table';
import { ConfirmDialog } from '@/components/ui/Modal';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';
import { CustomerFormModal } from '@/components/forms/CustomerFormModal';
import { BookingFormModal } from '@/components/forms/BookingFormModal';
import { DocumentsCard } from '@/components/DocumentsCard';
import { downloadReceipt } from '@/lib/pdf';
import { ActivityTimeline } from '@/components/crm/ActivityTimeline';
import { TaskList } from '@/components/crm/TaskList';
import { TaskFormModal } from '@/components/forms/CrmForms';

type Tab = 'timeline' | 'bookings' | 'plots' | 'payments' | 'documents';

export default function CustomerDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { session, can } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const { run } = useAction();
  const { data, error, reload } = useApi(() => api.customers.getCustomer(id), [id]);
  const { data: crm } = useApi(() => api.leads.customerTimeline(id), [id]);
  const [tab, setTab] = useState<Tab>('bookings');
  const [task, setTask] = useState(false);
  const [edit, setEdit] = useState(false);
  const [book, setBook] = useState(false);
  const [kyc, setKyc] = useState<'VERIFIED' | 'REJECTED' | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;
  const { customer: c, broker, financials: f } = data;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Avatar name={c.fullName} /> {c.fullName}
          </span>
        }
        subtitle={`${c.code} · registered ${formatDate(c.registeredAt)}`}
        crumbs={[{ label: 'Customers', to: '/customers' }, { label: c.fullName }]}
        actions={
          <>
            {isAdmin && c.kycStatus !== 'VERIFIED' && (
              <Button variant="success" icon={<BadgeCheck className="size-4" />} onClick={() => setKyc('VERIFIED')}>
                Verify KYC
              </Button>
            )}
            {isAdmin && c.kycStatus === 'PENDING' && (
              <Button variant="secondary" icon={<ShieldX className="size-4" />} onClick={() => setKyc('REJECTED')}>
                Reject KYC
              </Button>
            )}
            {can('customers:write') && (
              <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>
                Edit
              </Button>
            )}
            {can('bookings:create') && (
              <Button icon={<CalendarPlus className="size-4" />} onClick={() => setBook(true)}>
                New booking
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Personal information" actions={<StatusBadge status={c.kycStatus} label={`KYC ${humanize(c.kycStatus).toLowerCase()}`} />} />
          <CardBody>
            <KeyValue
              cols={1}
              items={[
                { label: 'Mobile', value: formatMobile(c.mobile) },
                { label: 'Email', value: c.email },
                { label: 'PAN', value: c.panNumber },
                { label: 'Address', value: c.address },
                {
                  label: 'Assigned broker',
                  value: broker ? (
                    <span className="flex items-center gap-2">
                      {isAdmin ? <Link to={`/brokers/${broker.id}`} className="text-navy-700 hover:underline">{broker.fullName}</Link> : broker.fullName} <LevelBadge level={broker.level} />
                    </span>
                  ) : (
                    'Direct'
                  ),
                },
                { label: 'Customer portal', value: c.hasPortalLogin ? 'Enabled' : 'Not enabled' },
              ]}
            />
          </CardBody>
        </Card>
        <div className="space-y-4 lg:col-span-2">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatCard label="Plots" value={f.plotCount} />
            <StatCard label="Bookings" value={f.bookingCount} />
            <StatCard label="Total paid" value={formatINR(f.totalPaid)} tone="green" />
            <StatCard label="Outstanding" value={formatINR(f.outstanding)} tone={f.outstanding > 0 ? 'orange' : 'slate'} />
          </div>
          <Card>
            <div className="px-4 pt-2">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { id: 'timeline', label: 'Timeline & follow-ups', count: crm?.tasks.filter((t) => t.status === 'OPEN').length },
                  { id: 'bookings', label: 'Booking history', count: data.bookings.length },
                  { id: 'plots', label: 'Purchased plots', count: data.plots.length },
                  { id: 'payments', label: 'Payments & transactions', count: data.transactions.length },
                  { id: 'documents', label: 'Receipts & documents', count: data.documents.length },
                ]}
              />
            </div>
            {tab === 'timeline' && crm && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                  <p className="text-sm text-ink-3">
                    {crm.fromLead ? (
                      <>
                        Converted from lead{' '}
                        <Link to={`/leads/${crm.fromLead.id}`} className="font-medium text-navy-700 hover:underline">
                          {crm.fromLead.code}
                        </Link>{' '}
                        ({humanize(crm.fromLead.source).toLowerCase()}) – its history is included below.
                      </>
                    ) : (
                      'Calls, notes and reminders for this customer.'
                    )}
                  </p>
                  {can('leads:write') && (
                    <Button size="sm" variant="secondary" icon={<ListPlus className="size-3.5" />} onClick={() => setTask(true)}>
                      Follow-up
                    </Button>
                  )}
                </div>
                {crm.tasks.some((t) => t.status === 'OPEN') && <TaskList tasks={crm.tasks.filter((t) => t.status === 'OPEN')} showAssignee={isAdmin} />}
                <ActivityTimeline activities={crm.activities} onLog={can('customers:write') ? (type, summary) => run(() => api.leads.logCustomerActivity(c.id, { type, summary }), 'Activity logged') : undefined} />
              </div>
            )}
            {tab === 'bookings' && (
              <DataTable
                rows={data.bookings}
                rowKey={(r) => r.id}
                onRowClick={(r) => nav(`/bookings/${r.id}`)}
                empty={<EmptyState title="No bookings yet" />}
                columns={[
                  { key: 'code', header: 'Booking', cell: (r) => <span className="font-medium">{r.code}</span> },
                  { key: 'plot', header: 'Plot', cell: (r) => `${r.plotNumber} · ${r.projectName}` },
                  { key: 'price', header: 'Plot price', align: 'right', cell: (r) => formatINR(r.plotPricePaise) },
                  { key: 'paid', header: 'Paid', align: 'right', cell: (r) => formatINR(r.receipts.net) },
                  { key: 'out', header: 'Outstanding', align: 'right', cell: (r) => formatINR(r.receipts.outstanding) },
                  { key: 'date', header: 'Date', cell: (r) => formatDate(r.bookingDate) },
                  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            )}
            {tab === 'plots' && (
              <DataTable
                rows={data.plots}
                rowKey={(r) => r.id}
                onRowClick={(r) => nav(`/plots/${r.id}`)}
                empty={<EmptyState title="No plots assigned" />}
                columns={[
                  { key: 'no', header: 'Plot', cell: (r) => <span className="font-medium">{r.plotNumber}</span> },
                  { key: 'project', header: 'Project', cell: (r) => r.projectName },
                  { key: 'area', header: 'Area', align: 'right', cell: (r) => `${r.areaSqFt} sq ft` },
                  { key: 'price', header: 'Price', align: 'right', cell: (r) => formatINR(r.totalPricePaise) },
                  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
                ]}
              />
            )}
            {tab === 'payments' && (
              <DataTable
                rows={data.transactions}
                rowKey={(r) => r.id}
                onRowClick={(r) => nav(`/transactions/${r.id}`)}
                empty={<EmptyState title="No payments recorded" />}
                columns={[
                  { key: 'code', header: 'Transaction', cell: (r) => <span className="font-medium">{r.code}</span> },
                  { key: 'date', header: 'Date', cell: (r) => formatDate(r.transactionDate) },
                  { key: 'type', header: 'Type', cell: (r) => humanize(r.type) },
                  { key: 'plot', header: 'Plot', cell: (r) => r.plotNumber },
                  { key: 'method', header: 'Method', cell: (r) => humanize(r.paymentMethod) },
                  { key: 'amt', header: 'Amount', align: 'right', cell: (r) => <span className={r.type === 'REFUND' ? 'text-red-700' : ''}>{r.type === 'REFUND' ? '−' : ''}{formatINR(r.amountPaise)}</span> },
                  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.verificationStatus} /> },
                ]}
              />
            )}
            {tab === 'documents' && (
              <div className="space-y-4 p-4">
                <div>
                  <p className="mb-2 text-sm font-semibold">Payment receipts</p>
                  {data.transactions.filter((t) => t.receiptNo).length === 0 ? (
                    <p className="text-sm text-ink-3">Receipts are issued once a payment is verified.</p>
                  ) : (
                    <ul className="divide-y divide-line rounded-lg border border-line">
                      {data.transactions
                        .filter((t) => t.receiptNo)
                        .map((t) => (
                          <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                            <span>
                              <b>{t.receiptNo}</b> · {formatDate(t.transactionDate)} · {formatINR(t.amountPaise)}
                            </span>
                            <Button size="sm" variant="secondary" onClick={() => api.transactions.getTransaction(t.id).then(downloadReceipt)}>
                              Download
                            </Button>
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
                <DocumentsCard entityType="CUSTOMER" entityId={c.id} documents={data.documents} canUpload={can('documents:upload')} title="KYC & agreements" categories={['Aadhaar', 'PAN', 'Photograph', 'Agreement to sale', 'Other']} />
              </div>
            )}
          </Card>
        </div>
      </div>
      <CustomerFormModal open={edit} onClose={() => setEdit(false)} customer={c} />
      <BookingFormModal open={book} onClose={() => setBook(false)} customerId={c.id} />
      <TaskFormModal open={task} onClose={() => setTask(false)} customerId={c.id} defaultTitle={`Call ${c.fullName.split(' ')[0]}`} />
      <ConfirmDialog
        open={!!kyc}
        onClose={() => setKyc(null)}
        title={kyc === 'VERIFIED' ? 'Verify KYC?' : 'Reject KYC?'}
        tone={kyc === 'VERIFIED' ? 'success' : 'danger'}
        confirmLabel={kyc === 'VERIFIED' ? 'Mark verified' : 'Reject KYC'}
        requireReason={kyc === 'REJECTED'}
        reasonLabel="Remarks"
        message={kyc === 'VERIFIED' ? 'Confirm the identity documents have been checked. Verified payments on this customer’s approved bookings will become eligible for commission.' : 'The customer and broker will need to resubmit documents.'}
        onConfirm={(remarks) =>
          run(
            () => api.customers.updateKyc(c.id, { kycStatus: kyc!, remarks }),
            (r) => (kyc === 'VERIFIED' ? `KYC verified${r.commissionsGenerated ? ` · ${r.commissionsGenerated} commission record(s) generated` : ''}` : 'KYC rejected'),
          )
        }
      />
    </>
  );
}
