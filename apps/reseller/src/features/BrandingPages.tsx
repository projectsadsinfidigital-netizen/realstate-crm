import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Copy, Globe, Loader2, Plus, RefreshCw, Star, Trash2 } from 'lucide-react';
import { resellerBrandingSchema, resellerDomainClaimSchema, type ResellerDomainDto } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, useToast } from '@rems/ui/components/common/feedback';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { FormField, Textarea } from '@rems/ui/components/ui/form';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@rems/ui/components/ui/primitives';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { UploadButton } from '@/lib/partner';

interface BrandingDto {
  displayName: string | null;
  name: string;
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  supportWhatsapp: string | null;
  websiteUrl: string | null;
  reraNumber: string | null;
  footerText: string | null;
  showPoweredBy: boolean;
}

const FIELDS: { name: keyof BrandingDto; label: string; hint?: string; placeholder?: string }[] = [
  { name: 'displayName', label: 'Brand name', hint: 'Shown to your builders instead of your legal name.' },
  { name: 'supportEmail', label: 'Support email' },
  { name: 'supportPhone', label: 'Support phone' },
  { name: 'supportWhatsapp', label: 'WhatsApp number' },
  { name: 'websiteUrl', label: 'Website', placeholder: 'https://yourbrand.com' },
  { name: 'reraNumber', label: 'RERA / registration number', hint: 'Only if you are registered.' },
];

export function BrandingPage() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['partner-branding'], queryFn: () => api.get<BrandingDto>('/branding') });
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!q.data) return;
    const d = q.data;
    setValues({
      displayName: d.displayName ?? '', supportEmail: d.supportEmail ?? '', supportPhone: d.supportPhone ?? '', supportWhatsapp: d.supportWhatsapp ?? '',
      websiteUrl: d.websiteUrl ?? '', reraNumber: d.reraNumber ?? '', footerText: d.footerText ?? '',
      primaryColor: d.primaryColor ?? '#2563eb', accentColor: d.accentColor ?? '#f59e0b', showPoweredBy: String(d.showPoweredBy),
    });
  }, [q.data]);
  const save = useCrudMutation((v: unknown) => api.put('/branding', v), { success: 'Branding saved.', invalidate: [['partner-branding']] });
  const removeLogo = useCrudMutation(() => api.delete('/branding/logo'), { success: 'Logo removed.', invalidate: [['partner-branding']] });
  const set = (k: string, v: string) => setValues((s) => ({ ...s, [k]: v }));

  const submit = () => {
    const parsed = resellerBrandingSchema.safeParse({ ...values, showPoweredBy: values.showPoweredBy === 'true' });
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const i of parsed.error.issues) e[String(i.path[0])] ??= i.message;
      setErrors(e);
      toast.error(new Error('Please check the highlighted fields.'));
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };

  if (q.isLoading) return <LoadingSkeleton rows={6} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const brand = values.displayName || d.name;

  return (
    <>
      <PageHeader title="Branding" description="Your name, logo and colours on your builders' sign-in pages and on your own domain." />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardContent className="grid gap-4 p-6 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <FormField key={f.name} label={f.label} hint={f.hint} error={errors[f.name]}>
                <Input value={values[f.name] ?? ''} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} />
              </FormField>
            ))}
            <FormField label="Primary colour" error={errors.primaryColor}>
              <div className="flex gap-2">
                <input type="color" value={values.primaryColor} onChange={(e) => set('primaryColor', e.target.value)} className="h-9 w-12 rounded border border-border" />
                <Input value={values.primaryColor ?? ''} onChange={(e) => set('primaryColor', e.target.value)} />
              </div>
            </FormField>
            <FormField label="Accent colour" error={errors.accentColor}>
              <div className="flex gap-2">
                <input type="color" value={values.accentColor} onChange={(e) => set('accentColor', e.target.value)} className="h-9 w-12 rounded border border-border" />
                <Input value={values.accentColor ?? ''} onChange={(e) => set('accentColor', e.target.value)} />
              </div>
            </FormField>
            <FormField label="Footer text" className="sm:col-span-2" error={errors.footerText}>
              <Textarea value={values.footerText ?? ''} onChange={(e) => set('footerText', e.target.value)} rows={2} />
            </FormField>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="size-4" checked={values.showPoweredBy === 'true'} onChange={(e) => set('showPoweredBy', String(e.target.checked))} />
              Show “Powered by {brand}” on my builders' sign-in pages
            </label>
            <div className="sm:col-span-2">
              <Button onClick={submit} disabled={save.isPending}>
                {save.isPending && <Loader2 className="animate-spin" />} Save branding
              </Button>
            </div>
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Logo</CardTitle>
              <CardDescription>PNG, JPG or WEBP up to 1 MB. A wide logo on a transparent background works best.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-border bg-slate-50">
                {d.logoUrl ? <img src={d.logoUrl} alt="Logo" className="max-h-16 max-w-[80%] object-contain" /> : <span className="text-sm text-muted-foreground">No logo</span>}
              </div>
              <div className="flex gap-2">
                <UploadButton path="/branding/logo" accept="image/png,image/jpeg,image/webp" label="Upload logo" onDone={() => q.refetch()} />
                {d.logoUrl && (
                  <Button variant="ghost" size="sm" onClick={() => removeLogo.mutate(undefined)}>
                    <Trash2 /> Remove
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Preview</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="h-2" style={{ background: values.primaryColor }} />
                <div className="space-y-3 p-4">
                  <p className="font-semibold">Welcome back</p>
                  <div className="h-8 rounded border border-border bg-slate-50" />
                  <div className="h-8 rounded text-center text-sm leading-8 text-white" style={{ background: values.primaryColor }}>
                    Sign in
                  </div>
                  {values.showPoweredBy === 'true' && (
                    <p className="flex items-center justify-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                      {d.logoUrl && <img src={d.logoUrl} alt="" className="h-4" />}
                      Powered by <span className="font-medium text-foreground">{brand}</span>
                    </p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ domains
function CopyField({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <button
        type="button"
        className="flex w-full items-center gap-2 truncate rounded border border-border bg-slate-50 px-2 py-1 text-left font-mono text-xs hover:bg-slate-100"
        onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success('Copied.'))}
      >
        <span className="truncate">{value}</span>
        <Copy className="ml-auto size-3.5 shrink-0" />
      </button>
    </div>
  );
}

export function DomainsPage() {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ResellerDomainDto | null>(null);
  const q = useQuery({ queryKey: ['partner-domains'], queryFn: () => api.get<{ data: ResellerDomainDto[] }>('/domains') });
  const inv = [['partner-domains']];
  const add = useCrudMutation((v: unknown) => api.post('/domains', v), { success: 'Domain added. Create the DNS record shown, then check it.', invalidate: inv, onSuccess: () => setAdding(false) });
  const toast = useToast();
  const verify = useCrudMutation((id: string) => api.post<ResellerDomainDto>(`/domains/${id}/verify`, {}), {
    invalidate: inv,
    onSuccess: (d) => (d.status === 'VERIFIED' ? toast.success('Domain verified.') : toast.error(new Error(d.lastError ?? 'Not verified yet.'))),
  });
  const primary = useCrudMutation((id: string) => api.post(`/domains/${id}/primary`, {}), { success: 'Primary domain changed.', invalidate: inv });
  const remove = useCrudMutation((id: string) => api.delete(`/domains/${id}`), { success: 'Domain removed.', invalidate: inv, onSuccess: () => setRemoving(null) });

  return (
    <>
      <PageHeader
        title="Domains"
        description="Open your partner portal on your own address, e.g. crm.yourbrand.com."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add domain
          </Button>
        }
      />
      {q.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.data.length ? (
        <Card>
          <EmptyState icon={Globe} title="No domains yet" description="Add a domain you own. You prove ownership with a DNS TXT record." />
        </Card>
      ) : (
        <div className="space-y-4">
          {q.data.data.map((d) => (
            <Card key={d.id}>
              <CardContent className="space-y-3 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Globe className="size-4 text-slate-400" />
                  <span className="font-medium">{d.hostname}</span>
                  <StatusBadge status={d.status} />
                  {d.isPrimary && <Badge tone="blue">Primary</Badge>}
                  {d.sslStatus && <Badge tone="neutral">SSL: {d.sslStatus.toLowerCase().replace(/_/g, ' ')}</Badge>}
                  <div className="ml-auto flex gap-1">
                    {d.status === 'PENDING' && (
                      <Button size="sm" disabled={verify.isPending || !!d.nextCheckAt} onClick={() => verify.mutate(d.id)} title={d.nextCheckAt ? `Next check after ${formatDateTime(d.nextCheckAt)}` : undefined}>
                        {verify.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check DNS
                      </Button>
                    )}
                    {d.status === 'VERIFIED' && !d.isPrimary && (
                      <Button variant="ghost" size="sm" onClick={() => primary.mutate(d.id)}>
                        <Star /> Make primary
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setRemoving(d)}>
                      <Trash2 /> Remove
                    </Button>
                  </div>
                </div>
                {d.status === 'VERIFIED' ? (
                  <p className="flex items-center gap-1.5 text-sm text-emerald-700">
                    <CheckCircle2 className="size-4" /> Verified {d.verifiedAt && formatDateTime(d.verifiedAt)}. Point a CNAME for {d.hostname} to our app host to start using it.
                  </p>
                ) : d.status === 'EXPIRED' ? (
                  <p className="text-sm text-red-700">This claim expired. Remove it and add the domain again.</p>
                ) : (
                  <>
                    <p className="text-sm text-muted-foreground">Add this TXT record at your DNS provider, then press “Check DNS”. Unverified claims expire after 72 hours.</p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <CopyField label="Type" value="TXT" />
                      <CopyField label="Name / host" value={d.txtRecordName} />
                      <CopyField label="Value" value={d.txtRecordValue} />
                    </div>
                    {d.lastError && <p className="text-sm text-amber-700">Last check: {d.lastError}</p>}
                    {d.expiresAt && <p className="text-xs text-muted-foreground">Claim expires {formatDateTime(d.expiresAt)}.</p>}
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <FieldsDialog
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a domain"
        schema={resellerDomainClaimSchema}
        submitLabel="Add"
        pending={add.isPending}
        onSubmit={(v) => add.mutate(v)}
        fields={[{ name: 'hostname', label: 'Domain', required: true, placeholder: 'crm.yourbrand.com', hint: 'Without https:// – a subdomain you control.' }]}
      />
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.hostname}?`}
        message="The portal stops answering on this address."
        destructive
        confirmLabel="Remove"
        pending={remove.isPending}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </>
  );
}
