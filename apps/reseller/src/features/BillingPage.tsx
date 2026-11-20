import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bell, Download, Eye, Receipt } from 'lucide-react';
import { humanize, type Paginated, type ResellerInvoiceDto } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, StatusBadge } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Dialog } from '@rems/ui/components/ui/form';
import { Card, CardContent, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDate, formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { openSignedLink, rupees, usePartnerMe } from '@/lib/partner';

export function InvoiceDialog({ id, base, onClose }: { id: string | null; base: string; onClose: () => void }) {
  const toast = useToast();
  const q = useQuery({ queryKey: ['invoice', base, id], queryFn: () => api.get<ResellerInvoiceDto>(`${base}/invoices/${id}`), enabled: !!id });
  const inv = q.data;
  return (
    <Dialog
      open={!!id}
      onClose={onClose}
      size="lg"
      title={inv ? `Invoice ${inv.invoiceNumber}` : 'Invoice'}
      footer={
        <Button onClick={() => openSignedLink(`${base}/invoices/${id}/pdf`).catch(toast.error)}>
          <Download /> PDF
        </Button>
      }
    >
      {!inv ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <span>
              <StatusBadge status={inv.status} />
            </span>
            <span>Issued {formatDate(inv.issuedAt)}</span>
            <span>Due {formatDate(inv.dueDate)}</span>
            <span>
              Period {formatDate(inv.periodStart)} – {formatDate(new Date(new Date(inv.periodEnd).getTime() - 1).toISOString())}
            </span>
          </div>
          <Table responsive={false}>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <tbody>
              {inv.items?.map((it, i) => (
                <tr key={i}>
                  <Td>{it.description}</Td>
                  <Td className="text-right">{Number(it.quantity)}</Td>
                  <Td className="text-right">{rupees(it.amount)}</Td>
                </tr>
              ))}
              <tr>
                <Td className="text-muted-foreground">GST {Number(inv.gstRate)}%</Td>
                <Td />
                <Td className="text-right">{rupees(inv.taxAmount)}</Td>
              </tr>
              <tr>
                <Td className="font-semibold">Total</Td>
                <Td />
                <Td className="text-right font-semibold">{rupees(inv.totalAmount)}</Td>
              </tr>
            </tbody>
          </Table>
          {!!inv.payments?.length && (
            <div>
              <p className="mb-1 font-medium">Payments</p>
              <ul className="space-y-1 text-muted-foreground">
                {inv.payments.map((p) => (
                  <li key={p.id}>
                    {formatDate(p.paidOn)} · {humanize(p.method)} · {p.reference} · {rupees(p.amount)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {inv.status !== 'PAID' && inv.status !== 'VOID' && (
            <p className="rounded-md bg-amber-50 p-3 text-amber-900">
              Amount due {rupees(inv.amountDue)}. Pay by UPI or bank transfer quoting <b>{inv.invoiceNumber}</b>; we record it within one working day.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string | null;
  readAt: string | null;
  createdAt: string;
}

export function BillingPage() {
  const me = usePartnerMe().data;
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();
  const invoices = useQuery({ queryKey: ['partner-invoices', page], queryFn: () => api.get<Paginated<ResellerInvoiceDto>>(`/invoices?page=${page}`) });
  const lic = me?.licence;

  return (
    <>
      <PageHeader title="Licence & invoices" description="What you pay the platform. You bill your builders yourself." />
      <div className="grid gap-5 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardHeader>
            <CardTitle>Your licence</CardTitle>
          </CardHeader>
          <CardContent>
            {lic ? (
              <dl className="grid grid-cols-[9rem_1fr] gap-y-2 text-sm">
                <dt className="text-muted-foreground">Package</dt>
                <dd className="font-medium">{lic.planName}</dd>
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <StatusBadge status={lic.status} />
                </dd>
                <dt className="text-muted-foreground">Billing</dt>
                <dd>{lic.billingCycle === 'ANNUAL' ? 'Yearly' : 'Monthly'}</dd>
                <dt className="text-muted-foreground">Included</dt>
                <dd>{lic.includedCompanies ?? 'Custom'} companies</dd>
                <dt className="text-muted-foreground">In use</dt>
                <dd>
                  {lic.companiesUsed}
                  {lic.extraCompanies > 0 && ` (${lic.extraCompanies} extra × ${rupees(lic.extraCompanyPrice)})`}
                </dd>
                <dt className="text-muted-foreground">{lic.status === 'TRIAL' ? 'Trial ends' : 'Current period ends'}</dt>
                <dd>{formatDate(lic.trialEndsAt ?? lic.currentPeriodEnd)}</dd>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">No licence yet.</p>
            )}
            <p className="mt-4 text-xs text-muted-foreground">To change your package, contact us – changes apply from the next invoice.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Invoices</CardTitle>
          </CardHeader>
          {invoices.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : invoices.isError ? (
            <ErrorState error={invoices.error} onRetry={() => invoices.refetch()} />
          ) : !invoices.data?.data.length ? (
            <EmptyState icon={Receipt} title="No invoices yet" description="Your first invoice is issued when your trial ends." />
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Invoice</Th>
                    <Th>Period</Th>
                    <Th>Due</Th>
                    <Th className="text-right">Total</Th>
                    <Th>Status</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {invoices.data.data.map((i) => (
                    <tr key={i.id}>
                      <Td data-label="Invoice" className="font-medium">
                        {i.invoiceNumber}
                      </Td>
                      <Td data-label="Period">{formatDate(i.periodStart)}</Td>
                      <Td data-label="Due">{formatDate(i.dueDate)}</Td>
                      <Td data-label="Total" className="text-right">
                        {rupees(i.totalAmount)}
                      </Td>
                      <Td data-label="Status">
                        <StatusBadge status={i.status} />
                      </Td>
                      <Td className="whitespace-nowrap text-right">
                        <Button variant="ghost" size="sm" onClick={() => setOpen(i.id)}>
                          <Eye /> View
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => openSignedLink(`/invoices/${i.id}/pdf`).catch(toast.error)}>
                          <Download /> PDF
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={page} pageSize={invoices.data.pageSize} total={invoices.data.total} onPage={setPage} />
            </>
          )}
        </Card>
      </div>
      <InvoiceDialog id={open} base="" onClose={() => setOpen(null)} />
    </>
  );
}

export function NotificationsPage() {
  const q = useQuery({ queryKey: ['partner-notifications'], queryFn: () => api.get<{ data: NotificationDto[]; unread: number }>('/notifications') });
  const readAll = useCrudMutation(() => api.post('/notifications/read-all', {}), { invalidate: [['partner-notifications']] });
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Invoices, reminders and account changes."
        actions={
          !!q.data?.unread && (
            <Button variant="outline" onClick={() => readAll.mutate(undefined)}>
              Mark all read
            </Button>
          )
        }
      />
      <Card>
        {q.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : !q.data?.data.length ? (
          <EmptyState icon={Bell} title="Nothing yet" />
        ) : (
          <ul className="divide-y divide-border">
            {q.data.data.map((n) => (
              <li key={n.id} className={`flex gap-3 px-5 py-3 text-sm ${n.readAt ? '' : 'bg-blue-50/60'}`}>
                <Bell className={`mt-0.5 size-4 shrink-0 ${n.type.includes('OVERDUE') || n.type.includes('SUSPENDED') ? 'text-red-500' : 'text-slate-400'}`} />
                <div className="flex-1">
                  <p className="font-medium">{n.title}</p>
                  {n.body && <p className="text-muted-foreground">{n.body}</p>}
                </div>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
