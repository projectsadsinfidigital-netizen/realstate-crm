import {
  ArrowRightLeft,
  Banknote,
  BarChart3,
  Building,
  Building2,
  CalendarClock,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  FolderKanban,
  HandCoins,
  Handshake,
  LandPlot,
  LayoutDashboard,
  Network,
  Receipt,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Undo2,
  Users,
  UsersRound,
  Wallet,
} from 'lucide-react';
import type { NavSection } from '@rems/ui/components/layout/AppShell';

/** Company workspace navigation. Only built modules appear here – no links to unfinished pages. */
export const COMPANY_NAV: NavSection[] = [
  { title: null, items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, anyOf: [] }] },
  {
    title: 'Projects & properties',
    items: [
      { to: '/projects', label: 'Projects', icon: FolderKanban, anyOf: ['projects:read'] },
      { to: '/inventory', label: 'Properties', icon: LandPlot, anyOf: ['inventory:read'] },
      { to: '/buildings', label: 'Buildings', icon: Building2, anyOf: ['inventory:read'] },
    ],
  },
  {
    title: 'Sales',
    items: [
      { to: '/bookings', label: 'Bookings', icon: ClipboardList, anyOf: ['bookings:read'] },
      { to: '/payments', label: 'Payments', icon: Wallet, anyOf: ['transactions:read'] },
      { to: '/installments', label: 'EMIs', icon: CalendarClock, anyOf: ['installments:read'] },
      { to: '/refunds', label: 'Refunds', icon: Undo2, anyOf: ['transactions:read'] },
    ],
  },
  {
    title: 'Customers',
    items: [
      { to: '/customers', label: 'Customers', icon: UsersRound, anyOf: ['customers:read', 'customers:create'] },
      { to: '/ownership', label: 'Ownership records', icon: ArrowRightLeft, anyOf: ['ownership:read'] },
    ],
  },
  {
    title: 'Brokers',
    items: [
      { to: '/brokers', label: 'Brokers', icon: Handshake, anyOf: ['brokers:read'] },
      { to: '/network', label: 'Broker network', icon: Network, anyOf: ['brokers:read'] },
      { to: '/commissions', label: 'Commission', icon: HandCoins, anyOf: ['commissions:read'] },
      { to: '/payouts', label: 'Payouts', icon: Banknote, anyOf: ['commissions:read'] },
      { to: '/promotions', label: 'Promotions', icon: TrendingUp, anyOf: ['brokers:read'] },
      { to: '/commission-setup', label: 'Commission rules', icon: SlidersHorizontal, anyOf: ['commissions:configure'] },
    ],
  },
  {
    title: 'Accounts',
    items: [
      { to: '/expenses', label: 'Expenses', icon: Receipt, anyOf: ['expenses:read'] },
      { to: '/reports', label: 'Reports', icon: BarChart3, anyOf: ['reports:read', 'reports:financial'] },
      { to: '/people-reports', label: 'Customer & broker reports', icon: FileSpreadsheet, anyOf: ['reports:financial'] },
    ],
  },
  {
    title: 'Settings',
    items: [
      { to: '/users', label: 'Team & users', icon: Users, anyOf: ['users:read'] },
      { to: '/roles', label: 'Roles & permissions', icon: ShieldCheck, anyOf: ['roles:read'] },
      { to: '/company', label: 'Company', icon: Building, anyOf: ['settings:read'] },
      { to: '/billing', label: 'Plan & billing', icon: CreditCard, anyOf: ['subscription:manage'] },
      { to: '/audit-logs', label: 'Audit log', icon: ScrollText, anyOf: ['audit:read'] },
    ],
  },
];
