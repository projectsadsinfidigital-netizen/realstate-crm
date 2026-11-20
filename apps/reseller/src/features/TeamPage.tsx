import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, UserCog, Users } from 'lucide-react';
import {
  RESELLER_USER_ROLE_LABELS,
  resellerInviteSchema,
  type ResellerCompanyDto,
  type ResellerTeamMemberDto,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Dialog, FormField, Select } from '@rems/ui/components/ui/form';
import { Badge, Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { api } from '@rems/ui/services/api';
import { usePartnerAccess } from '@/lib/partner';

const teamKey = ['partner-team'];

function EditMemberDialog({ member, companies, onClose }: { member: ResellerTeamMemberDto | null; companies: ResellerCompanyDto[]; onClose: () => void }) {
  const [role, setRole] = useState(member?.role ?? 'SUB_RESELLER_ADMIN');
  const [status, setStatus] = useState(member?.status ?? 'ACTIVE');
  const [assigned, setAssigned] = useState<Set<string>>(new Set(member?.companyIds ?? []));
  const save = useCrudMutation(
    async () => {
      if (!member) return;
      if (role !== member.role || status !== member.status) await api.patch(`/team/${member.id}`, { role, status });
      if (role === 'SUB_RESELLER_ADMIN') await api.put(`/team/${member.id}/companies`, { companyIds: [...assigned] });
    },
    { success: 'Team member updated.', invalidate: [teamKey], onSuccess: onClose },
  );
  if (!member) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={member.fullName}
      description={member.email}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate(undefined)} disabled={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <FormField label="Role" hint="Partner admins manage everything; staff only see the companies assigned to them.">
          <Select value={role} onChange={(e) => setRole(e.target.value as typeof role)} disabled={member.isOwner}>
            <option value="RESELLER_ADMIN">{RESELLER_USER_ROLE_LABELS.RESELLER_ADMIN}</option>
            <option value="SUB_RESELLER_ADMIN">{RESELLER_USER_ROLE_LABELS.SUB_RESELLER_ADMIN}</option>
          </Select>
        </FormField>
        <FormField label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} disabled={member.isOwner}>
            <option value="ACTIVE">Active</option>
            <option value="DISABLED">Disabled (cannot sign in)</option>
          </Select>
        </FormField>
        {role === 'SUB_RESELLER_ADMIN' && (
          <FormField label="Companies this person can see">
            <div className="max-h-60 space-y-1 overflow-y-auto rounded-md border border-border p-2">
              {companies.length === 0 && <p className="text-sm text-muted-foreground">No companies yet.</p>}
              {companies.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={assigned.has(c.id)}
                    onChange={(e) =>
                      setAssigned((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(c.id);
                        else n.delete(c.id);
                        return n;
                      })
                    }
                  />
                  {c.name}
                </label>
              ))}
            </div>
          </FormField>
        )}
      </div>
    </Dialog>
  );
}

export function TeamPage() {
  const { me } = usePartnerAccess();
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<ResellerTeamMemberDto | null>(null);
  const team = useQuery({ queryKey: teamKey, queryFn: () => api.get<{ data: ResellerTeamMemberDto[] }>('/team') });
  const companies = useQuery({ queryKey: ['partner-companies'], queryFn: () => api.get<{ data: ResellerCompanyDto[] }>('/companies') });
  const invite = useCrudMutation((v: unknown) => api.post('/team', v), { success: 'Team member added.', invalidate: [teamKey], onSuccess: () => setInviting(false) });
  const names = new Map((companies.data?.data ?? []).map((c) => [c.id, c.name]));

  return (
    <>
      <PageHeader
        title="Team"
        description="People who work on your partner account."
        actions={
          <Button onClick={() => setInviting(true)}>
            <Plus /> Add member
          </Button>
        }
      />
      <Card>
        {team.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : team.isError ? (
          <ErrorState error={team.error} onRetry={() => team.refetch()} />
        ) : !team.data?.data.length ? (
          <EmptyState icon={Users} title="No team members" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Role</Th>
                <Th>Companies</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {team.data.data.map((m) => (
                <tr key={m.id}>
                  <Td data-label="Name">
                    <span className="font-medium">{m.fullName}</span> {m.isOwner && <Badge tone="blue">Owner</Badge>}
                    <p className="text-xs text-muted-foreground">{m.email}</p>
                  </Td>
                  <Td data-label="Role">{RESELLER_USER_ROLE_LABELS[m.role]}</Td>
                  <Td data-label="Companies" className="text-sm">
                    {m.role === 'RESELLER_ADMIN' ? 'All' : m.companyIds.map((id) => names.get(id) ?? '…').join(', ') || 'None assigned'}
                  </Td>
                  <Td data-label="Status">
                    <StatusBadge status={m.status} />
                  </Td>
                  <Td className="text-right">
                    {m.id !== me?.resellerUserId && (
                      <Button variant="ghost" size="sm" onClick={() => setEditing(m)}>
                        <UserCog /> Edit
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <FieldsDialog
        open={inviting}
        onClose={() => setInviting(false)}
        title="Add a team member"
        description="They sign in at this portal with the email and password below."
        schema={resellerInviteSchema}
        initial={{ role: 'SUB_RESELLER_ADMIN' }}
        toInput={(v) => ({ ...v, companyIds: [] })}
        submitLabel="Add"
        pending={invite.isPending}
        onSubmit={(v) => invite.mutate(v)}
        fields={[
          { name: 'fullName', label: 'Full name', required: true },
          { name: 'email', label: 'Email', required: true },
          { name: 'phone', label: 'Phone' },
          { name: 'password', label: 'Initial password', required: true, hint: 'At least 8 characters.' },
          {
            name: 'role',
            label: 'Role',
            type: 'select',
            options: [
              { value: 'SUB_RESELLER_ADMIN', label: `${RESELLER_USER_ROLE_LABELS.SUB_RESELLER_ADMIN} (assigned companies only)` },
              { value: 'RESELLER_ADMIN', label: RESELLER_USER_ROLE_LABELS.RESELLER_ADMIN },
            ],
          },
        ]}
      />
      {editing && <EditMemberDialog key={editing.id} member={editing} companies={companies.data?.data ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

