import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Crown, Loader2 } from 'lucide-react';
import type { RoleListItem, UserListItem } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Input } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { api } from '@rems/ui/services/api';

/**
 * Team roles can be combined; Broker and Customer stand alone (the server enforces the same).
 * The Owner role is never offered – ownership changes only by transfer.
 */
function RolePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { can } = useAuth();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<{ data: RoleListItem[] }>('/roles'), enabled: can('roles:read') });
  if (!can('roles:read')) return <p className="text-xs text-muted-foreground">You need permission to view roles.</p>;
  const list = (roles.data?.data ?? []).filter((r) => r.kind !== 'OWNER');
  const kindOf = (id: string) => list.find((r) => r.id === id)?.kind;
  const toggle = (r: RoleListItem, checked: boolean) => {
    if (!checked) return onChange(value.filter((x) => x !== r.id));
    if (r.kind !== 'ADMIN') return onChange([r.id]);
    onChange([...value.filter((x) => kindOf(x) === 'ADMIN'), r.id]);
  };
  const group = (title: string, items: RoleListItem[]) =>
    items.length > 0 && (
      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</p>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {items.map((r) => (
            <label key={r.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
              <input type="checkbox" checked={value.includes(r.id)} onChange={(e) => toggle(r, e.target.checked)} />
              {r.name}
            </label>
          ))}
        </div>
      </div>
    );
  return (
    <div className="space-y-3">
      {group('Team (admin) roles – can be combined', list.filter((r) => r.kind === 'ADMIN'))}
      {group('Broker or customer – on their own', list.filter((r) => r.kind !== 'ADMIN'))}
    </div>
  );
}

export function AddUserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [fullName, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [roleIds, setRoles] = useState<string[]>([]);
  const m = useCrudMutation(() => api.post<{ linkedExistingLogin: boolean }>('/users', { fullName, email, phone, password, roleIds }), {
    invalidate: [['users'], ['roles'], ['billing']],
    success: 'User added.',
    onSuccess: () => {
      setName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setRoles([]);
      onClose();
    },
  });
  const valid = fullName.trim().length >= 2 && /\S+@\S+\.\S+/.test(email) && password.length >= 8 && roleIds.length > 0;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add user"
      description="Creates a login for this person. If the email already has a login (e.g. at another company), it is linked and their password stays the same."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={!valid || m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Add user
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Full name" required>
          <Input value={fullName} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </FormField>
        <FormField label="Email (login)" required>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        <FormField label="Initial password" required hint="At least 8 characters; share it securely">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </FormField>
        <FormField label="Roles" required className="sm:col-span-2">
          <RolePicker value={roleIds} onChange={setRoles} />
        </FormField>
      </div>
    </Dialog>
  );
}

export function EditUserDialog({ user, onClose }: { user: UserListItem; onClose: () => void }) {
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<{ data: RoleListItem[] }>('/roles') });
  const currentIds = roles.data?.data.filter((r) => user.roles.some((ur) => ur.key === r.key)).map((r) => r.id) ?? [];
  const [roleIds, setRoles] = useState<string[] | null>(null);
  const [fullName, setName] = useState(user.fullName);
  const [status, setStatus] = useState(user.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE');
  // The owner can only change their name here; roles and status stay fixed until ownership is transferred.
  const body = user.isOwner ? { fullName } : { fullName, status, roleIds: roleIds ?? undefined };
  const m = useCrudMutation(() => api.patch(`/users/${user.id}`, body), {
    invalidate: [['users'], ['roles']],
    success: 'User updated.',
    onSuccess: onClose,
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit ${user.fullName}`}
      description={user.email}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate(undefined)} disabled={m.isPending || (roleIds !== null && roleIds.length === 0)}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <FormField label="Full name">
          <Input value={fullName} onChange={(e) => setName(e.target.value)} />
        </FormField>
        {user.isOwner ? (
          <p className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <Crown className="mt-0.5 size-4 shrink-0" />
            This is the company owner. The owner always has full access and cannot be disabled. To hand the company over,
            use “Transfer ownership” on the Company page.
          </p>
        ) : (
          <>
            <FormField label="Status" hint="Disabled users cannot sign in to this company. Nothing is deleted.">
              <Select value={status} onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'DISABLED')}>
                <option value="ACTIVE">Active</option>
                <option value="DISABLED">Disabled</option>
              </Select>
            </FormField>
            <FormField label="Roles">
              <RolePicker value={roleIds ?? currentIds} onChange={setRoles} />
            </FormField>
          </>
        )}
      </div>
    </Dialog>
  );
}
