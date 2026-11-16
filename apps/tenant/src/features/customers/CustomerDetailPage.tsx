import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BadgeCheck, FileText, Pencil, ShieldX } from 'lucide-react';
import type { CustomerDto, OwnershipDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { HistoryPanel } from '@rems/ui/components/common/HistoryPanel';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { DocumentsPanel } from '@/features/documents/DocumentsPanel';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { CustomerFormDialog } from './CustomerForm';
import { CustomerAccountCard, CustomerRemindersCard } from './CustomerAccount';

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const q = useQuery({
    queryKey: ['customer', id],
    queryFn: () => api.get<{ customer: CustomerDto; ownership: OwnershipDto[] | null }>(`/customers/${id}`),
  });
  const kyc = useCrudMutation((kycStatus: 'VERIFIED' | 'REJECTED' | 'PENDING') => api.patch(`/customers/${id}`, { kycStatus }), {
    success: 'KYC status updated.',
    invalidate: [['customer', id], ['customers'], ['history']],
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { customer: c, ownership } = q.data!;
  const manage = can('customers:manage');

  return (
    <>
      <Link to="/customers" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Customers
      </Link>
      <PageHeader
        title={c.fullName}
        description={`${c.customerCode} · ${c.mobile}`}
        actions={
          <>
            {can('transactions:read') && (
              <Link to={`/customers/${c.id}/statement`}>
                <Button variant="outline">
                  <FileText /> Statement
                </Button>
              </Link>
            )}
            {manage && (
              <Button onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {can('transactions:read') && <CustomerAccountCard customerId={c.id} />}
          <Card>
            <CardHeader>
              <CardTitle>Profile</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
              <Row k="Mobile" v={c.mobile} />
              <Row k="Alternate" v={c.alternateMobile} />
              <Row k="Email" v={c.email} />
              <Row k="Date of birth" v={c.dateOfBirth && formatDate(c.dateOfBirth)} />
              <Row k="Address" v={[c.address, c.city, c.state, c.pincode].filter(Boolean).join(', ')} />
              <Row k="Status" v={<StatusBadge status={c.status} />} />
              {c.notes && <p className="pt-2 text-muted-foreground sm:col-span-2">{c.notes}</p>}
            </CardContent>
          </Card>

          {ownership && (
            <Card>
              <CardHeader>
                <CardTitle>Properties owned</CardTitle>
              </CardHeader>
              {ownership.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted-foreground">No ownership records.</p>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Property</Th>
                      <Th className="text-right">Share</Th>
                      <Th>From</Th>
                      <Th>Until</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {ownership.map((o) => (
                      <tr key={o.id} className={o.endDate ? 'text-muted-foreground' : ''}>
                        <Td>
                          <Link to={`/inventory/${o.propertyId}`} className="font-medium text-primary hover:underline">
                            {o.propertyCode}
                          </Link>
                          <p className="text-xs text-muted-foreground">{o.projectName}</p>
                        </Td>
                        <Td className="text-right">{o.percentage}%</Td>
                        <Td>{formatDate(o.startDate)}</Td>
                        <Td>{o.endDate ? formatDate(o.endDate) : 'Current'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          )}
          <DocumentsPanel entityType="customer" entityId={c.id} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>KYC</CardTitle>
              <StatusBadge status={c.kycStatus} />
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row k="PAN" v={c.panNumber} />
              <Row k="Aadhaar" v={c.aadhaarLast4 ? `XXXX XXXX ${c.aadhaarLast4}` : null} />
              {!can('kyc:read') && <p className="text-xs text-muted-foreground">KYC values are masked for your role.</p>}
              {manage && (
                <div className="flex gap-2 pt-2">
                  {c.kycStatus !== 'VERIFIED' && (
                    <Button size="sm" onClick={() => kyc.mutate('VERIFIED')} disabled={kyc.isPending}>
                      <BadgeCheck /> Mark verified
                    </Button>
                  )}
                  {c.kycStatus !== 'REJECTED' && (
                    <Button size="sm" variant="outline" onClick={() => kyc.mutate('REJECTED')} disabled={kyc.isPending}>
                      <ShieldX /> Reject
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
          {can('installments:read') && <CustomerRemindersCard customerId={c.id} />}
          <HistoryPanel path={`/customers/${c.id}/history`} />
        </div>
      </div>
      <CustomerFormDialog open={editing} onClose={() => setEditing(false)} customer={c} />
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-border/60 py-1.5">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v || '—'}</span>
    </div>
  );
}
