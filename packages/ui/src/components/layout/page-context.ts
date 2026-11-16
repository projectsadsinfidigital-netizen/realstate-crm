import { createContext, useContext } from 'react';
import type { LucideIcon } from 'lucide-react';

/** The current menu item's icon, provided by AppShell so every PageHeader can show it. */
export const PageIconContext = createContext<LucideIcon | null>(null);
export const usePageIcon = () => useContext(PageIconContext);
