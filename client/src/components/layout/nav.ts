import {
  Award,
  BarChart3,
  Building2,
  CalendarCheck,
  FolderKanban,
  Grid3x3,
  HandCoins,
  LayoutDashboard,
  Network,
  ReceiptIndianRupee,
  Settings,
  SlidersHorizontal,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { RoleName } from '@estatepro/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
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
          { to: '/network', label: 'Broker Network', icon: Network },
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
          { to: '/promotions', label: 'Promotions', icon: Award },
        ],
      },
      {
        title: 'Insights',
        items: [
          { to: '/reports', label: 'Reports', icon: BarChart3 },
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
        { to: '/promotions', label: 'Promotion Progress', icon: Award },
      ],
    },
  ];
  if (role === 'BROKER') broker[2]!.items.push({ to: '/network', label: 'My Team', icon: Network });
  return broker;
}

export const ROLE_LABEL: Record<RoleName, string> = {
  SUPER_ADMIN: 'Super Admin',
  BROKER: 'Broker',
  ASSISTANT: 'Assistant',
  CUSTOMER: 'Customer',
};
