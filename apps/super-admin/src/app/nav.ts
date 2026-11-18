import { BarChart3, Building2, Globe, LayoutDashboard, Package, Receipt, RefreshCw, ScrollText, Settings } from 'lucide-react';
import type { NavSection } from '@rems/ui/components/layout/AppShell';

/** Super Admin navigation. */
export const PLATFORM_NAV: NavSection[] = [
  { title: null, items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, anyOf: [] }] },
  {
    title: 'Business',
    items: [
      { to: '/companies', label: 'Companies', icon: Building2, anyOf: ['platform:companies:read'] },
      { to: '/subdomains', label: 'Subdomains', icon: Globe, anyOf: ['platform:domains:manage'] },
      { to: '/plans', label: 'Plans', icon: Package, anyOf: ['platform:plans:manage'] },
      { to: '/subscriptions', label: 'Subscriptions', icon: RefreshCw, anyOf: ['platform:subscriptions:manage'] },
      { to: '/payments', label: 'Payments', icon: Receipt, anyOf: ['platform:payments:read'] },
      { to: '/reports', label: 'Reports', icon: BarChart3, anyOf: ['platform:reports:read'] },
    ],
  },
  {
    title: 'System',
    items: [
      { to: '/settings', label: 'Settings', icon: Settings, anyOf: ['platform:settings:manage'] },
      { to: '/audit-logs', label: 'Audit log', icon: ScrollText, anyOf: ['platform:audit:read'] },
    ],
  },
];
