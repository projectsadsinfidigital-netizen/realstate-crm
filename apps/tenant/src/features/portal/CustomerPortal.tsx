import { useQuery } from '@tanstack/react-query';
import { FileDown, Home } from 'lucide-react';
import { humanize, type CustomerPortalDto, type CustomerStatementDto, type ReceiptDto } from '@rems/shared-types';
import { StatementDownloads } from '@/features/customers/StatementView';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { formatINR } from '@rems/utils/format';
import { downloadReceipt } from '@rems/utils/pdf-lazy';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

/** Customer self-service: own bookings, payment schedule, receipts and ownership. Read-only. */
export function CustomerPortal() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['portal'], queryFn: () => api.get<CustomerPortalDto>('/portal') });
  const statement = useQuery({ queryKey: ['portal', 'statement'], queryFn: () => api.get<CustomerStatementDto>('/portal/statement') });
  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const receipt = async (id: string) => {
    try {
      downloadReceipt(await api.get<ReceiptDto>(`/portal/receipts/${id}`));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <>
      <PageHeader
        title={`Welcome, ${d.customer.fullName}`}
        description={`Customer ID ${d.customer.customerCode} · your bookings, payments and receipts.`}
        actions={<StatementDownloads statement={statement.data} csvPath="/portal/statement?format=csv" />}
      />
      {d.ownership.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Home className="size-4" /> Properties you own
            </CardTitle>
          </CardHeader>
          <div className="divide-y divide-border">
            {d.ownership.map((o) => (
              <div key={o.propertyCode} className="flex justify-between px-5 py-3 text-sm">
                <span>
                  <b>{o.propertyCode}</b> · {o.projectName}
                </span>
                <span className="text-muted-foreground">
                  {Number(o.percentage)} % since {formatDate(o.startDate)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
      {d.bookings.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">You have no bookings yet.</CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {d.bookings.map((b) => (
            <Card key={b.id}>
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>
                    {b.property.propertyCode} · {b.project.projectName}
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Booking {b.bookingNumber} · {formatDate(b.bookingDate)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <StatusBadge status={b.status} />
                  <StatusBadge status={b.paymentStatus} />
                </div>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-4">
                <Figure label="Price" value={formatINR(b.summary.payable, { decimals: false })} />
                <Figure label="Paid" value={formatINR(b.summary.netCollected, { decimals: false })} />
                <Figure label="Being verified" value={formatINR(b.summary.pendingVerification, { decimals: false })} />
                <Figure label="Balance" value={formatINR(b.summary.outstanding, { decimals: false })} strong />
              </CardContent>
              {b.installments.length > 0 && (
                <>
                  <p className="border-t border-border px-5 pt-4 text-sm font-semibold">Payment schedule</p>
                  <Table>
                    <thead>
                      <tr>
                        <Th>#</Th>
                        <Th>Due</Th>
                        <Th className="text-right">Amount</Th>
                        <Th className="text-right">Balance</Th>
                        <Th>Status</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {b.installments.map((i) => (
                        <tr key={i.id}>
                          <Td>{i.installmentNumber}</Td>
                          <Td>{formatDate(i.dueDate)}</Td>
                          <Td className="text-right">{formatINR(i.dueAmount, { decimals: false })}</Td>
                          <Td className="text-right">{formatINR(i.outstanding, { decimals: false })}</Td>
                          <Td>
                            <StatusBadge status={i.status} />
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </>
              )}
              {b.transactions.length > 0 && (
                <>
                  <p className="border-t border-border px-5 pt-4 text-sm font-semibold">Payments</p>
                  <Table>
                    <thead>
                      <tr>
                        <Th>Date</Th>
                        <Th>Method</Th>
                        <Th className="text-right">Amount</Th>
                        <Th>Status</Th>
                        <Th>Receipt</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {b.transactions.map((t) => (
                        <tr key={t.id}>
                          <Td>{formatDate(t.paymentDate)}</Td>
                          <Td>{humanize(t.paymentMethod)}</Td>
                          <Td className="text-right">
                            {t.type === 'REFUND' ? '−' : ''}
                            {formatINR(t.amount)}
                          </Td>
                          <Td>
                            <StatusBadge status={t.status} />
                          </Td>
                          <Td>
                            {t.receiptNumber ? (
                              <Button size="sm" variant="ghost" onClick={() => receipt(t.id)}>
                                <FileDown /> {t.receiptNumber}
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">After verification</span>
                            )}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={strong ? 'text-lg font-semibold' : 'text-lg'}>{value}</p>
    </div>
  );
}
