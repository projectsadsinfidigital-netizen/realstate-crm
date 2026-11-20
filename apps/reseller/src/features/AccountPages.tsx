import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Archive, Download, FileText, History, Loader2 } from 'lucide-react';
import { PARTNER_DOCUMENT_TYPES, humanize, resellerProfileSchema, type Paginated } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, StatusBadge } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { FormField, Select } from '@rems/ui/components/ui/form';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDate, formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { formatBytes } from '@rems/utils/format';
import { openSignedLink, UploadButton, usePartnerAccess } from '@/lib/partner';

interface ProfileDto {
  slug: string;
  name: string;
  legalName: string | null;
  email: string;
  phone: string | null;
  gstin: string | null;
  pan: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  status: string;
}

const PROFILE_FIELDS: { name: keyof ProfileDto; label: string; wide?: boolean }[] = [
  { name: 'name', label: 'Business name' },
  { name: 'legalName', label: 'Legal name (for invoices)' },
  { name: 'phone', label: 'Phone' },
  { name: 'gstin', label: 'GSTIN' },
  { name: 'pan', label: 'PAN' },
  { name: 'address', label: 'Address', wide: true },
  { name: 'city', label: 'City' },
  { name: 'state', label: 'State' },
  { name: 'pincode', label: 'PIN code' },
];

export function ProfilePage() {
  const { admin, suspended } = usePartnerAccess();
  const toast = useToast();
  const q = useQuery({ queryKey: ['partner-profile'], queryFn: () => api.get<ProfileDto>('/profile') });
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (q.data) setValues(Object.fromEntries(PROFILE_FIELDS.map((f) => [f.name, (q.data[f.name] as string | null) ?? ''])));
  }, [q.data]);
  const save = useCrudMutation((v: unknown) => api.patch('/profile', v), { success: 'Profile saved.', invalidate: [['partner-profile'], ['partner-me'], ['me']] });
  const readOnly = !admin || suspended;

  const submit = () => {
    // Only send what changed (absent fields are kept by the API).
    const changed = Object.fromEntries(
      PROFILE_FIELDS.filter((f) => (values[f.name] ?? '') !== ((q.data?.[f.name] as string | null) ?? '')).map((f) => [f.name, values[f.name] ?? '']),
    );
    const parsed = resellerProfileSchema.safeParse(changed);
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[String(i.path[0] ?? '_')] ??= i.message;
      setErrors(e);
      if (e._) toast.error(new Error(e._));
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };

  return (
    <>
      <PageHeader title="Business profile" description="Used on your licence invoices and shown to the platform team." />
      {q.isLoading ? (
        <LoadingSkeleton rows={6} />
      ) : q.isError || !q.data ? (
        <ErrorState error={q.error} />
      ) : (
        <Card>
          <CardContent className="grid gap-4 p-6 sm:grid-cols-3">
            <FormField label="Email (sign-in)" hint="Contact us to change it.">
              <Input value={q.data.email} disabled />
            </FormField>
            {PROFILE_FIELDS.map((f) => (
              <FormField key={f.name} label={f.label} error={errors[f.name]} className={f.wide ? 'sm:col-span-2' : undefined}>
                <Input value={values[f.name] ?? ''} disabled={readOnly} onChange={(e) => setValues((s) => ({ ...s, [f.name]: e.target.value }))} />
              </FormField>
            ))}
            {!readOnly && (
              <div className="sm:col-span-3">
                <Button onClick={submit} disabled={save.isPending}>
                  {save.isPending && <Loader2 className="animate-spin" />} Save profile
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}

interface KycDto {
  id: string;
  docType: string;
  title: string;
  originalName: string;
  sizeBytes: number;
  status: string;
  reviewNote: string | null;
  createdAt: string;
}

export function DocumentsPage() {
  const { suspended } = usePartnerAccess();
  const toast = useToast();
  const [docType, setDocType] = useState<string>('GST_CERTIFICATE');
  const [title, setTitle] = useState('GST certificate');
  const q = useQuery({ queryKey: ['partner-kyc'], queryFn: () => api.get<{ data: KycDto[] }>('/documents') });
  const archive = useCrudMutation((id: string) => api.delete(`/documents/${id}`), { success: 'Document removed.', invalidate: [['partner-kyc']] });

  return (
    <>
      <PageHeader title="KYC documents" description="GST certificate, PAN and address proof. Only you and the platform team can see them." />
      <Card className="mb-5">
        <CardHeader>
          <CardTitle>Upload</CardTitle>
          <CardDescription>PDF, JPG or PNG up to 10 MB.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-2">
          <Select
            value={docType}
            onChange={(e) => {
              setDocType(e.target.value);
              setTitle(humanize(e.target.value));
            }}
            className="w-48"
          >
            {PARTNER_DOCUMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} className="w-56" placeholder="Title" />
          <UploadButton
            path="/documents"
            accept="application/pdf,image/jpeg,image/png"
            fields={{ docType, title }}
            disabled={suspended || title.trim().length < 2}
            variant="default"
            onDone={() => q.refetch()}
          />
        </CardContent>
      </Card>
      <Card>
        {q.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.data.length ? (
          <EmptyState icon={FileText} title="No documents yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Document</Th>
                <Th>Uploaded</Th>
                <Th>Review</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data.data.map((d) => (
                <tr key={d.id}>
                  <Td data-label="Document">
                    <span className="font-medium">{d.title}</span>
                    <p className="text-xs text-muted-foreground">
                      {humanize(d.docType)} · {d.originalName} · {formatBytes(d.sizeBytes)}
                    </p>
                  </Td>
                  <Td data-label="Uploaded">{formatDate(d.createdAt)}</Td>
                  <Td data-label="Review">
                    <StatusBadge status={d.status} />
                    {d.reviewNote && <p className="text-xs text-muted-foreground">{d.reviewNote}</p>}
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <Button variant="ghost" size="sm" onClick={() => openSignedLink(`/documents/${d.id}/download`).catch(toast.error)}>
                      <Download /> Download
                    </Button>
                    {!suspended && (
                      <Button variant="ghost" size="sm" onClick={() => archive.mutate(d.id)}>
                        <Archive /> Remove
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

interface ActivityDto {
  id: string;
  action: string;
  entityType: string;
  actorType: string;
  actorEmail: string | null;
  createdAt: string;
}

export function ActivityPage() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['partner-activity', page], queryFn: () => api.get<Paginated<ActivityDto>>(`/activity?page=${page}&pageSize=25`) });
  return (
    <>
      <PageHeader title="Activity log" description="Everything done on your partner account, including visits to your companies." />
      <Card>
        {q.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.data.length ? (
          <EmptyState icon={History} title="No activity yet" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>What</Th>
                  <Th>Who</Th>
                </tr>
              </thead>
              <tbody>
                {q.data.data.map((a) => (
                  <tr key={a.id}>
                    <Td data-label="When" className="whitespace-nowrap">
                      {formatDateTime(a.createdAt)}
                    </Td>
                    <Td data-label="What">{humanize(a.action.replace(/^RESELLER_/, ''))}</Td>
                    <Td data-label="Who">{a.actorEmail ?? humanize(a.actorType)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
