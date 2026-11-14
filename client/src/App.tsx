import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { RoleName } from '@estatepro/shared';
import { homePath, useAuth } from './auth/AuthContext';
import { AppLayout } from './components/layout/AppLayout';
import { PageLoader } from './components/ui/States';
import { LoginPage } from './pages/LoginPage';

const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage'));
const BrokerDashboardPage = lazy(() => import('./pages/dashboard/BrokerDashboardPage'));
const CustomerPortalPage = lazy(() => import('./pages/dashboard/CustomerPortalPage'));
const ProjectsPage = lazy(() => import('./pages/projects/ProjectsPage'));
const ProjectDetailPage = lazy(() => import('./pages/projects/ProjectDetailPage'));
const PlotsPage = lazy(() => import('./pages/plots/PlotsPage'));
const PlotDetailPage = lazy(() => import('./pages/plots/PlotDetailPage'));
const CustomersPage = lazy(() => import('./pages/customers/CustomersPage'));
const CustomerDetailPage = lazy(() => import('./pages/customers/CustomerDetailPage'));
const BrokersPage = lazy(() => import('./pages/brokers/BrokersPage'));
const BrokerProfilePage = lazy(() => import('./pages/brokers/BrokerProfilePage'));
const NetworkPage = lazy(() => import('./pages/brokers/NetworkPage'));
const BookingsPage = lazy(() => import('./pages/bookings/BookingsPage'));
const BookingDetailPage = lazy(() => import('./pages/bookings/BookingDetailPage'));
const TransactionsPage = lazy(() => import('./pages/transactions/TransactionsPage'));
const TransactionDetailPage = lazy(() => import('./pages/transactions/TransactionDetailPage'));
const CommissionDashboardPage = lazy(() => import('./pages/commissions/CommissionDashboardPage'));
const CommissionLedgerPage = lazy(() => import('./pages/commissions/CommissionLedgerPage'));
const CommissionConfigPage = lazy(() => import('./pages/commissions/CommissionConfigPage'));
const PromotionsPage = lazy(() => import('./pages/promotions/PromotionsPage'));
const ReportsPage = lazy(() => import('./pages/reports/ReportsPage'));
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage'));

const ADMIN: RoleName[] = ['SUPER_ADMIN'];
const STAFF: RoleName[] = ['SUPER_ADMIN', 'BROKER', 'ASSISTANT'];
const BROKERS: RoleName[] = ['BROKER', 'ASSISTANT'];
const ALL: RoleName[] = ['SUPER_ADMIN', 'BROKER', 'ASSISTANT', 'CUSTOMER'];

function Guard({ roles, children }: { roles: RoleName[]; children: ReactNode }) {
  const { session } = useAuth();
  if (!session) return null;
  if (!roles.includes(session.user.role)) return <Navigate to={homePath(session.user.role)} replace />;
  return <Suspense fallback={<PageLoader />}>{children}</Suspense>;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return null;
  if (!session) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}

function Home() {
  const { session } = useAuth();
  return <Navigate to={session ? homePath(session.user.role) : '/login'} replace />;
}

export function App() {
  const r = (roles: RoleName[], el: ReactNode) => <Guard roles={roles}>{el}</Guard>;
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route path="dashboard" element={r(ADMIN, <DashboardPage />)} />
        <Route path="my-dashboard" element={r(BROKERS, <BrokerDashboardPage />)} />
        <Route path="portal" element={r(['CUSTOMER'], <CustomerPortalPage />)} />
        <Route path="projects" element={r(STAFF, <ProjectsPage />)} />
        <Route path="projects/:id" element={r(STAFF, <ProjectDetailPage />)} />
        <Route path="plots" element={r(STAFF, <PlotsPage />)} />
        <Route path="plots/:id" element={r(STAFF, <PlotDetailPage />)} />
        <Route path="customers" element={r(STAFF, <CustomersPage />)} />
        <Route path="customers/:id" element={r(STAFF, <CustomerDetailPage />)} />
        <Route path="brokers" element={r(ADMIN, <BrokersPage />)} />
        <Route path="brokers/:id" element={r(STAFF, <BrokerProfilePage />)} />
        <Route path="network" element={r(['SUPER_ADMIN', 'BROKER'], <NetworkPage />)} />
        <Route path="bookings" element={r(ALL, <BookingsPage />)} />
        <Route path="bookings/:id" element={r(ALL, <BookingDetailPage />)} />
        <Route path="transactions" element={r(ALL, <TransactionsPage />)} />
        <Route path="transactions/:id" element={r(ALL, <TransactionDetailPage />)} />
        <Route path="commissions" element={r(ADMIN, <CommissionDashboardPage />)} />
        <Route path="commissions/ledger" element={r(STAFF, <CommissionLedgerPage />)} />
        <Route path="commissions/config" element={r(ADMIN, <CommissionConfigPage />)} />
        <Route path="promotions" element={r(STAFF, <PromotionsPage />)} />
        <Route path="reports" element={r(ADMIN, <ReportsPage />)} />
        <Route path="settings" element={r(ADMIN, <SettingsPage />)} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  );
}
