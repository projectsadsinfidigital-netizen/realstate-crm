import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@rems/ui/components/layout/AppShell';
import { RequireAuth, guarded as g } from '@rems/ui/auth/guards';
import { LoginPage } from '@rems/ui/auth/LoginPage';
import { AuditLogPage } from '@rems/ui/features/AuditLogPage';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { COMPANY_NAV } from '@/components/layout/nav';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { api } from '@rems/ui/services/api';
import type { SearchResultDto } from '@rems/shared-types';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { UsersPage } from '@/features/settings/UsersPage';
import { RolesPage } from '@/features/settings/RolesPage';
import { CompanyProfilePage } from '@/features/settings/CompanyProfilePage';
import { BillingPage } from '@/features/subscriptions/BillingPage';
import { ProjectsPage } from '@/features/projects/ProjectsPage';
import { ProjectDetailPage } from '@/features/projects/ProjectDetailPage';
import { InventoryPage } from '@/features/property-inventory/InventoryPage';
import { PropertyDetailPage } from '@/features/property-inventory/PropertyDetailPage';
import { CustomersPage } from '@/features/customers/CustomersPage';
import { CustomerDetailPage } from '@/features/customers/CustomerDetailPage';
import { CustomerStatementPage } from '@/features/customers/CustomerStatementPage';
import { OwnershipPage } from '@/features/ownership/OwnershipPage';
import { LayoutGridPage } from '@/features/layouts/LayoutGridPage';
import { BuildingDetailPage, BuildingsPage } from '@/features/buildings/Buildings';
import { ExpensesPage } from '@/features/expenses/ExpensesPage';
import { ReportsPage } from '@/features/reports/ReportsPage';
import { PeopleReportsPage } from '@/features/reports/PeopleReportsPage';
import { BookingsPage } from '@/features/bookings/BookingsPage';
import { NewBookingPage } from '@/features/bookings/NewBookingPage';
import { BookingDetailPage } from '@/features/bookings/BookingDetailPage';
import { InstallmentsPage, RefundsPage, TransactionsPage } from '@/features/finance/FinancePages';
import { BrokersPage } from '@/features/brokers/BrokersPage';
import { BrokerDetailPage } from '@/features/brokers/BrokerDetailPage';
import { NetworkPage } from '@/features/brokers/NetworkPage';
import { CommissionsPage } from '@/features/commissions/CommissionsPage';
import { CommissionConfigPage } from '@/features/commissions/CommissionConfigPage';
import { PayoutsPage, PromotionsPage } from '@/features/commissions/PayoutsPage';

const searchRecords = (q: string) => api.get<{ results: SearchResultDto[] }>(`/search?q=${encodeURIComponent(q)}`).then((r) => r.results);

function Shell() {
  const { can } = useAuth();
  return (
    <AppShell
      sections={COMPANY_NAV}
      topBar={can('notifications:read') ? <NotificationBell /> : undefined}
      search={searchRecords}
      searchPlaceholder="Search customers, plots, bookings, projects…"
    />
  );
}

/** Company workspace: <company>.yourdomain.com (local: <company>.localhost:5174). */
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <RequireAuth context="COMPANY">
              <Shell />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="projects" element={g(['projects:read'], <ProjectsPage />)} />
          <Route path="projects/:id" element={g(['projects:read'], <ProjectDetailPage />)} />
          <Route path="inventory" element={g(['inventory:read'], <InventoryPage />)} />
          <Route path="inventory/:id" element={g(['inventory:read'], <PropertyDetailPage />)} />
          <Route path="layouts/:id/grid" element={g(['inventory:read'], <LayoutGridPage />)} />
          <Route path="buildings" element={g(['inventory:read'], <BuildingsPage />)} />
          <Route path="buildings/:id" element={g(['inventory:read'], <BuildingDetailPage />)} />
          <Route path="expenses" element={g(['expenses:read'], <ExpensesPage />)} />
          <Route path="reports" element={g(['reports:read', 'reports:financial'], <ReportsPage />)} />
          <Route path="people-reports" element={g(['reports:financial'], <PeopleReportsPage />)} />
          <Route path="customers" element={g(['customers:read', 'customers:create'], <CustomersPage />)} />
          <Route path="customers/:id" element={g(['customers:read'], <CustomerDetailPage />)} />
          <Route path="customers/:id/statement" element={g(['transactions:read'], <CustomerStatementPage />)} />
          <Route path="ownership" element={g(['ownership:read'], <OwnershipPage />)} />
          <Route path="bookings" element={g(['bookings:read'], <BookingsPage />)} />
          <Route path="bookings/new" element={g(['bookings:manage'], <NewBookingPage />)} />
          <Route path="bookings/:id" element={g(['bookings:read'], <BookingDetailPage />)} />
          <Route path="payments" element={g(['transactions:read'], <TransactionsPage />)} />
          <Route path="installments" element={g(['installments:read'], <InstallmentsPage />)} />
          <Route path="refunds" element={g(['transactions:read'], <RefundsPage />)} />
          <Route path="brokers" element={g(['brokers:read'], <BrokersPage />)} />
          <Route path="brokers/:id" element={g(['brokers:read'], <BrokerDetailPage />)} />
          <Route path="network" element={g(['brokers:read'], <NetworkPage />)} />
          <Route path="commissions" element={g(['commissions:read'], <CommissionsPage />)} />
          <Route path="payouts" element={g(['commissions:read'], <PayoutsPage />)} />
          <Route path="promotions" element={g(['brokers:read'], <PromotionsPage />)} />
          <Route path="commission-setup" element={g(['commissions:configure'], <CommissionConfigPage />)} />
          <Route path="users" element={g(['users:read'], <UsersPage />)} />
          <Route path="roles" element={g(['roles:read'], <RolesPage />)} />
          <Route path="company" element={g(['settings:read'], <CompanyProfilePage />)} />
          <Route path="billing" element={g(['subscription:manage'], <BillingPage />)} />
          <Route path="audit-logs" element={g(['audit:read'], <AuditLogPage />)} />
          {/* Links used in notifications */}
          <Route path="my-commission" element={<Navigate to="/commissions" replace />} />
          <Route path="my-dashboard" element={<Navigate to="/" replace />} />
          <Route path="portal" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
