import {
  Award,
  BarChart3,
  Building2,
  CalendarCheck,
  CreditCard,
  FolderKanban,
  Gift,
  Grid3x3,
  HandCoins,
  LayoutDashboard,
  ListTodo,
  MapPinned,
  Network,
  ReceiptIndianRupee,
  Settings,
  SlidersHorizontal,
  Target,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Feature, RoleName } from '@estatepro/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Plan feature required – shown with a lock when the plan doesn't include it. */
  feature?: Feature;
}
export interface NavGroup {
  title?: string;
  items: NavItem[];
}

export function navFor(role: RoleName): NavGroup[] {
  if (role === 'SUPER_ADMIN')
    return [
      { items: [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard }] },
      {
        title: 'CRM',
        items: [
          { to: '/leads', label: 'Leads & Pipeline', icon: Target },
          { to: '/follow-ups', label: 'Follow-ups', icon: ListTodo },
          { to: '/site-visits', label: 'Site Visits', icon: MapPinned },
          { to: '/referrals', label: 'Referrals', icon: Gift, feature: 'referrals' },
        ],
      },
      {
        title: 'Inventory',
        items: [
          { to: '/projects', label: 'Projects', icon: FolderKanban },
          { to: '/plots', label: 'Plot Inventory', icon: Grid3x3 },
        ],
      },
      {
        title: 'People',
        items: [
          { to: '/customers', label: 'Customers', icon: Users },
          { to: '/brokers', label: 'Brokers & Assistants', icon: UserRound },
          { to: '/network', label: 'Broker Network', icon: Network, feature: 'brokerNetwork' },
        ],
      },
      {
        title: 'Sales & Finance',
        items: [
          { to: '/bookings', label: 'Bookings', icon: CalendarCheck },
          { to: '/transactions', label: 'Transactions', icon: ReceiptIndianRupee },
          { to: '/commissions', label: 'Commission', icon: HandCoins, end: true },
          { to: '/commissions/ledger', label: 'Commission Ledger', icon: Wallet },
          { to: '/commissions/config', label: 'Commission Rules', icon: SlidersHorizontal },
          { to: '/promotions', label: 'Promotions', icon: Award, feature: 'brokerNetwork' },
        ],
      },
      {
        title: 'Insights',
        items: [
          { to: '/reports', label: 'Reports', icon: BarChart3, feature: 'reports' },
          { to: '/billing', label: 'Billing & Plan', icon: CreditCard },
          { to: '/settings', label: 'Settings', icon: Settings },
        ],
      },
    ];
  if (role === 'CUSTOMER')
    return [
      {
        items: [
          { to: '/portal', label: 'My Dashboard', icon: LayoutDashboard },
          { to: '/bookings', label: 'My Bookings', icon: CalendarCheck },
          { to: '/transactions', label: 'Payments & Receipts', icon: ReceiptIndianRupee },
        ],
      },
    ];
  const broker: NavGroup[] = [
    { items: [{ to: '/my-dashboard', label: 'My Dashboard', icon: LayoutDashboard }] },
    {
      title: 'CRM',
      items: [
        { to: '/leads', label: 'My Leads', icon: Target },
        { to: '/follow-ups', label: 'Follow-ups', icon: ListTodo },
        { to: '/site-visits', label: 'Site Visits', icon: MapPinned },
        { to: '/referrals', label: 'Referrals', icon: Gift, feature: 'referrals' },
      ],
    },
    {
      title: 'Sales',
      items: [
        { to: '/customers', label: 'My Customers', icon: Users },
        { to: '/plots', label: 'Plot Inventory', icon: Grid3x3 },
        { to: '/projects', label: 'Projects', icon: Building2 },
        { to: '/bookings', label: 'My Bookings', icon: CalendarCheck },
        { to: '/transactions', label: 'Customer Payments', icon: ReceiptIndianRupee },
      ],
    },
    {
      title: 'Earnings',
      items: [
        { to: '/commissions/ledger', label: 'My Commission', icon: Wallet },
        { to: '/promotions', label: 'Promotion Progress', icon: Award, feature: 'brokerNetwork' },
      ],
    },
  ];
  if (role === 'BROKER') broker[3]!.items.push({ to: '/network', label: 'My Team', icon: Network, feature: 'brokerNetwork' });
  return broker;
}

export const ROLE_LABEL: Record<RoleName, string> = {
  SUPER_ADMIN: 'Super Admin',
  BROKER: 'Broker',
  ASSISTANT: 'Assistant',
  CUSTOMER: 'Customer',
};
