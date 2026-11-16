import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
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
      </div>
    </>
  );
}
