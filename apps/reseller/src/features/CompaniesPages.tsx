import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, Building2, Download, FileText, PauseCircle, PlayCircle, Plus } from 'lucide-react';
import {
  PARTNER_DOCUMENT_TYPES,
  humanize,
  resellerCreateCompanySchema,
  type ResellerCompanyDto,
} from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, useToast } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Select } from '@rems/ui/components/ui/form';
import { Card, CardContent, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDate } from '@rems/ui/lib/utils';
import { rootDomain, tenantUrl } from '@rems/ui/lib/tenant';
import { api } from '@rems/ui/services/api';
import { formatBytes } from '@rems/utils/format';
import { openSignedLink, UploadButton, usePartnerAccess } from '@/lib/partner';

const companiesKey = ['partner-companies'];

function RegisterCompanyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCrudMutation((v: unknown) => api.post<ResellerCompanyDto>('/companies', v), {
    success: 'Company registered. The owner can sign in now.',
    invalidate: [companiesKey, ['partner-dashboard'], ['partner-me']],
    onSuccess: onClose,
  });
  return (
    <FieldsDialog
      open={open}
      onClose={onClose}
      title="Register a builder company"
      description="The company gets its own workspace and the owner a login. It counts towards your licence."
      schema={resellerCreateCompanySchema}
      submitLabel="Register"
      pending={create.isPending}
      onSubmit={(v) => create.mutate(v)}
      fields={[
        { name: 'companyName', label: 'Company name', required: true, placeholder: 'Sunrise Developers' },
        { name: 'slug', label: 'Workspace address', required: true, placeholder: 'sunrise', hint: `The company opens at <address>.${rootDomain}` },
        { name: 'city', label: 'City' },
        { name: 'ownerName', label: 'Owner name', required: true },
        { name: 'ownerEmail', label: 'Owner email', required: true, hint: 'An existing login with this email is reused (it keeps its password).' },
        { name: 'ownerPhone', label: 'Owner phone' },
        { name: 'ownerPassword', label: 'Initial password', required: true, hint: 'At least 8 characters. Ask the owner to change it after the first sign-in.' },
      ]}
    />
  );
}

export function CompaniesPage() {
  const { admin, active } = usePartnerAccess();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [statusFor, setStatusFor] = useState<ResellerCompanyDto | null>(null);
  const q = useQuery({ queryKey: companiesKey, queryFn: () => api.get<{ data: ResellerCompanyDto[] }>('/companies'), enabled: active });
  const setStatus = useCrudMutation(
    (v: { id: string; status: 'ACTIVE' | 'SUSPENDED'; reason: string }) => api.post(`/companies/${v.id}/status`, { status: v.status, reason: v.reason || null }),
    { success: 'Company updated.', invalidate: [companiesKey, ['partner-dashboard']], onSuccess: () => setStatusFor(null) },
  );
  const rows = (q.data?.data ?? []).filter((c) => !search || `${c.name} ${c.slug} ${c.ownerEmail ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const pausing = statusFor?.status === 'ACTIVE';

  return (
    <>
      <PageHeader
        title="Companies"
        description="Builders you provide the software to. You bill them directly."
        actions={
          active && (
            <Button onClick={() => setParams({ new: '1' })}>
              <Plus /> Register company
            </Button>
          )
        }
      />
      <Card>
        <div className="border-b border-border p-4">
          <SearchBar value={search} onChange={setSearch} placeholder="Search by name, address or owner…" />
        </div>
        {q.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Building2} title={search ? 'No matching companies' : 'No companies yet'} description="Registered companies appear here." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th>Owner</Th>
                <Th>Usage</Th>
                <Th>Since</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <Td data-label="Company">
                    <Link to={`/companies/${c.id}`} className="font-medium hover:underline">
                      {c.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {c.slug}.{rootDomain}
                    </p>
                  </Td>
                  <Td data-label="Owner">
                    {c.ownerName ?? '—'}
                    <p className="text-xs text-muted-foreground">{c.ownerEmail}</p>
                  </Td>
                  <Td data-label="Usage" className="text-sm">
                    {c.usersCount} users · {c.projectsCount} projects · {c.propertiesCount} units
                  </Td>
                  <Td data-label="Since">{formatDate(c.attachedAt)}</Td>
                  <Td data-label="Status">
                    <StatusBadge status={c.status} />
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <a href={tenantUrl(c.slug)} target="_blank" rel="noreferrer" className="mr-1 inline-flex size-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100" title="Open workspace">
                      <ArrowUpRight className="size-4" />
                    </a>
                    {admin && (c.status === 'ACTIVE' || c.status === 'SUSPENDED') && (
                      <Button variant="ghost" size="sm" onClick={() => setStatusFor(c)}>
                        {c.status === 'ACTIVE' ? <PauseCircle /> : <PlayCircle />} {c.status === 'ACTIVE' ? 'Pause' : 'Resume'}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <RegisterCompanyDialog open={params.get('new') === '1' && active} onClose={() => setParams({})} />
      <ConfirmDialog
        open={!!statusFor}
        title={pausing ? `Pause ${statusFor?.name}?` : `Resume ${statusFor?.name}?`}
        message={pausing ? 'Nobody can sign in to this company until you resume it. No data is deleted.' : 'The company can sign in and work again.'}
        confirmLabel={pausing ? 'Pause company' : 'Resume company'}
        destructive={pausing}
        pending={setStatus.isPending}
        onClose={() => setStatusFor(null)}
        onConfirm={(reason) => statusFor && setStatus.mutate({ id: statusFor.id, status: pausing ? 'SUSPENDED' : 'ACTIVE', reason })}
      />
    </>
  );
}

interface DocDto {
  id: string;
  docType: string;
  title: string;
  originalName: string;
  sizeBytes: number;
  status: string;
  createdAt: string;
}

export function CompanyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [docType, setDocType] = useState('AGREEMENT');
  const [title, setTitle] = useState('Partner agreement');
  const company = useQuery({ queryKey: ['partner-company', id], queryFn: () => api.get<ResellerCompanyDto>(`/companies/${id}`) });
  const docs = useQuery({ queryKey: ['partner-company-docs', id], queryFn: () => api.get<{ data: DocDto[] }>(`/companies/${id}/documents`) });
  const c = company.data;

  return (
    <>
      <Link to="/companies" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Companies
      </Link>
      {company.isLoading ? (
        <Card>
          <LoadingSkeleton rows={4} />
        </Card>
      ) : company.isError || !c ? (
        <Card>
          <ErrorState error={company.error} />
        </Card>
      ) : (
        <>
          <PageHeader
            title={c.name}
            description={`${c.slug}.${rootDomain}`}
            actions={
              <a href={tenantUrl(c.slug)} target="_blank" rel="noreferrer">
                <Button variant="outline">
                  <ArrowUpRight /> Open workspace
                </Button>
              </a>
            }
          />
          <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
            <Card>
              <CardHeader>
                <CardTitle>Company</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Status</dt>
                  <dd>
                    <StatusBadge status={c.status} />
                  </dd>
                  <dt className="text-muted-foreground">Owner</dt>
                  <dd>
                    {c.ownerName ?? '—'}
                    <span className="block text-xs text-muted-foreground">{c.ownerEmail}</span>
                  </dd>
                  <dt className="text-muted-foreground">City</dt>
                  <dd>{c.city ?? '—'}</dd>
                  <dt className="text-muted-foreground">With you since</dt>
                  <dd>{formatDate(c.attachedAt)}</dd>
                  <dt className="text-muted-foreground">Usage</dt>
                  <dd>
                    {c.usersCount} users · {c.projectsCount} projects · {c.propertiesCount} units
                  </dd>
                </dl>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Documents</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-end gap-2">
                  <Select value={docType} onChange={(e) => setDocType(e.target.value)} className="w-44">
                    {PARTNER_DOCUMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {humanize(t)}
                      </option>
                    ))}
                  </Select>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="w-52" />
                  <UploadButton
                    path={`/companies/${id}/documents`}
                    accept="application/pdf,image/jpeg,image/png"
                    fields={{ docType, title }}
                    disabled={title.trim().length < 2}
                    onDone={() => docs.refetch()}
                  />
                </div>
                <p className="text-xs text-muted-foreground">PDF, JPG or PNG up to 10 MB. Shared with the company's admins; private otherwise.</p>
                {docs.data?.data.length ? (
                  <ul className="divide-y divide-border">
                    {docs.data.data.map((d) => (
                      <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
                        <FileText className="size-4 text-slate-400" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{d.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {humanize(d.docType)} · {formatBytes(d.sizeBytes)} · {formatDate(d.createdAt)}
                          </p>
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => openSignedLink(`/companies/${id}/documents/${d.id}/download`).catch(toast.error)}>
                          <Download /> Download
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No documents yet.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
