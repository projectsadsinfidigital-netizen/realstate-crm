import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Bell, Building2, FileText, Globe, Handshake, History, LayoutDashboard, Palette, Receipt, UserRound, Users } from 'lucide-react';
import { AppShell, type NavSection } from '@rems/ui/components/layout/AppShell';
import { FullPageSpinner, RequireAuth } from '@rems/ui/auth/guards';
import { LoginPage } from '@rems/ui/auth/LoginPage';
import { usePartnerAccess } from '@/lib/partner';
import { DashboardPage } from '@/features/DashboardPage';
import { CompaniesPage, CompanyDetailPage } from '@/features/CompaniesPages';
import { TeamPage } from '@/features/TeamPage';
import { BillingPage, NotificationsPage } from '@/features/BillingPage';
import { BrandingPage, DomainsPage } from '@/features/BrandingPages';
import { ActivityPage, DocumentsPage, ProfilePage } from '@/features/AccountPages';

type Need = 'admin' | 'active';
interface Page {
  to: string;
  label: string;
  icon: NavSection['items'][number]['icon'];
  section: string | null;
  needs: Need[];
  /** Also available while the application is pending. */
  pending?: boolean;
}

/**
 * Menu by role and account status (the API enforces the same rules):
 *   staff: dashboard, companies (assigned), notifications · admins: everything
 *   pending: dashboard, profile, KYC · suspended: no companies / team / branding changes
 */
const PAGES: Page[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, section: null, needs: [], pending: true },
  { to: '/companies', label: 'Companies', icon: Building2, section: 'Business', needs: ['active'] },
  { to: '/team', label: 'Team', icon: Users, section: 'Business', needs: ['admin', 'active'] },
  { to: '/billing', label: 'Licence & invoices', icon: Receipt, section: 'Business', needs: ['admin'] },
  { to: '/branding', label: 'Branding', icon: Palette, section: 'White label', needs: ['admin', 'active'] },
  { to: '/domains', label: 'Domains', icon: Globe, section: 'White label', needs: ['admin', 'active'] },
  { to: '/profile', label: 'Business profile', icon: UserRound, section: 'Account', needs: [], pending: true },
  { to: '/documents', label: 'KYC documents', icon: FileText, section: 'Account', needs: ['admin'], pending: true },
  { to: '/notifications', label: 'Notifications', icon: Bell, section: 'Account', needs: [] },
  { to: '/activity', label: 'Activity log', icon: History, section: 'Account', needs: ['admin', 'active'] },
];

function useAllowedPages() {
  const { me, admin, active, pending } = usePartnerAccess();
  if (!me) return null;
  return PAGES.filter((p) => (pending ? p.pending : true) && (!p.needs.includes('admin') || admin) && (!p.needs.includes('active') || active));
}

function PortalShell() {
  const pages = useAllowedPages();
  if (!pages) return <FullPageSpinner />;
  const sections: NavSection[] = [];
  for (const p of pages) {
    let s = sections.find((x) => x.title === p.section);
    if (!s) sections.push((s = { title: p.section, items: [] }));
    s.items.push({ to: p.to, label: p.label, icon: p.icon, anyOf: [] });
  }
  return <AppShell sections={sections} brandIcon={Handshake} />;
}

/** Renders the page only when the menu allows it (deep links included). */
function Allowed({ to, children }: { to: string; children: ReactNode }) {
  const pages = useAllowedPages();
  if (!pages) return <FullPageSpinner />;
  return pages.some((p) => p.to === to) ? <>{children}</> : <Navigate to="/" replace />;
}

/** Partner portal: partners.yourdomain.com (local: partners.localhost:5176) and verified partner domains. */
export function App() {
  const page = (to: string, el: ReactNode) => <Allowed to={to}>{el}</Allowed>;
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <RequireAuth context="RESELLER">
              <PortalShell />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="companies" element={page('/companies', <CompaniesPage />)} />
          <Route path="companies/:id" element={page('/companies', <CompanyDetailPage />)} />
          <Route path="team" element={page('/team', <TeamPage />)} />
          <Route path="billing" element={page('/billing', <BillingPage />)} />
          <Route path="branding" element={page('/branding', <BrandingPage />)} />
          <Route path="domains" element={page('/domains', <DomainsPage />)} />
          <Route path="profile" element={page('/profile', <ProfilePage />)} />
          <Route path="documents" element={page('/documents', <DocumentsPage />)} />
          <Route path="notifications" element={page('/notifications', <NotificationsPage />)} />
          <Route path="activity" element={page('/activity', <ActivityPage />)} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
