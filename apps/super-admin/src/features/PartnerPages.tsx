/**
 * Super Admin: partners (resellers), their licence invoices and partner packages.
 * The API enforces every rule; these screens only offer what the signed-in role may do.
 */
import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Ban, CheckCircle2, Download, FileText, Globe, Handshake, IndianRupee, Loader2, Link2, MoveRight, Package, PauseCircle,
  Pencil, PlayCircle, Plus, Receipt, RefreshCw, Trash2, Unlink, XCircle,
} from 'lucide-react';
import {
  RESELLER_STATUSES,
  RESELLER_USER_ROLE_LABELS,
  approveResellerSchema,
  changeResellerLicenceSchema,
  createResellerPlanSchema,
  humanize,
  platformCreateResellerSchema,
  recordResellerPaymentSchema,
  resellerBillingSettingsSchema,
  updateResellerPlanSchema,
  type CompanyListItem,
  type Paginated,
  type ResellerDomainDto,
  type ResellerInvoiceDto,
  type ResellerLicenceDto,
  type ResellerListItemDto,
  type ResellerPlanDto,
} from '@rems/shared-types';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, StatCard, useToast } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Dialog, FormField, Select } from '@rems/ui/components/ui/form';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { tenantUrl } from '@rems/ui/lib/tenant';
import { api, apiFetch, qs } from '@rems/ui/services/api';
import { formatINR } from '@rems/utils/format';

const inr = (v: string | number) => formatINR(String(v));
const usePlans = () => useQuery({ queryKey: ['partner-plans'], queryFn: () => api.get<{ data: (ResellerPlanDto & { status: string; isPublic: boolean; resellers: number; sortOrder: number })[] }>('/platform/reseller-billing/plans') });
const planOptions = (plans: ResellerPlanDto[] | undefined) =>
  (plans ?? []).map((p) => ({ value: p.code, label: `${p.name} – ${p.includedCompanies ?? 'custom'} companies, ${inr(p.monthlyPrice)}/mo` }));

async function openLink(path: string) {
  const { url } = await api.get<{ url: string }>(path);
  window.open(url, '_blank', 'noopener');
}

// =================================================================================== list
export function PartnersPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const term = useDebounced(search, 300);
  const plans = usePlans();
  const q = useQuery({
    queryKey: ['partners', status, term, page],
    queryFn: () => api.get<Paginated<ResellerListItemDto> & { pendingApplications: number }>(`/platform/resellers${qs({ status, search: term, page })}`),
    placeholderData: keepPreviousData,
  });
  const create = useCrudMutation((v: unknown) => api.post('/platform/resellers', v), { success: 'Partner created.', invalidate: [['partners']], onSuccess: () => setCreating(false) });

  return (
    <>
      <PageHeader
        title="Partners"
        description="Resellers who sell the software to builders under their own brand."
        actions={
          can('platform:resellers:manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> Add partner
            </Button>
          )
        }
      />
      {!!q.data?.pendingApplications && (
        <button type="button" onClick={() => setStatus('PENDING')} className="mb-4 w-full rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-left text-sm text-amber-900 hover:bg-amber-100">
          <b>{q.data.pendingApplications}</b> partner application{q.data.pendingApplications === 1 ? '' : 's'} waiting for review →
        </button>
      )}
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <div className="min-w-56 flex-1">
            <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search name, email or city…" />
          </div>
          <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="w-44">
            <option value="">All statuses</option>
            {RESELLER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.data.length ? (
          <EmptyState icon={Handshake} title="No partners" description="Applications from the “Become a partner” page appear here." />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Partner</Th>
                  <Th>City</Th>
                  <Th>Package</Th>
                  <Th className="text-right">Companies</Th>
                  <Th>Status</Th>
                  <Th>Since</Th>
                </tr>
              </thead>
              <tbody>
                {q.data.data.map((r) => (
                  <tr key={r.id}>
                    <Td data-label="Partner">
                      <Link to={`/partners/${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      <p className="text-xs text-muted-foreground">{r.email}</p>
                    </Td>
                    <Td data-label="City">{r.city ?? '—'}</Td>
                    <Td data-label="Package">
                      {r.plan?.name ?? (r.status === 'PENDING' ? `Expects ${r.expectedCompanies ?? '?'} companies` : '—')}
                      {r.subscriptionStatus && <p className="text-xs text-muted-foreground">{humanize(r.subscriptionStatus)}</p>}
                    </Td>
                    <Td data-label="Companies" className="text-right">
                      {r.companies}
                    </Td>
                    <Td data-label="Status">
                      <StatusBadge status={r.status} />
                    </Td>
                    <Td data-label="Since">{formatDate(r.createdAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <FieldsDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="Add a partner"
        description="Creates an approved partner with its first admin login (skips the application)."
        schema={platformCreateResellerSchema}
        initial={{ planCode: 'PARTNER_20', billingCycle: 'MONTHLY', startWithTrial: 'true' }}
        toInput={(v) => ({ ...v, startWithTrial: v.startWithTrial === 'true' })}
        submitLabel="Create partner"
        pending={create.isPending}
        onSubmit={(v) => create.mutate(v)}
        fields={[
          { name: 'businessName', label: 'Business name', required: true },
          { name: 'contactName', label: 'Contact person', required: true },
          { name: 'email', label: 'Admin email (sign-in)', required: true },
          { name: 'phone', label: 'Phone' },
          { name: 'city', label: 'City' },
          { name: 'password', label: 'Initial password', required: true },
          { name: 'planCode', label: 'Package', type: 'select', options: planOptions(plans.data?.data.filter((p) => p.status === 'ACTIVE')) },
          { name: 'billingCycle', label: 'Billing', type: 'select', options: [{ value: 'MONTHLY', label: 'Monthly' }, { value: 'ANNUAL', label: 'Yearly (2 months free)' }] },
          { name: 'startWithTrial', label: 'Start with the free trial', type: 'checkbox' },
        ]}
      />
    </>
  );
}

// =================================================================================== detail
interface PartnerDetail {
  id: string;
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
  expectedCompanies: number | null;
  applicationNote: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  suspensionReason: string | null;
  suspensionKind: string | null;
  createdAt: string;
  licence: ResellerLicenceDto | null;
  branding: { name: string; logoUrl: string | null; primaryColor: string | null; supportPhone: string | null };
  domains: ResellerDomainDto[];
  team: { id: string; email: string; fullName: string; role: keyof typeof RESELLER_USER_ROLE_LABELS; status: string; isOwner: boolean }[];
  companies: { id: string; name: string; slug: string; status: string; attachedAt: string }[];
  detachedCompanies: { id: string; name: string; slug: string; detachedAt: string; reason: string | null }[];
}
interface KycDoc {
  id: string;
  docType: string;
  title: string;
  originalName: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? '—'}</dd>
    </>
  );
}

function AttachCompanyDialog({ open, partnerId, onClose }: { open: boolean; partnerId: string; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const term = useDebounced(search, 300);
  const q = useQuery({ queryKey: ['companies-pick', term], queryFn: () => api.get<Paginated<CompanyListItem>>(`/companies${qs({ search: term, pageSize: 8 })}`), enabled: open });
  const attach = useCrudMutation((companyId: string) => api.post(`/platform/resellers/${partnerId}/companies`, { companyId }), {
    success: 'Company attached.',
    invalidate: [['partner', partnerId]],
    onSuccess: onClose,
  });
  return (
    <Dialog open={open} onClose={onClose} title="Attach a company" description="The company is then provided (and billed) by this partner.">
      <SearchBar value={search} onChange={setSearch} placeholder="Search companies…" />
      <ul className="mt-3 divide-y divide-border">
        {q.data?.data.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
            <div className="flex-1">
              <p className="font-medium">{c.name}</p>
              <p className="text-xs text-muted-foreground">{c.slug}</p>
            </div>
            <Button size="sm" variant="outline" disabled={attach.isPending} onClick={() => attach.mutate(c.id)}>
              <Link2 /> Attach
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function PartnerDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { can } = useAuth();
  const toast = useToast();
  const manage = can('platform:resellers:manage');
  const billing = can('platform:reseller_billing:manage');
  const key = ['partner', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<PartnerDetail>(`/platform/resellers/${id}`) });
  const kyc = useQuery({ queryKey: ['partner-kyc', id], queryFn: () => api.get<{ data: KycDoc[] }>(`/platform/resellers/${id}/documents`) });
  const invoices = useQuery({ queryKey: ['partner-invoices', id], queryFn: () => api.get<Paginated<ResellerInvoiceDto>>(`/platform/reseller-billing/invoices${qs({ resellerId: id, pageSize: 50 })}`) });
  const plans = usePlans();
  const [action, setAction] = useState<null | 'approve' | 'reject' | 'suspend' | 'reactivate' | 'licence' | 'attach'>(null);
  const [moving, setMoving] = useState<{ id: string; name: string } | null>(null);
  const [detaching, setDetaching] = useState<{ id: string; name: string } | null>(null);
  const [reviewing, setReviewing] = useState<KycDoc | null>(null);
  const [payFor, setPayFor] = useState<ResellerInvoiceDto | null>(null);
  const [voiding, setVoiding] = useState<ResellerInvoiceDto | null>(null);
  const [removingDomain, setRemovingDomain] = useState<ResellerDomainDto | null>(null);
  const invalidate = [key, ['partners'], ['partner-invoices', id], ['partner-invoices-all']];
  const done = () => setAction(null);

  const statusAction = useCrudMutation((v: { action: string; body: unknown }) => api.post(`/platform/resellers/${id}/${v.action}`, v.body), { success: 'Partner updated.', invalidate, onSuccess: done });
  const licence = useCrudMutation((v: unknown) => api.patch(`/platform/reseller-billing/resellers/${id}/licence`, v), { success: 'Licence changed – applies from the next invoice.', invalidate, onSuccess: done });
  const detach = useCrudMutation((v: { companyId: string; reason: string }) => api.post(`/platform/resellers/companies/${v.companyId}/detach`, { reason: v.reason }), { success: 'Company detached.', invalidate, onSuccess: () => setDetaching(null) });
  const removeDomain = useCrudMutation((domainId: string) => api.delete(`/platform/resellers/${id}/domains/${domainId}`), { success: 'Domain removed.', invalidate, onSuccess: () => setRemovingDomain(null) });
  const review = useCrudMutation((v: { docId: string; status: string; note: string }) => api.post(`/platform/resellers/documents/${v.docId}/review`, { status: v.status, note: v.note || null }), {
    success: 'Review saved.',
    invalidate: [['partner-kyc', id]],
    onSuccess: () => setReviewing(null),
  });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  const activePlans = plans.data?.data.filter((p) => p.status === 'ACTIVE');

  return (
    <>
      <Link to="/partners" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Partners
      </Link>
      <PageHeader
        title={r.name}
        description={`${r.email}${r.city ? ` · ${r.city}` : ''}`}
        actions={
          manage && (
            <div className="flex flex-wrap gap-2">
              {r.status === 'PENDING' && (
                <>
                  <Button onClick={() => setAction('approve')}>
                    <CheckCircle2 /> Approve
                  </Button>
                  <Button variant="outline" onClick={() => setAction('reject')}>
                    <XCircle /> Reject
                  </Button>
                </>
              )}
              {r.status === 'ACTIVE' && (
                <Button variant="outline" onClick={() => setAction('suspend')}>
                  <PauseCircle /> Suspend
                </Button>
              )}
              {r.status === 'SUSPENDED' && (
                <Button onClick={() => setAction('reactivate')}>
                  <PlayCircle /> Reactivate
                </Button>
              )}
            </div>
          )
        }
      />
      {r.status === 'SUSPENDED' && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          Suspended ({r.suspensionKind === 'BILLING' ? 'automatically – overdue invoice; lifted when paid' : 'manually'}): {r.suspensionReason}
        </p>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[9rem_1fr] gap-y-2 text-sm">
              <Row label="Status">
                <StatusBadge status={r.status} />
              </Row>
              <Row label="Legal name">{r.legalName}</Row>
              <Row label="Phone">{r.phone}</Row>
              <Row label="GSTIN">{r.gstin}</Row>
              <Row label="PAN">{r.pan}</Row>
              <Row label="Address">{[r.address, r.city, r.state, r.pincode].filter(Boolean).join(', ') || null}</Row>
              <Row label="Expected companies">{r.expectedCompanies}</Row>
              <Row label="Application note">{r.applicationNote}</Row>
              <Row label="Applied">{formatDate(r.createdAt)}</Row>
              {r.approvedAt && <Row label="Approved">{formatDate(r.approvedAt)}</Row>}
              {r.rejectionReason && <Row label="Rejected">{r.rejectionReason}</Row>}
              <Row label="Brand">
                <span className="inline-flex items-center gap-2">
                  {r.branding.primaryColor && <span className="size-3 rounded-full" style={{ background: r.branding.primaryColor }} />}
                  {r.branding.name}
                </span>
              </Row>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Licence</CardTitle>
            {billing && r.licence && (
              <Button variant="outline" size="sm" onClick={() => setAction('licence')}>
                <Pencil /> Change
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {r.licence ? (
              <dl className="grid grid-cols-[9rem_1fr] gap-y-2 text-sm">
                <Row label="Package">{r.licence.planName}</Row>
                <Row label="Status">
                  <StatusBadge status={r.licence.status} />
                </Row>
                <Row label="Billing">{r.licence.billingCycle === 'ANNUAL' ? 'Yearly' : 'Monthly'}</Row>
                <Row label="Companies">
                  {r.licence.companiesUsed} of {r.licence.includedCompanies ?? 'custom'}
                  {r.licence.extraCompanies > 0 && ` (+${r.licence.extraCompanies} × ${inr(r.licence.extraCompanyPrice)})`}
                </Row>
                <Row label={r.licence.status === 'TRIAL' ? 'Trial ends' : 'Period ends'}>{formatDate(r.licence.trialEndsAt ?? r.licence.currentPeriodEnd)}</Row>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">No licence – approve the application to start one.</p>
            )}
          </CardContent>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Companies ({r.companies.length})</CardTitle>
            {manage && r.status === 'ACTIVE' && (
              <Button variant="outline" size="sm" onClick={() => setAction('attach')}>
                <Link2 /> Attach company
              </Button>
            )}
          </CardHeader>
          {r.companies.length === 0 ? (
            <CardContent>
              <p className="text-sm text-muted-foreground">No companies yet.</p>
            </CardContent>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Company</Th>
                  <Th>Status</Th>
                  <Th>Since</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {r.companies.map((c) => (
                  <tr key={c.id}>
                    <Td data-label="Company">
                      <Link to={`/companies/${c.id}`} className="font-medium hover:underline">
                        {c.name}
                      </Link>
                      <a href={tenantUrl(c.slug)} target="_blank" rel="noreferrer" className="block text-xs text-muted-foreground hover:underline">
                        {c.slug}
                      </a>
                    </Td>
                    <Td data-label="Status">
                      <StatusBadge status={c.status} />
                    </Td>
                    <Td data-label="Since">{formatDate(c.attachedAt)}</Td>
                    <Td className="whitespace-nowrap text-right">
                      {manage && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => setMoving(c)}>
                            <MoveRight /> Move
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setDetaching(c)}>
                            <Unlink /> Detach
                          </Button>
                        </>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Licence invoices</CardTitle>
          </CardHeader>
          <InvoiceTable rows={invoices.data?.data ?? []} loading={invoices.isLoading} billing={billing} onPay={setPayFor} onVoid={setVoiding} showPartner={false} />
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>KYC documents</CardTitle>
          </CardHeader>
          <CardContent>
            {!kyc.data?.data.length ? (
              <p className="text-sm text-muted-foreground">Nothing uploaded yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {kyc.data.data.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
                    <FileText className="size-4 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{d.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {humanize(d.docType)} · {formatDate(d.createdAt)}
                        {d.reviewNote ? ` · ${d.reviewNote}` : ''}
                      </p>
                    </div>
                    <StatusBadge status={d.status} />
                    <Button variant="ghost" size="icon" aria-label="Download" onClick={() => openLink(`/platform/resellers/documents/${d.id}/download`).catch(toast.error)}>
                      <Download />
                    </Button>
                    {manage && (
                      <Button variant="ghost" size="sm" onClick={() => setReviewing(d)}>
                        Review
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Team and domains</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <ul className="space-y-1">
              {r.team.map((u) => (
                <li key={u.id} className="flex items-center gap-2">
                  <span className="font-medium">{u.fullName}</span>
                  <span className="text-muted-foreground">{u.email}</span>
                  <Badge tone="neutral">{u.isOwner ? 'Owner' : RESELLER_USER_ROLE_LABELS[u.role]}</Badge>
                  {u.status !== 'ACTIVE' && <StatusBadge status={u.status} />}
                </li>
              ))}
            </ul>
            <ul className="space-y-1 border-t border-border pt-3">
              {r.domains.length === 0 && <li className="text-muted-foreground">No custom domains.</li>}
              {r.domains.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <Globe className="size-4 text-slate-400" />
                  <span className="font-medium">{d.hostname}</span>
                  <StatusBadge status={d.status} />
                  {manage && (
                    <Button variant="ghost" size="icon" aria-label="Remove domain" className="ml-auto" onClick={() => setRemovingDomain(d)}>
                      <Trash2 />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* ---------------------------------------------------------------- dialogs */}
      <FieldsDialog
        open={action === 'approve'}
        onClose={done}
        title={`Approve ${r.name}`}
        description="Approval starts the free trial (or a paid licence) on the chosen package."
        schema={approveResellerSchema}
        initial={{ planCode: 'PARTNER_20', billingCycle: 'MONTHLY', startWithTrial: 'true' }}
        toInput={(v) => ({ ...v, startWithTrial: v.startWithTrial === 'true' })}
        submitLabel="Approve"
        pending={statusAction.isPending}
        onSubmit={(v) => statusAction.mutate({ action: 'approve', body: v })}
        fields={[
          { name: 'planCode', label: 'Package', type: 'select', options: planOptions(activePlans) },
          { name: 'billingCycle', label: 'Billing', type: 'select', options: [{ value: 'MONTHLY', label: 'Monthly' }, { value: 'ANNUAL', label: 'Yearly' }] },
          { name: 'startWithTrial', label: 'Start with the free trial', type: 'checkbox' },
        ]}
      />
      <ConfirmDialog
        open={action === 'reject' || action === 'suspend'}
        title={action === 'reject' ? `Reject ${r.name}?` : `Suspend ${r.name}?`}
        message={action === 'reject' ? 'The applicant can no longer sign in.' : 'The partner loses company access until reactivated; its companies become read-only. Payments do not lift a manual suspension.'}
        confirmLabel={action === 'reject' ? 'Reject' : 'Suspend'}
        destructive
        requireReason
        pending={statusAction.isPending}
        onClose={done}
        onConfirm={(reason) => action && statusAction.mutate({ action, body: { reason } })}
      />
      <ConfirmDialog
        open={action === 'reactivate'}
        title={`Reactivate ${r.name}?`}
        message="Company access is restored. A lapsed licence period restarts today and is invoiced."
        confirmLabel="Reactivate"
        pending={statusAction.isPending}
        onClose={done}
        onConfirm={() => statusAction.mutate({ action: 'reactivate', body: {} })}
      />
      <FieldsDialog
        open={action === 'licence'}
        onClose={done}
        title="Change licence"
        description="Upgrade, downgrade or set custom pricing. Applies from the next invoice; issued invoices do not change. Leave custom fields empty to use the package prices."
        schema={changeResellerLicenceSchema}
        initial={{ planCode: r.licence?.planCode ?? 'PARTNER_20', billingCycle: r.licence?.billingCycle ?? 'MONTHLY' }}
        toInput={(v) => ({
          planCode: v.planCode,
          billingCycle: v.billingCycle,
          customMonthlyPrice: v.customMonthlyPrice || null,
          customAnnualPrice: v.customAnnualPrice || null,
          customIncludedCompanies: v.customIncludedCompanies ? Number(v.customIncludedCompanies) : null,
          customExtraCompanyPrice: v.customExtraCompanyPrice || null,
          reason: v.reason,
        })}
        submitLabel="Save licence"
        pending={licence.isPending}
        onSubmit={(v) => licence.mutate(v)}
        fields={[
          { name: 'planCode', label: 'Package', type: 'select', options: planOptions(activePlans) },
          { name: 'billingCycle', label: 'Billing', type: 'select', options: [{ value: 'MONTHLY', label: 'Monthly' }, { value: 'ANNUAL', label: 'Yearly' }] },
          { name: 'customMonthlyPrice', label: 'Custom monthly price (₹)', type: 'money', hint: 'Required for Enterprise – at least the package floor.' },
          { name: 'customAnnualPrice', label: 'Custom yearly price (₹)', type: 'money' },
          { name: 'customIncludedCompanies', label: 'Custom included companies', type: 'number' },
          { name: 'customExtraCompanyPrice', label: 'Custom price per extra company (₹)', type: 'money' },
          { name: 'reason', label: 'Note', placeholder: 'e.g. 2-year deal signed on …' },
        ]}
      />
      <AttachCompanyDialog open={action === 'attach'} partnerId={id} onClose={done} />
      <MoveCompanyDialog company={moving} fromId={id} onClose={() => setMoving(null)} invalidate={invalidate} />
      <ConfirmDialog
        open={!!detaching}
        title={`Detach ${detaching?.name}?`}
        message="The company becomes a direct customer of the platform again (it then needs its own subscription)."
        confirmLabel="Detach"
        destructive
        requireReason
        pending={detach.isPending}
        onClose={() => setDetaching(null)}
        onConfirm={(reason) => detaching && detach.mutate({ companyId: detaching.id, reason })}
      />
      <ConfirmDialog
        open={!!removingDomain}
        title={`Remove ${removingDomain?.hostname}?`}
        message="The partner portal stops answering on this address."
        destructive
        confirmLabel="Remove"
        pending={removeDomain.isPending}
        onClose={() => setRemovingDomain(null)}
        onConfirm={() => removingDomain && removeDomain.mutate(removingDomain.id)}
      />
      <ReviewDialog doc={reviewing} pending={review.isPending} onClose={() => setReviewing(null)} onSubmit={(status, note) => reviewing && review.mutate({ docId: reviewing.id, status, note })} />
      <PaymentDialog invoice={payFor} onClose={() => setPayFor(null)} invalidate={invalidate} />
      <VoidDialog invoice={voiding} onClose={() => setVoiding(null)} invalidate={invalidate} />
    </>
  );
}

function ReviewDialog({ doc, pending, onClose, onSubmit }: { doc: KycDoc | null; pending: boolean; onClose: () => void; onSubmit: (s: string, note: string) => void }) {
  const [note, setNote] = useState('');
  useEffect(() => setNote(doc?.reviewNote ?? ''), [doc]);
  return (
    <Dialog
      open={!!doc}
      onClose={onClose}
      title={`Review: ${doc?.title ?? ''}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={() => onSubmit('REJECTED', note)}>
            <XCircle /> Reject
          </Button>
          <Button disabled={pending} onClick={() => onSubmit('APPROVED', note)}>
            <CheckCircle2 /> Approve
          </Button>
        </>
      }
    >
      <FormField label="Note (shown to the partner)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. GSTIN matches the certificate" />
      </FormField>
    </Dialog>
  );
}

function MoveCompanyDialog({ company, fromId, onClose, invalidate }: { company: { id: string; name: string } | null; fromId: string; onClose: () => void; invalidate: unknown[][] }) {
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const partners = useQuery({ queryKey: ['partners-pick'], queryFn: () => api.get<Paginated<ResellerListItemDto>>('/platform/resellers?status=ACTIVE&pageSize=100'), enabled: !!company });
  const move = useCrudMutation(() => api.post(`/platform/resellers/companies/${company!.id}/move`, { toResellerId: to, reason }), { success: 'Company moved.', invalidate, onSuccess: onClose });
  return (
    <Dialog
      open={!!company}
      onClose={onClose}
      title={`Move ${company?.name ?? ''}`}
      size="sm"
      footer={
        <Button disabled={!to || reason.trim().length < 3 || move.isPending} onClick={() => move.mutate(undefined)}>
          {move.isPending && <Loader2 className="animate-spin" />} Move
        </Button>
      }
    >
      <div className="grid gap-4">
        <FormField label="To partner">
          <Select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose…</option>
            {partners.data?.data
              .filter((p) => p.id !== fromId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </Select>
        </FormField>
        <FormField label="Reason" required>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </div>
    </Dialog>
  );
}

// =================================================================================== invoices
function InvoiceTable({
  rows,
  loading,
  billing,
  onPay,
  onVoid,
  showPartner = true,
}: {
  rows: ResellerInvoiceDto[];
  loading: boolean;
  billing: boolean;
  onPay: (i: ResellerInvoiceDto) => void;
  onVoid: (i: ResellerInvoiceDto) => void;
  showPartner?: boolean;
}) {
  const toast = useToast();
  if (loading) return <LoadingSkeleton rows={4} />;
  if (!rows.length) return <EmptyState icon={Receipt} title="No invoices" />;
  const open = (i: ResellerInvoiceDto) => i.status !== 'PAID' && i.status !== 'VOID';
  return (
    <Table>
      <thead>
        <tr>
          <Th>Invoice</Th>
          {showPartner && <Th>Partner</Th>}
          <Th>Period</Th>
          <Th>Due</Th>
          <Th className="text-right">Total</Th>
          <Th className="text-right">Due now</Th>
          <Th>Status</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.id}>
            <Td data-label="Invoice" className="font-medium">
              {i.invoiceNumber}
              <p className="text-xs font-normal text-muted-foreground">
                {i.planName} · {i.billableCompanies} cos
              </p>
            </Td>
            {showPartner && (
              <Td data-label="Partner">
                <Link to={`/partners/${i.resellerId}`} className="hover:underline">
                  {i.resellerName}
                </Link>
              </Td>
            )}
            <Td data-label="Period">{formatDate(i.periodStart)}</Td>
            <Td data-label="Due">{formatDate(i.dueDate)}</Td>
            <Td data-label="Total" className="text-right">
              {inr(i.totalAmount)}
            </Td>
            <Td data-label="Due now" className="text-right">
              {inr(i.amountDue)}
            </Td>
            <Td data-label="Status">
              <StatusBadge status={i.status} />
            </Td>
            <Td className="whitespace-nowrap text-right">
              <Button variant="ghost" size="icon" aria-label="PDF" onClick={() => openLink(`/platform/reseller-billing/invoices/${i.id}/pdf`).catch(toast.error)}>
                <Download />
              </Button>
              {billing && open(i) && (
                <>
                  <Button variant="ghost" size="sm" onClick={() => onPay(i)}>
                    <IndianRupee /> Record payment
                  </Button>
                  {i.amountPaid === '0.00' && (
                    <Button variant="ghost" size="icon" aria-label="Void" onClick={() => onVoid(i)}>
                      <Ban />
                    </Button>
                  )}
                </>
              )}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** Manual UPI / bank payment. A fresh idempotency key per dialog: double-clicks record it once. */
function PaymentDialog({ invoice, onClose, invalidate }: { invoice: ResellerInvoiceDto | null; onClose: () => void; invalidate: unknown[][] }) {
  const idempotencyKey = useMemo(() => (invoice ? crypto.randomUUID() : ''), [invoice]);
  const pay = useCrudMutation(
    (v: unknown) => apiFetch<{ invoiceStatus: string; reactivated: boolean }>(`/platform/reseller-billing/invoices/${invoice!.id}/payments`, { method: 'POST', body: JSON.stringify(v), headers: { 'Idempotency-Key': idempotencyKey } }),
    { invalidate: [...invalidate, ['partner-invoices-all']], onSuccess: onClose },
  );
  const toast = useToast();
  return (
    <FieldsDialog
      open={!!invoice}
      onClose={onClose}
      title={`Record payment – ${invoice?.invoiceNumber ?? ''}`}
      description={invoice ? `Amount due ${inr(invoice.amountDue)}. The partner is reactivated automatically once nothing is overdue.` : undefined}
      schema={recordResellerPaymentSchema}
      initial={{ amount: invoice?.amountDue ?? '', method: 'UPI', paidOn: today() }}
      submitLabel="Record payment"
      pending={pay.isPending}
      onSubmit={(v) =>
        pay.mutate(v, {
          onSuccess: (r) => toast.success(r.reactivated ? 'Payment recorded – partner reactivated.' : `Payment recorded (${humanize(r.invoiceStatus)}).`),
        })
      }
      fields={[
        { name: 'amount', label: 'Amount (₹)', type: 'money', required: true },
        { name: 'method', label: 'Method', type: 'select', options: [{ value: 'UPI', label: 'UPI' }, { value: 'BANK_TRANSFER', label: 'Bank transfer (NEFT / RTGS / IMPS)' }] },
        { name: 'reference', label: 'UTR / transaction reference', required: true, hint: 'Each reference can be recorded only once.' },
        { name: 'paidOn', label: 'Paid on', type: 'date', required: true },
        { name: 'notes', label: 'Notes', type: 'textarea' },
      ]}
    />
  );
}

function VoidDialog({ invoice, onClose, invalidate }: { invoice: ResellerInvoiceDto | null; onClose: () => void; invalidate: unknown[][] }) {
  const voidIt = useCrudMutation((reason: string) => api.post(`/platform/reseller-billing/invoices/${invoice!.id}/void`, { reason }), { success: 'Invoice voided.', invalidate, onSuccess: onClose });
  return (
    <ConfirmDialog
      open={!!invoice}
      title={`Void ${invoice?.invoiceNumber ?? ''}?`}
      message="The amount is waived and the period is not billed again. This cannot be undone."
      confirmLabel="Void invoice"
      destructive
      requireReason
      pending={voidIt.isPending}
      onClose={onClose}
      onConfirm={(reason) => voidIt.mutate(reason)}
    />
  );
}

export function PartnerInvoicesPage() {
  const { can } = useAuth();
  const billing = can('platform:reseller_billing:manage');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [payFor, setPayFor] = useState<ResellerInvoiceDto | null>(null);
  const [voiding, setVoiding] = useState<ResellerInvoiceDto | null>(null);
  const term = useDebounced(search, 300);
  const key = ['partner-invoices-all', status, term, page];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<Paginated<ResellerInvoiceDto> & { outstanding: string }>(`/platform/reseller-billing/invoices${qs({ status, search: term, page })}`),
    placeholderData: keepPreviousData,
  });
  const run = useCrudMutation(() => api.post<Record<string, number>>('/platform/reseller-billing/run', {}), {
    invalidate: [['partner-invoices-all']],
  });
  const toast = useToast();

  return (
    <>
      <PageHeader
        title="Licence invoices"
        description="What partners owe the platform. Payments are recorded here (UPI / bank transfer)."
        actions={
          billing && (
            <Button
              variant="outline"
              disabled={run.isPending}
              onClick={() =>
                run.mutate(undefined, {
                  onSuccess: (r) => toast.success(r.skipped ? 'A billing run is already in progress.' : `Billing run: ${r.invoicesIssued ?? 0} issued, ${r.markedOverdue ?? 0} overdue, ${r.suspended ?? 0} suspended.`),
                })
              }
            >
              <RefreshCw /> Run billing now
            </Button>
          )
        }
      />
      {q.data && (
        <div className="mb-5 grid gap-4 sm:grid-cols-3">
          <StatCard label="Outstanding" value={inr(q.data.outstanding)} sub="Issued, part-paid and overdue" icon={IndianRupee} tone="amber" />
        </div>
      )}
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <div className="min-w-56 flex-1">
            <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Invoice number…" />
          </div>
          <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="w-44">
            <option value="">All statuses</option>
            {['ISSUED', 'PARTIALLY_PAID', 'OVERDUE', 'PAID', 'VOID'].map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <InvoiceTable rows={q.data?.data ?? []} loading={q.isLoading} billing={billing} onPay={setPayFor} onVoid={setVoiding} />
            {q.data && <Pagination page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
      <PaymentDialog invoice={payFor} onClose={() => setPayFor(null)} invalidate={[key]} />
      <VoidDialog invoice={voiding} onClose={() => setVoiding(null)} invalidate={[key]} />
    </>
  );
}

// =================================================================================== packages + settings
type PlanRow = ResellerPlanDto & { status: string; isPublic: boolean; resellers: number; sortOrder: number };

export function PartnerPlansPage() {
  const { can } = useAuth();
  const billing = can('platform:reseller_billing:manage');
  const plans = usePlans();
  const [editing, setEditing] = useState<PlanRow | 'new' | null>(null);
  const settings = useQuery({ queryKey: ['partner-billing-settings'], queryFn: () => api.get<Record<string, unknown>>('/platform/reseller-billing/settings') });
  const [editSettings, setEditSettings] = useState(false);
  const inv = [['partner-plans']];
  const create = useCrudMutation((v: unknown) => api.post('/platform/reseller-billing/plans', v), { success: 'Package created.', invalidate: inv, onSuccess: () => setEditing(null) });
  const update = useCrudMutation((v: { id: string; body: unknown }) => api.patch(`/platform/reseller-billing/plans/${v.id}`, v.body), { success: 'Package saved.', invalidate: inv, onSuccess: () => setEditing(null) });
  const saveSettings = useCrudMutation((v: unknown) => api.patch('/platform/reseller-billing/settings', v), { success: 'Billing settings saved.', invalidate: [['partner-billing-settings']], onSuccess: () => setEditSettings(false) });
  const plan = editing && editing !== 'new' ? editing : null;
  const s = settings.data ?? {};

  const planInitial: Record<string, string> = plan
    ? {
        name: plan.name, description: plan.description ?? '', includedCompanies: plan.includedCompanies === null ? '' : String(plan.includedCompanies),
        monthlyPrice: plan.monthlyPrice, annualPrice: plan.annualPrice, extraCompanyPrice: plan.extraCompanyPrice, isFeatured: String(plan.isFeatured),
        isPublic: String(plan.isPublic), sortOrder: String(plan.sortOrder), features: plan.features.join('\n'), status: plan.status,
      }
    : { isPublic: 'true', isFeatured: 'false', sortOrder: '10', extraCompanyPrice: '0' };
  const toPlanInput = (v: Record<string, string>) => ({
    ...(plan ? {} : { code: v.code }),
    name: v.name,
    description: v.description,
    includedCompanies: v.includedCompanies ? Number(v.includedCompanies) : null,
    monthlyPrice: v.monthlyPrice,
    ...(v.annualPrice ? { annualPrice: v.annualPrice } : {}),
    extraCompanyPrice: v.extraCompanyPrice,
    isFeatured: v.isFeatured === 'true',
    isPublic: v.isPublic === 'true',
    sortOrder: Number(v.sortOrder || 0),
    features: (v.features ?? '').split('\n').map((f) => f.trim()).filter(Boolean),
    ...(plan ? { status: v.status } : {}),
  });

  return (
    <>
      <PageHeader
        title="Partner packages"
        description="What partners pay. Prices are shown on the “Partner with us” page; changes apply to future invoices only."
        actions={
          billing && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> New package
            </Button>
          )
        }
      />
      <Card className="mb-5">
        {plans.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Package</Th>
                <Th className="text-right">Companies</Th>
                <Th className="text-right">Monthly</Th>
                <Th className="text-right">Yearly</Th>
                <Th className="text-right">Extra company</Th>
                <Th className="text-right">Partners</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {plans.data?.data.map((p) => (
                <tr key={p.id}>
                  <Td data-label="Package">
                    <span className="font-medium">{p.name}</span> {p.isFeatured && <Badge tone="blue">Most popular</Badge>} {!p.isPublic && <Badge tone="neutral">Hidden</Badge>}
                    <p className="text-xs text-muted-foreground">{p.code}</p>
                  </Td>
                  <Td data-label="Companies" className="text-right">
                    {p.includedCompanies ?? 'Custom'}
                  </Td>
                  <Td data-label="Monthly" className="text-right">
                    {p.isCustom ? `from ${inr(p.monthlyPrice)}` : inr(p.monthlyPrice)}
                  </Td>
                  <Td data-label="Yearly" className="text-right">
                    {inr(p.annualPrice)}
                  </Td>
                  <Td data-label="Extra company" className="text-right">
                    {p.isCustom ? '—' : inr(p.extraCompanyPrice)}
                  </Td>
                  <Td data-label="Partners" className="text-right">
                    {p.resellers}
                  </Td>
                  <Td data-label="Status">
                    <StatusBadge status={p.status} />
                  </Td>
                  <Td className="text-right">
                    {billing && (
                      <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>
                        <Pencil /> Edit
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Package className="size-4" /> Billing rules
          </CardTitle>
          {billing && (
            <Button variant="outline" size="sm" onClick={() => setEditSettings(true)}>
              <Pencil /> Edit
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <dl className="grid gap-y-2 text-sm sm:grid-cols-[16rem_1fr]">
            <Row label="Free trial">{String(s.resellerTrialDays ?? '—')} days, up to {String(s.resellerTrialCompanyLimit ?? '—')} companies</Row>
            <Row label="Payment terms">Due {String(s.resellerPaymentTermsDays ?? '—')} days after the invoice</Row>
            <Row label="Grace before suspension">{String(s.resellerGraceDays ?? '—')} days after the due date</Row>
            <Row label="Reminders">{Array.isArray(s.resellerReminderDays) ? (s.resellerReminderDays as number[]).map((d) => (d === 0 ? 'on the due date' : `${d} days before`)).join(', ') : '—'}</Row>
            <Row label="WhatsApp / SMS per message">
              ₹{String(s.resellerWhatsappRate ?? '0')} / ₹{String(s.resellerSmsRate ?? '0')} {s.resellerWhatsappRate === '0' && s.resellerSmsRate === '0' ? '(not billed)' : ''}
            </Row>
            <Row label="GST">From the platform settings</Row>
          </dl>
        </CardContent>
      </Card>

      <FieldsDialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={plan ? `Edit ${plan.name}` : 'New package'}
        schema={plan ? updateResellerPlanSchema : createResellerPlanSchema}
        initial={planInitial}
        toInput={toPlanInput}
        pending={create.isPending || update.isPending}
        onSubmit={(v) => (plan ? update.mutate({ id: plan.id, body: v }) : create.mutate(v))}
        fields={[
          ...(plan ? [] : [{ name: 'code', label: 'Code', required: true, placeholder: 'PARTNER_10', hint: 'Capital letters, digits, underscores. Cannot be changed later.' }]),
          { name: 'name', label: 'Name', required: true },
          { name: 'description', label: 'Description', type: 'textarea' as const },
          { name: 'includedCompanies', label: 'Companies included', type: 'number' as const, hint: 'Empty = custom (Enterprise: priced per partner).' },
          { name: 'monthlyPrice', label: 'Monthly price (₹)', type: 'money' as const, required: true, hint: 'For custom packages this is the minimum (floor).' },
          { name: 'annualPrice', label: 'Yearly price (₹)', type: 'money' as const, hint: 'Empty = 10 × monthly (2 months free).' },
          { name: 'extraCompanyPrice', label: 'Price per extra company (₹/month)', type: 'money' as const, required: true },
          { name: 'features', label: 'Highlights (one per line)', type: 'textarea' as const },
          { name: 'sortOrder', label: 'Order on the page', type: 'number' as const },
          { name: 'isFeatured', label: 'Mark as “Most popular”', type: 'checkbox' as const },
          { name: 'isPublic', label: 'Show on the website', type: 'checkbox' as const },
          ...(plan
            ? [{ name: 'status', label: 'Status', type: 'select' as const, options: ['ACTIVE', 'INACTIVE', 'ARCHIVED'].map((x) => ({ value: x, label: humanize(x) })) }]
            : []),
        ]}
      />
      <FieldsDialog
        open={editSettings}
        onClose={() => setEditSettings(false)}
        title="Billing rules"
        schema={resellerBillingSettingsSchema}
        initial={{
          resellerTrialDays: String(s.resellerTrialDays ?? 14),
          resellerTrialCompanyLimit: String(s.resellerTrialCompanyLimit ?? 2),
          resellerPaymentTermsDays: String(s.resellerPaymentTermsDays ?? 7),
          resellerGraceDays: String(s.resellerGraceDays ?? 7),
          resellerReminderDays: Array.isArray(s.resellerReminderDays) ? (s.resellerReminderDays as number[]).join(', ') : '7, 1, 0',
          resellerWhatsappRate: String(s.resellerWhatsappRate ?? '0'),
          resellerSmsRate: String(s.resellerSmsRate ?? '0'),
        }}
        toInput={(v) => ({
          resellerTrialDays: Number(v.resellerTrialDays),
          resellerTrialCompanyLimit: Number(v.resellerTrialCompanyLimit),
          resellerPaymentTermsDays: Number(v.resellerPaymentTermsDays),
          resellerGraceDays: Number(v.resellerGraceDays),
          resellerReminderDays: (v.resellerReminderDays ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number),
          resellerWhatsappRate: v.resellerWhatsappRate,
          resellerSmsRate: v.resellerSmsRate,
        })}
        pending={saveSettings.isPending}
        onSubmit={(v) => saveSettings.mutate(v)}
        fields={[
          { name: 'resellerTrialDays', label: 'Trial length (days)', type: 'number' },
          { name: 'resellerTrialCompanyLimit', label: 'Companies allowed during the trial', type: 'number' },
          { name: 'resellerPaymentTermsDays', label: 'Invoice due after (days)', type: 'number' },
          { name: 'resellerGraceDays', label: 'Grace before suspension (days after due)', type: 'number' },
          { name: 'resellerReminderDays', label: 'Reminder days before due', hint: 'Comma separated, 0 = on the due date. e.g. 7, 1, 0' },
          { name: 'resellerWhatsappRate', label: 'WhatsApp price per message (₹)', type: 'money', hint: '0 = not billed.' },
          { name: 'resellerSmsRate', label: 'SMS price per message (₹)', type: 'money' },
        ]}
      />
    </>
  );
}

