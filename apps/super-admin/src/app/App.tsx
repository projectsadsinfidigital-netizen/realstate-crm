import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { AppShell } from '@rems/ui/components/layout/AppShell';
import { RequireAuth, guarded as g } from '@rems/ui/auth/guards';
import { LoginPage } from '@rems/ui/auth/LoginPage';
import { AuditLogPage } from '@rems/ui/features/AuditLogPage';
import { PlatformDashboard } from '@/features/PlatformDashboard';
import { CompaniesPage } from '@/features/CompaniesPage';
import { CompanyAdminDetailPage } from '@/features/CompanyAdminPages';
import { PaymentsAdminPage, PlansAdminPage, PlatformSettingsPage, SubscriptionsAdminPage } from '@/features/PlatformPages';
import { PlatformReportsPage, SubdomainsPage } from '@/features/PlatformExtraPages';
import { PartnerDetailPage, PartnerInvoicesPage, PartnerPlansPage, PartnersPage } from '@/features/PartnerPages';
import { PLATFORM_NAV } from './nav';
import { humanize, type CompanyListItem, type Paginated, type SearchResultDto } from '@rems/shared-types';
import { api } from '@rems/ui/services/api';

/** Ctrl + K: companies by name or address (active and deleted). */
async function searchCompanies(q: string): Promise<SearchResultDto[]> {
  const term = encodeURIComponent(q);
  const [active, deleted] = await Promise.all([
    api.get<Paginated<CompanyListItem>>(`/companies?search=${term}&pageSize=6`),
    api.get<Paginated<CompanyListItem>>(`/companies?search=${term}&pageSize=3&archived=true`),
  ]);
  return [...active.data, ...deleted.data].map((c) => ({
    type: 'company',
    id: c.id,
    title: c.name,
    subtitle: `${c.slug} · ${humanize(c.status)}${c.subscription ? ` · ${c.subscription.planCode}` : ''}`,
    href: `/companies/${c.id}`,
  }));
}

/** Platform Super Admin panel: admin.yourdomain.com (local: admin.localhost:5175). Separate from company workspaces. */
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <RequireAuth context="PLATFORM">
              <AppShell sections={PLATFORM_NAV} brandIcon={ShieldCheck} search={searchCompanies} searchPlaceholder="Search companies or pages…" />
            </RequireAuth>
          }
        >
          <Route index element={<PlatformDashboard />} />
          <Route path="companies" element={g(['platform:companies:read'], <CompaniesPage />)} />
          <Route path="companies/:id" element={g(['platform:companies:read'], <CompanyAdminDetailPage />)} />
          <Route path="plans" element={g(['platform:plans:manage'], <PlansAdminPage />)} />
          <Route path="subscriptions" element={g(['platform:subscriptions:manage'], <SubscriptionsAdminPage />)} />
          <Route path="payments" element={g(['platform:payments:read'], <PaymentsAdminPage />)} />
          <Route path="subdomains" element={g(['platform:domains:manage'], <SubdomainsPage />)} />
          <Route path="reports" element={g(['platform:reports:read'], <PlatformReportsPage />)} />
          <Route path="settings" element={g(['platform:settings:manage'], <PlatformSettingsPage />)} />
          <Route path="partners" element={g(['platform:resellers:read'], <PartnersPage />)} />
          <Route path="partners/:id" element={g(['platform:resellers:read'], <PartnerDetailPage />)} />
          <Route path="partner-invoices" element={g(['platform:resellers:read'], <PartnerInvoicesPage />)} />
          <Route path="partner-plans" element={g(['platform:resellers:read'], <PartnerPlansPage />)} />
          <Route path="audit-logs" element={g(['platform:audit:read'], <AuditLogPage />)} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
