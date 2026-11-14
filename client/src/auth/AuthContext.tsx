import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_ROLE_PERMISSIONS, type Permission } from '@estatepro/shared';
import { api } from '@/api';
import type { Broker, Customer, User } from '@/mock/types';

interface Session {
  user: Omit<User, 'password'>;
  broker?: Broker;
  customer?: Customer;
  /** The company (tenant) this login belongs to. */
  tenant: { id: string; name: string; isDemo: boolean };
}

interface AuthValue {
  session: Session | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<Session>;
  logout: () => void;
  can: (p: Permission) => boolean;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setSession(await api.auth.me());
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    refresh().finally(() => setReady(true));
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const s = await api.auth.login({ email, password });
    setSession(s);
    return s;
  }, []);

  const logout = useCallback(() => {
    api.auth.logout();
    setSession(null);
  }, []);

  const can = useCallback((p: Permission) => (session ? DEFAULT_ROLE_PERMISSIONS[session.user.role].includes(p) : false), [session]);

  return <Ctx.Provider value={{ session, ready, login, logout, can, refresh }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export function homePath(role: User['role']) {
  if (role === 'CUSTOMER') return '/portal';
  if (role === 'BROKER' || role === 'ASSISTANT') return '/my-dashboard';
  return '/dashboard';
}
