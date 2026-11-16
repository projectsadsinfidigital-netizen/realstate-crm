import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Loader2, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  createRoleSchema,
  humanize,
  OWNER_ONLY_PERMISSIONS,
  type MemberKind,
  type PermissionKey,
  type RoleListItem,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { api, ApiError } from '@rems/ui/services/api';

interface PermissionRow {
  key: string;
  module: string;
  description: string;
}

type FormIn = z.input<typeof createRoleSchema>;
type FormOut = z.output<typeof createRoleSchema>;

const OWNER_ONLY = new Set<string>(OWNER_ONLY_PERMISSIONS);

const KIND_LABEL: Record<MemberKind, { label: string; tone: 'amber' | 'blue' | 'green' | 'neutral' }> = {
  OWNER: { label: 'Owner', tone: 'amber' },
  ADMIN: { label: 'Team / admin', tone: 'blue' },
  BROKER: { label: 'Broker', tone: 'green' },
  CUSTOMER: { label: 'Customer', tone: 'neutral' },
};

function usePermissionGroups() {
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<{ data: PermissionRow[] }>('/permissions') });
  const byModule = useMemo(() => {
    const groups: Record<string, PermissionRow[]> = {};
    for (const p of perms.data?.data ?? []) (groups[p.module] ??= []).push(p);
    return groups;
  }, [perms.data]);
  return { perms, byModule };
}

/** Checkbox grid of company permissions. Owner-only permissions can never be granted to a role. */
function PermissionGrid({ register }: { register: ReturnType<typeof useForm<FormIn, unknown, FormOut>>['register'] }) {
  const { can } = useAuth();
  const { perms, byModule } = usePermissionGroups();
  if (perms.isLoading) return <LoadingSkeleton rows={3} />;
  if (perms.isError) return <ErrorState error={perms.error} onRetry={() => perms.refetch()} />;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(byModule).map(([module, rows]) => (
        <fieldset key={module} className="rounded-md border border-border p-3">
          <legend className="px-1 text-xs font-semibold uppercase text-muted-foreground">{humanize(module.replace(/-/g, '_'))}</legend>
          {rows.map((p) => {
            const ownerOnly = OWNER_ONLY.has(p.key);
            const grantable = !ownerOnly && (p.key.startsWith('self:') || can(p.key as PermissionKey));
            const reason = ownerOnly ? 'Only the owner can hold this' : grantable ? p.description : 'You do not have this permission';
            return (
              <label key={p.key} className="flex items-start gap-2 py-1 text-sm" title={reason}>
                <input type="checkbox" value={p.key} disabled={!grantable} className="mt-0.5" {...register('permissions')} />
                <span className={grantable ? '' : 'text-muted-foreground line-through'}>
                  {p.description}
                  {ownerOnly && <span className="ml-1 text-xs no-underline">(owner only)</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}

/** Create a custom role, or edit an existing admin role (built-in presets: permissions only). */
function RoleForm({ role, onDone }: { role?: RoleListItem; onDone: () => void }) {
  const queryClient = useQueryClient();
  const editing = !!role;
  const nameLocked = editing && role.isSystem;
  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(createRoleSchema),
    defaultValues: role
      ? { key: role.key, name: role.name, description: role.description ?? '', permissions: role.permissions }
      : { key: '', name: '', description: '', permissions: [] },
  });

  const mutation = useMutation({
    mutationFn: (v: FormOut) =>
      editing
        ? api.patch(`/roles/${role.id}`, nameLocked ? { permissions: v.permissions } : { name: v.name, description: v.description || null, permissions: v.permissions })
        : api.post<{ id: string }>('/roles', v),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      onDone();
    },
  });
  const errors = form.formState.errors;

  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-start justify-between">
        <div>
          <CardTitle>{editing ? `Edit ${role.name}` : 'New custom role'}</CardTitle>
          <CardDescription>
            {editing
              ? 'Changes apply to everyone with this role on their next action.'
              : 'Custom roles are team (admin) roles. Brokers and customers use their own fixed roles.'}
          </CardDescription>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onDone}>
          <X />
        </Button>
      </CardHeader>
      <CardContent>
        <form className="space-y-5" onSubmit={form.handleSubmit((v) => mutation.mutate(v))} noValidate>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="key">Key</Label>
              <Input id="key" placeholder="SITE_SUPERVISOR" disabled={editing} {...form.register('key')} />
              {errors.key && <p className="text-xs text-destructive">{errors.key.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="name">Name</Label>
              <Input id="name" placeholder="Site supervisor" disabled={nameLocked} {...form.register('name')} />
              {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="description">Description</Label>
              <Input id="description" disabled={nameLocked} {...form.register('description')} />
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium">Permissions</p>
            <PermissionGrid register={form.register} />
            {errors.permissions && <p className="mt-1 text-xs text-destructive">{errors.permissions.message}</p>}
          </div>

          {mutation.isError && (
            <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">
              {mutation.error instanceof ApiError ? mutation.error.message : 'Could not save the role.'}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onDone}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="animate-spin" />}
              {editing ? 'Save permissions' : 'Create role'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

const areaName = (module: string) => humanize(module.replace(/-/g, '_'));

/** Plain-language summary: which areas a role can use, with the exact rights on hover. */
function PermissionSummary({ role }: { role: RoleListItem }) {
  const { perms } = usePermissionGroups();
  if (role.kind === 'OWNER') return <p className="text-sm text-slate-700">Full access to everything, always</p>;
  const byKey = new Map((perms.data?.data ?? []).map((p) => [p.key, p]));
  const areas = new Map<string, string[]>();
  for (const key of role.permissions) {
    const p = byKey.get(key);
    if (!p || key.startsWith('self:')) continue;
    (areas.get(p.module) ?? areas.set(p.module, []).get(p.module)!).push(p.description);
  }
  const own = role.permissions.some((k) => k.startsWith('self:'));
  const list = [...areas.entries()].sort(([a], [b]) => a.localeCompare(b));
  const shown = list.slice(0, 7);
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">
        {role.permissions.length} permission{role.permissions.length === 1 ? '' : 's'}
        {own && ' · limited to their own records'}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {shown.map(([module, descriptions]) => (
          <span key={module} title={descriptions.join('\n')} className="cursor-help rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
            {areaName(module)}
          </span>
        ))}
        {list.length > shown.length && (
          <span title={list.slice(shown.length).map(([m]) => areaName(m)).join(', ')} className="cursor-help rounded-md px-1.5 py-0.5 text-xs text-muted-foreground">
            +{list.length - shown.length} more
          </span>
        )}
      </div>
    </div>
  );
}

export function RolesPage() {
  const { can, me } = useAuth();
  const [form, setForm] = useState<{ role?: RoleListItem } | null>(null);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<{ data: RoleListItem[] }>('/roles') });
  const readOnly = me?.subscription?.access === 'READ_ONLY';
  const manage = can('roles:manage') && !readOnly;
  const remove = useCrudMutation((id: string) => api.delete(`/roles/${id}`), { invalidate: [['roles']], success: 'Role deleted.' });

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description={
          can('roles:manage')
            ? 'You decide what each team role may do. Owner, broker and customer roles are fixed. Permissions are enforced by the server.'
            : 'Only the company owner can change roles. Permissions are enforced by the server.'
        }
        actions={
          can('roles:manage') && !form ? (
            <Button onClick={() => setForm({})} disabled={readOnly} title={readOnly ? 'Unavailable while the subscription is not active' : undefined}>
              <Plus /> New role
            </Button>
          ) : null
        }
      />
      {form && <RoleForm key={form.role?.id ?? 'new'} role={form.role} onDone={() => setForm(null)} />}
      <Card>
        {roles.isLoading ? (
          <LoadingSkeleton />
        ) : roles.isError ? (
          <ErrorState error={roles.error} onRetry={() => roles.refetch()} />
        ) : roles.data!.data.length === 0 ? (
          <EmptyState title="No roles" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Role</Th>
                <Th>Kind</Th>
                <Th>Permissions</Th>
                <Th>Users</Th>
                {manage && <Th />}
              </tr>
            </thead>
            <tbody>
              {roles.data!.data.map((r) => (
                <tr key={r.id} className="align-top">
                  <Td>
                    <p className="font-medium">{r.name}</p>
                    {r.description ? (
                      <p className="text-xs text-muted-foreground">{r.description}</p>
                    ) : (
                      !r.isSystem && <p className="font-mono text-xs text-muted-foreground">{r.key}</p>
                    )}
                  </Td>
                  <Td className="space-y-1">
                    <Badge tone={KIND_LABEL[r.kind].tone}>{KIND_LABEL[r.kind].label}</Badge>
                    <p className="text-xs text-muted-foreground">{r.isSystem ? 'Built-in' : 'Custom'}</p>
                  </Td>
                  <Td className="max-w-lg">
                    <PermissionSummary role={r} />
                  </Td>
                  <Td>{r.userCount}</Td>
                  {manage && (
                    <Td className="whitespace-nowrap text-right">
                      {r.editable ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setForm({ role: r })}>
                            <Pencil /> Edit
                          </Button>
                          {!r.isSystem && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={r.userCount > 0 || remove.isPending}
                              title={r.userCount > 0 ? 'Change the roles of its users first' : undefined}
                              onClick={() => {
                                if (window.confirm(`Delete the role "${r.name}"?`)) remove.mutate(r.id);
                              }}
                            >
                              <Trash2 /> Delete
                            </Button>
                          )}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Lock className="size-3" /> Fixed
                        </span>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
