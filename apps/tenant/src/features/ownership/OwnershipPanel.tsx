import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, BadgeCheck, Loader2, Minus, Plus, UserPlus } from 'lucide-react';
import { OWNERSHIP_VERIFICATION_STATUSES, humanize, type OwnershipDto, type OwnershipTransferDto } from '@rems/shared-types';
import { LoadingSkeleton, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { CustomerPicker } from '@/features/customers/CustomerPicker';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

interface Share {
  customerId: string;
  percentage: string;
}

function SharesEditor({ shares, setShares }: { shares: Share[]; setShares: (s: Share[]) => void }) {
  const total = shares.reduce((s, x) => s + (Number(x.percentage) || 0), 0);
  return (
    <div className="space-y-2">
      {shares.map((s, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className="flex-1">
            <CustomerPicker value={s.customerId} onChange={(id) => setShares(shares.map((x, j) => (j === i ? { ...x, customerId: id } : x)))} />
          </div>
          <Input
            className="w-24"
            inputMode="decimal"
            value={s.percentage}
            onChange={(e) => setShares(shares.map((x, j) => (j === i ? { ...x, percentage: e.target.value } : x)))}
            aria-label="Percentage"
          />
          <span className="text-sm text-muted-foreground">%</span>
          {shares.length > 1 && (
            <Button variant="ghost" size="icon" aria-label="Remove owner" onClick={() => setShares(shares.filter((_, j) => j !== i))}>
              <Minus />
            </Button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between">
        <Button variant="outline" size="sm" onClick={() => setShares([...shares, { customerId: '', percentage: '' }])}>
          <Plus /> Another owner
        </Button>
        <span className="text-sm text-muted-foreground">Total: {total.toFixed(2)}%</span>
      </div>
    </div>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

export function OwnershipPanel({ propertyId, records, loading }: { propertyId: string; records: OwnershipDto[]; loading: boolean }) {
  const { can } = useAuth();
  const [registering, setRegistering] = useState(false);
  const [transferFrom, setTransferFrom] = useState<OwnershipDto | null>(null);
  const transfers = useQuery({
    queryKey: ['ownership', 'transfers', propertyId],
    queryFn: () => api.get<{ data: OwnershipTransferDto[] }>(`/ownership/transfers?propertyId=${propertyId}`),
  });
  const invalidate = [['ownership'], ['history'], ['dashboard']];
  const verify = useCrudMutation((v: { id: string; status: string }) => api.patch(`/ownership/${v.id}/verification`, { status: v.status }), {
    success: 'Verification updated.',
    invalidate,
  });
  const active = records.filter((r) => !r.endDate);
  const past = records.filter((r) => r.endDate);
  const activeTotal = active.reduce((s, r) => s + Number(r.percentage), 0);
  const manage = can('ownership:manage');

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Ownership</CardTitle>
        {manage && activeTotal < 100 && (
          <Button size="sm" variant="outline" onClick={() => setRegistering(true)}>
            <UserPlus /> Register owner
          </Button>
        )}
      </CardHeader>
      {loading ? (
        <LoadingSkeleton rows={2} />
      ) : (
        <>
          {active.length === 0 ? (
            <p className="px-5 py-4 text-sm text-muted-foreground">No current owner recorded.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Owner</Th>
                  <Th className="text-right">Share</Th>
                  <Th>Since</Th>
                  <Th>Verification</Th>
                  {manage && <Th className="text-right">Actions</Th>}
                </tr>
              </thead>
              <tbody>
                {active.map((r) => (
                  <tr key={r.id}>
                    <Td>
                      <Link to={`/customers/${r.customerId}`} className="font-medium text-primary hover:underline">
                        {r.customerName}
                      </Link>
                      <p className="text-xs text-muted-foreground">{r.customerCode}</p>
                    </Td>
                    <Td className="text-right">{r.percentage}%</Td>
                    <Td>{formatDate(r.startDate)}</Td>
                    <Td>
                      {manage ? (
                        <Select className="h-8 w-32" value={r.verificationStatus} onChange={(e) => verify.mutate({ id: r.id, status: e.target.value })}>
                          {OWNERSHIP_VERIFICATION_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {humanize(s)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <StatusBadge status={r.verificationStatus} />
                      )}
                    </Td>
                    {manage && (
                      <Td className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setTransferFrom(r)}>
                          <ArrowRightLeft /> Transfer
                        </Button>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {(past.length > 0 || (transfers.data?.data.length ?? 0) > 0) && (
            <div className="border-t border-border px-5 py-4">
              <p className="mb-2 text-sm font-medium">Transfer history</p>
              <ul className="space-y-2 text-sm">
                {transfers.data?.data.map((t) => (
                  <li key={t.id} className="rounded-md bg-muted/60 px-3 py-2">
                    <div className="flex justify-between">
                      <span className="font-medium">
                        {t.transferNumber} · {formatDate(t.transferDate)}
                      </span>
                      <span className="text-xs text-muted-foreground">approved by {t.approvedByName ?? '—'}</span>
                    </div>
                    <p className="text-xs">
                      {t.from.map((f) => `${f.customerName} (${f.percentage}%)`).join(', ')} → {t.to.map((f) => `${f.customerName} (${f.percentage}%)`).join(', ')}
                    </p>
                    <p className="text-xs text-muted-foreground">{t.reason}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <RegisterDialog open={registering} onClose={() => setRegistering(false)} propertyId={propertyId} remaining={100 - activeTotal} />
      {transferFrom && <TransferDialog record={transferFrom} onClose={() => setTransferFrom(null)} />}
      {verify.isPending && <Loader2 className="m-3 size-4 animate-spin" />}
    </Card>
  );
}

function RegisterDialog({ open, onClose, propertyId, remaining }: { open: boolean; onClose: () => void; propertyId: string; remaining: number }) {
  const [shares, setShares] = useState<Share[]>([{ customerId: '', percentage: String(remaining) }]);
  const [startDate, setStartDate] = useState(today());
  const [notes, setNotes] = useState('');
  const m = useCrudMutation(() => api.post('/ownership', { propertyId, startDate, notes, owners: shares }), {
    success: 'Ownership recorded.',
    invalidate: [['ownership'], ['history'], ['dashboard'], ['customer']],
    onSuccess: onClose,
  });
  const valid = shares.every((s) => s.customerId && Number(s.percentage) > 0);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Register ownership"
      description={`Up to ${remaining.toFixed(2)}% can be assigned. Use this for existing owners; sales will create ownership automatically (Phase 4).`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate(undefined)}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SharesEditor shares={shares} setShares={setShares} />
        <FormField label="Ownership start date" required>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </FormField>
        <FormField label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
      </div>
    </Dialog>
  );
}

function TransferDialog({ record, onClose }: { record: OwnershipDto; onClose: () => void }) {
  const [shares, setShares] = useState<Share[]>([{ customerId: '', percentage: record.percentage }]);
  const [transferDate, setDate] = useState(today());
  const [reason, setReason] = useState('');
  const m = useCrudMutation(() => api.post(`/ownership/${record.id}/transfer`, { transferDate, reason, newOwners: shares }), {
    success: 'Ownership transferred.',
    invalidate: [['ownership'], ['history'], ['dashboard'], ['customer']],
    onSuccess: onClose,
  });
  const total = shares.reduce((s, x) => s + (Number(x.percentage) || 0), 0);
  const valid = shares.every((s) => s.customerId && Number(s.percentage) > 0) && Math.abs(total - Number(record.percentage)) < 0.001 && reason.trim().length >= 3;
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Transfer ${record.customerName}'s ${record.percentage}% share`}
      description="The current record is ended on the transfer date (kept in history) and new records are created."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate(undefined)}>
            {m.isPending && <Loader2 className="animate-spin" />}
            <BadgeCheck /> Approve & record transfer
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SharesEditor shares={shares} setShares={setShares} />
        {Math.abs(total - Number(record.percentage)) >= 0.001 && (
          <p className="text-xs text-destructive">New shares must add up to exactly {record.percentage}%.</p>
        )}
        <FormField label="Transfer date" required>
          <Input type="date" value={transferDate} min={record.startDate} onChange={(e) => setDate(e.target.value)} />
        </FormField>
        <FormField label="Reason" required hint="Sale, gift, inheritance… Recorded with your name as approver.">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </div>
    </Dialog>
  );
}
