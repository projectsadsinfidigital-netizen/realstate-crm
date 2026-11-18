import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { DoorClosed, Loader2 } from 'lucide-react';
import { ConfirmDialog } from '@rems/ui/components/common/feedback';
import { formatDate } from '@rems/ui/lib/utils';
import { updateCompanySchema, type CompanyDetailDto, type Paginated, type UserListItem } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { CompanyProfileFields, companyFormValues, type CompanyFormIn, type CompanyFormOut } from '@rems/ui/features/CompanyProfileFields';
import { OwnerCard } from '@rems/ui/features/OwnerCard';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { api } from '@rems/ui/services/api';

/** Company name, legal name, GSTIN and address (used on invoices), plus the owner. */
export function CompanyProfilePage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['company-profile'], queryFn: () => api.get<CompanyDetailDto>('/company') });
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <ProfileForm company={q.data!} canEdit={can('settings:manage')} />;
}

function Ownership({ company }: { company: CompanyDetailDto }) {
  const { me } = useAuth();
  const isOwner = !!me?.isOwner;
  const users = useQuery({
    queryKey: ['users', 'owner-candidates'],
    queryFn: () => api.get<Paginated<UserListItem>>('/users?pageSize=100'),
    enabled: isOwner,
  });
  const candidates = (users.data?.data ?? []).filter((u) => u.memberKind === 'ADMIN' && u.status === 'ACTIVE');
  const m = useCrudMutation(
    (v: { userId: string; reason: string }) => api.post('/company/owner/transfer', { userId: v.userId, reason: v.reason || undefined }),
    { success: 'Ownership transferred.', invalidate: [['company-profile'], ['users'], ['me']] },
  );
  return (
    <OwnerCard
      owner={company.owner}
      candidates={candidates}
      canTransfer={isOwner && me?.subscription?.access !== 'READ_ONLY'}
      pending={m.isPending}
      onTransfer={(userId, reason, done) => m.mutate({ userId, reason }, { onSuccess: done })}
    />
  );
}

function ProfileForm({ company, canEdit }: { company: CompanyDetailDto; canEdit: boolean }) {
  const form = useForm<CompanyFormIn, unknown, CompanyFormOut>({ resolver: zodResolver(updateCompanySchema), values: companyFormValues(company) });
  const m = useCrudMutation((v: CompanyFormOut) => api.patch('/company', v), { success: 'Company profile saved.', invalidate: [['company-profile'], ['me']] });
  return (
    <>
      <PageHeader title="Company" description={`${company.slug} · used on invoices and documents`} />
      <div className="space-y-6">
        <Ownership company={company} />
        <Card>
          <CardContent className="py-5">
            <fieldset disabled={!canEdit}>
              <CompanyProfileFields form={form} />
            </fieldset>
            {canEdit && (
              <div className="mt-5 flex justify-end">
                <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
                  {m.isPending && <Loader2 className="animate-spin" />} Save
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
        <CloseCompany company={company} />
      </div>
    </>
  );
}

/** Owner only: ask the platform to close the company (the Super Admin reviews it). */
function CloseCompany({ company }: { company: CompanyDetailDto }) {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const opts = { invalidate: [['company-profile']] };
  const request = useCrudMutation((reason: string) => api.post('/company/closure-request', { reason }), {
    ...opts,
    success: 'Request sent. The platform team will review it.',
    onSuccess: () => setOpen(false),
  });
  const cancel = useCrudMutation(() => api.post('/company/closure-request/cancel', {}), {
    ...opts,
    success: 'Request withdrawn.',
    onSuccess: () => setCancelling(false),
  });
  if (!me?.isOwner) return null;
  const r = company.closureRequest;
  const waiting = r?.status === 'PENDING';
  return (
    <Card className="border-red-200">
      <CardContent className="flex flex-wrap items-start justify-between gap-4 py-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
            <DoorClosed className="size-5" />
          </span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-slate-900">Close company</p>
            {waiting ? (
              <p className="mt-0.5 text-amber-800">
                Your request from {formatDate(r.createdAt)} is waiting for review. Everything keeps working until it is approved.
              </p>
            ) : (
              <p className="mt-0.5 text-slate-600">
                Ask us to close this company. After approval nobody can sign in. Your records are kept, not erased, so the company can be reopened later.
              </p>
            )}
            {r?.status === 'REJECTED' && (
              <p className="mt-1 text-slate-700">
                Your last request was declined{r.decisionNote ? `: “${r.decisionNote}”` : '.'}
              </p>
            )}
          </div>
        </div>
        {waiting ? (
          <Button variant="outline" onClick={() => setCancelling(true)}>
            Withdraw request
          </Button>
        ) : (
          <Button variant="outline" className="text-red-700 hover:bg-red-50 hover:text-red-800" onClick={() => setOpen(true)}>
            Request closure
          </Button>
        )}
      </CardContent>
      <ConfirmDialog
        open={open}
        title={`Close ${company.name}?`}
        message="Your request goes to the platform team. Until they approve it, you and your team can keep working."
        confirmLabel="Send request"
        destructive
        requireReason
        pending={request.isPending}
        onConfirm={(reason) => request.mutate(reason)}
        onClose={() => setOpen(false)}
      />
      <ConfirmDialog
        open={cancelling}
        title="Withdraw the closure request?"
        message="The company stays open as it is."
        confirmLabel="Withdraw"
        pending={cancel.isPending}
        onConfirm={() => cancel.mutate(undefined)}
        onClose={() => setCancelling(false)}
      />
    </Card>
  );
}
