import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Building2, CalendarClock, Clock, FileCheck2, Gauge, PauseCircle, Sparkles } from 'lucide-react';
import type { ResellerCompanyDto, ResellerLicenceDto, ResellerPlanDto } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { StatCard } from '@rems/ui/components/common/feedback';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@rems/ui/components/ui/primitives';
import { formatDate } from '@rems/ui/lib/utils';
import { tenantUrl } from '@rems/ui/lib/tenant';
import { api } from '@rems/ui/services/api';
import { LinkButton, rupees, usePartnerAccess } from '@/lib/partner';

interface DashboardDto {
  reseller: { id: string; name: string; status: string };
  licence: ResellerLicenceDto | null;
  companies: { total: number; byStatus: Record<string, number> };
  recentCompanies: ResellerCompanyDto[];
  upgradeSuggestion: ResellerPlanDto | null;
}

function UsageMeter({ licence }: { licence: ResellerLicenceDto }) {
  const cap = licence.trialCompanyLimit ?? licence.includedCompanies;
  const pct = cap ? Math.min(100, Math.round((licence.companiesUsed / cap) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">
          {licence.companiesUsed} {cap ? `of ${cap}` : ''} companies
        </span>
        {licence.extraCompanies > 0 && <span className="text-amber-700">{licence.extraCompanies} extra × {rupees(licence.extraCompanyPrice)}</span>}
      </div>
      {cap ? (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
          <div className={`h-full rounded-full ${pct >= 100 ? 'bg-amber-500' : 'bg-blue-600'}`} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {licence.trialCompanyLimit !== null && <p className="mt-2 text-xs text-muted-foreground">Trial accounts can add up to {licence.trialCompanyLimit} companies.</p>}
    </div>
  );
}

export function DashboardPage() {
  const { me, admin, pending, suspended } = usePartnerAccess();
  const q = useQuery({ queryKey: ['partner-dashboard'], queryFn: () => api.get<DashboardDto>('/dashboard') });

  if (pending) {
    return (
      <>
        <PageHeader title={`Welcome, ${me?.fullName.split(' ')[0] ?? 'partner'}`} description="Your partner application is being reviewed." />
        <Card>
          <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
            <Clock className="size-10 shrink-0 text-amber-500" />
            <div className="flex-1">
              <p className="font-semibold">Application under review</p>
              <p className="mt-1 text-sm text-muted-foreground">
                We usually reply within two working days. Meanwhile, complete your business profile and upload your KYC documents (GST certificate,
                PAN) – it speeds up approval. Your free trial starts when we approve the application.
              </p>
            </div>
            <div className="flex gap-2">
              <LinkButton to="/profile" variant="outline">Profile</LinkButton>
              <LinkButton to="/documents">Upload KYC</LinkButton>
            </div>
          </CardContent>
        </Card>
      </>
    );
  }

  const d = q.data;
  return (
    <>
      <PageHeader title="Dashboard" description={`${me?.resellerName ?? ''} – your companies and licence at a glance.`} />
      {suspended && (
        <Card className="mb-5 border-red-200 bg-red-50">
          <CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm text-red-900">
            <AlertTriangle className="size-5" />
            <span className="flex-1">Company access is paused because a licence invoice is overdue. Your builders can still read their data.</span>
            {admin && (
              <LinkButton to="/billing" size="sm">View invoices</LinkButton>
            )}
          </CardContent>
        </Card>
      )}
      {q.isLoading ? (
        <Card>
          <LoadingSkeleton rows={5} />
        </Card>
      ) : q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : d ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Companies" value={d.companies.total} sub={`${d.companies.byStatus.ACTIVE ?? 0} active`} icon={Building2} tone="blue" />
            <StatCard label="Paused" value={d.companies.byStatus.SUSPENDED ?? 0} icon={PauseCircle} tone="rose" />
            <StatCard label="Package" value={d.licence?.planName ?? '—'} sub={d.licence ? <StatusBadge status={d.licence.status} /> : 'No licence yet'} icon={FileCheck2} tone="violet" />
            <StatCard
              label={d.licence?.status === 'TRIAL' ? 'Trial ends' : 'Renews'}
              value={d.licence ? formatDate(d.licence.trialEndsAt ?? d.licence.currentPeriodEnd) : '—'}
              sub={d.licence ? (d.licence.billingCycle === 'ANNUAL' ? 'Annual licence' : 'Monthly licence') : undefined}
              icon={CalendarClock}
              tone="slate"
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="size-4" /> Licence usage
                </CardTitle>
                <CardDescription>Archived companies are not counted.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {d.licence ? <UsageMeter licence={d.licence} /> : <p className="text-sm text-muted-foreground">No licence yet.</p>}
                {d.upgradeSuggestion && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
                    <p className="flex items-center gap-1.5 font-medium">
                      <Sparkles className="size-4" /> Save with {d.upgradeSuggestion.name}
                    </p>
                    <p className="mt-1">
                      {d.upgradeSuggestion.includedCompanies} companies for {rupees(d.upgradeSuggestion.monthlyPrice)}/month. Ask us to upgrade you.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>Recent companies</CardTitle>
                <LinkButton to="/companies" variant="ghost" size="sm">All companies</LinkButton>
              </CardHeader>
              <CardContent>
                {d.recentCompanies.length === 0 ? (
                  <EmptyState
                    icon={Building2}
                    title="No companies yet"
                    description="Register your first builder – they get their own workspace and login straight away."
                    action={
                      <LinkButton to="/companies?new=1">Register a company</LinkButton>
                    }
                  />
                ) : (
                  <ul className="divide-y divide-border">
                    {d.recentCompanies.map((c) => (
                      <li key={c.id} className="flex items-center gap-3 py-2.5 text-sm">
                        <div className="min-w-0 flex-1">
                          <Link to={`/companies/${c.id}`} className="font-medium hover:underline">
                            {c.name}
                          </Link>
                          <p className="truncate text-xs text-muted-foreground">
                            {c.ownerName ?? '—'} · {c.projectsCount} projects · {c.propertiesCount} units
                          </p>
                        </div>
                        <StatusBadge status={c.status} />
                        <a href={tenantUrl(c.slug)} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label={`Open ${c.name}`}>
                          <ArrowUpRight className="size-4" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}
    </>
  );
}
