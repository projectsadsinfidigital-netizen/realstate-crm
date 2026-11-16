import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, ClipboardPlus, LayoutGrid, Pencil, XCircle } from 'lucide-react';
import { humanize, type OwnershipDto, type Paginated, type PropertyDto, type PropertyStatus } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog } from '@rems/ui/components/common/feedback';
import { HistoryPanel } from '@rems/ui/components/common/HistoryPanel';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@rems/ui/components/ui/primitives';
import { DocumentsPanel } from '@/features/documents/DocumentsPanel';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { OwnershipPanel } from '@/features/ownership/OwnershipPanel';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { areaLabel, formatINR } from '@rems/utils/format';
import { api } from '@rems/ui/services/api';
import { PropertyFormDialog } from './PropertyForms';

const ACTIONS: Record<string, { to: PropertyStatus; label: string; icon: typeof Ban; destructive?: boolean }[]> = {
  AVAILABLE: [
    { to: 'BLOCKED', label: 'Block', icon: Ban },
    { to: 'CANCELLED', label: 'Withdraw', icon: XCircle, destructive: true },
  ],
  BLOCKED: [
    { to: 'AVAILABLE', label: 'Make available', icon: CheckCircle2 },
    { to: 'CANCELLED', label: 'Withdraw', icon: XCircle, destructive: true },
  ],
  CANCELLED: [{ to: 'AVAILABLE', label: 'Re-list', icon: CheckCircle2 }],
};

export function PropertyDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState<PropertyStatus | null>(null);
  const q = useQuery({ queryKey: ['property', id], queryFn: () => api.get<PropertyDto>(`/properties/${id}`) });
  const owners = useQuery({
    queryKey: ['ownership', 'property', id],
    queryFn: () => api.get<Paginated<OwnershipDto>>(`/ownership?propertyId=${id}&activeOnly=false&pageSize=100`),
    enabled: can('ownership:read'),
  });
  const status = useCrudMutation(
    (v: { status: PropertyStatus; reason: string }) => api.patch<PropertyDto>(`/properties/${id}/status`, { ...v, version: q.data!.version }),
    { success: 'Status changed.', invalidate: [['property', id], ['properties'], ['history'], ['dashboard']], onSuccess: () => setTarget(null) },
  );

  if (q.isLoading) return <LoadingSkeleton rows={6} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data!;
  const manage = can('inventory:manage');

  return (
    <>
      <Link to="/inventory" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Inventory
      </Link>
      <PageHeader
        title={p.propertyCode}
        description={`${humanize(p.propertyType)} · ${p.projectName}${p.layoutName ? ` · ${p.layoutName}` : ''}`}
        actions={
          <>
            {p.layoutId && (
              <Link to={`/layouts/${p.layoutId}/grid`}>
                <Button variant="outline">
                  <LayoutGrid /> Plot grid
                </Button>
              </Link>
            )}
            {p.status === 'AVAILABLE' && can('bookings:manage') && (
              <Link to={`/bookings/new?propertyId=${p.id}`}>
                <Button>
                  <ClipboardPlus /> Book
                </Button>
              </Link>
            )}
          {manage && (
            <>
              {(ACTIONS[p.status] ?? []).map((a) => (
                <Button key={a.to} variant="outline" onClick={() => setTarget(a.to)}>
                  <a.icon /> {a.label}
                </Button>
              ))}
              <Button onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
            </>
          )}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Property</CardTitle>
              <StatusBadge status={p.status} />
            </CardHeader>
            <CardContent className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
              <Row k="Total price" v={<span className="text-base font-semibold">{formatINR(p.totalPrice)}</span>} />
              <Row k="Rate" v={`${formatINR(p.ratePerUnit)} per ${areaLabel[p.rateUnit]}`} />
              <Row k="Area" v={`${Number(p.area).toLocaleString('en-IN')} ${areaLabel[p.areaUnit]}`} />
              {p.plotNumber && <Row k="Plot no." v={p.plotNumber} />}
              {p.unitNumber && <Row k="Unit no." v={p.unitNumber} />}
              {p.block && <Row k="Tower / block" v={p.block} />}
              {p.floorNumber !== null && <Row k="Floor" v={p.floorNumber} />}
              {p.carpetArea && <Row k="Carpet area" v={`${p.carpetArea} ${areaLabel[p.areaUnit]}`} />}
              {p.builtUpArea && <Row k="Built-up area" v={`${p.builtUpArea} ${areaLabel[p.areaUnit]}`} />}
              <Row k="Facing" v={p.facing} />
              {p.commercialUsage && <Row k="Commercial usage" v={p.commercialUsage} />}
              {p.description && <p className="pt-2 text-muted-foreground sm:col-span-2">{p.description}</p>}
              {['RESERVED', 'BOOKED', 'SOLD'].includes(p.status) && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:col-span-2">
                  The price is locked while the property is {p.status.toLowerCase()}. Status changes go through its booking.
                </p>
              )}
            </CardContent>
          </Card>
          {can('ownership:read') && (
            <OwnershipPanel propertyId={p.id} records={owners.data?.data ?? []} loading={owners.isLoading} />
          )}
          <DocumentsPanel entityType="property" entityId={p.id} />
        </div>
        <HistoryPanel path={`/properties/${p.id}/history`} />
      </div>

      <PropertyFormDialog open={editing} onClose={() => setEditing(false)} property={p} />
      <ConfirmDialog
        open={!!target}
        title={`Change status to ${target ? humanize(target) : ''}?`}
        message={`${p.propertyCode} is currently ${humanize(p.status)}.`}
        confirmLabel="Change status"
        requireReason
        destructive={target === 'CANCELLED'}
        pending={status.isPending}
        onConfirm={(reason) => target && status.mutate({ status: target, reason })}
        onClose={() => setTarget(null)}
      />
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-border/60 py-1.5">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v ?? '—'}</span>
    </div>
  );
}
