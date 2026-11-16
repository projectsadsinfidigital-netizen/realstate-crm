import { useState } from 'react';
import { Crown, Loader2 } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '../components/ui/primitives';
import { Dialog, FormField, Select } from '../components/ui/form';

export interface OwnerCandidate {
  id: string;
  fullName: string;
  email: string;
}

/**
 * Shows the company owner and, when allowed, lets the viewer hand ownership to another
 * active team member (tenant owner, or Super Admin). The server re-checks every rule.
 */
export function OwnerCard({
  owner,
  candidates,
  canTransfer,
  pending,
  onTransfer,
  note,
}: {
  owner: { fullName: string; email: string } | null;
  candidates: OwnerCandidate[];
  canTransfer: boolean;
  pending: boolean;
  onTransfer: (userId: string, reason: string, done: () => void) => void;
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  const close = () => {
    setOpen(false);
    setUserId('');
    setReason('');
  };
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-48 flex-1">
          <CardTitle className="flex items-center gap-2">
            <Crown className="size-4 text-amber-600" /> Owner
          </CardTitle>
          <CardDescription>{note ?? 'The owner always has full access, controls roles and cannot be removed.'}</CardDescription>
        </div>
        {canTransfer && (
          <Button variant="outline" onClick={() => setOpen(true)} disabled={candidates.length === 0} title={candidates.length === 0 ? 'Add an active team member first' : undefined}>
            Transfer ownership
          </Button>
        )}
      </CardHeader>
      <CardContent className="pb-5 text-sm">
        {owner ? (
          <>
            <p className="font-medium">{owner.fullName}</p>
            <p className="text-muted-foreground">{owner.email}</p>
          </>
        ) : (
          <p className="text-muted-foreground">No owner set.</p>
        )}
      </CardContent>
      <Dialog
        open={open}
        onClose={close}
        title="Transfer ownership"
        description="The new owner gets full control. The current owner stays on as Company Admin. Brokers and customers cannot be owners."
        footer={
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button onClick={() => onTransfer(userId, reason, close)} disabled={!userId || pending}>
              {pending && <Loader2 className="animate-spin" />} Transfer
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <FormField label="New owner" required>
            <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Choose a team member…</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} ({c.email})
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Reason" hint="Saved in the audit log">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </FormField>
        </div>
      </Dialog>
    </Card>
  );
}
