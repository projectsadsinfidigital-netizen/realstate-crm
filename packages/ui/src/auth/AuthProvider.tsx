import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse, PermissionKey } from '@rems/shared-types';
import { supabase } from '@rems/ui/lib/supabase';
import { api, ApiError } from '@rems/ui/services/api';

interface AuthState {
  /** true until the stored Supabase session has been read */
  initializing: boolean;
  session: Session | null;
  me: MeResponse | undefined;
  meLoading: boolean;
  meError: unknown;
  can: (permission: PermissionKey) => boolean;
  signIn: (email: string, password: string, captchaToken?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/** Sign-in failure with a kind the login page can explain in plain words. */
export class SignInError extends Error {
  constructor(
    readonly kind: 'RATE_LIMITED' | 'CAPTCHA' | 'FAILED',
    message: string,
  ) {
    super(message);
  }
}

/**
 * loadMe lets an app load its own session description (the partner portal maps GET /me into
 * the same shape); the default is GET /auth/me.
 */
export function AuthProvider({ children, loadMe }: { children: ReactNode; loadMe?: () => Promise<MeResponse> }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(Boolean(supabase));
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setInitializing(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const meQuery = useQuery({
    queryKey: ['me', session?.user.id],
    queryFn: () => (loadMe ? loadMe() : api.get<MeResponse>('/auth/me')),
    enabled: Boolean(session),
    retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    staleTime: 60_000,
  });

  const signIn = useCallback(async (email: string, password: string, captchaToken?: string) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: captchaToken ? { captchaToken } : undefined });
    if (error) throw new SignInError(error.status === 429 || error.code === 'over_request_rate_limit' ? 'RATE_LIMITED' : error.code === 'captcha_failed' ? 'CAPTCHA' : 'FAILED', error.message);
  }, []);

  const signOut = useCallback(async () => {
    await supabase?.auth.signOut();
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo<AuthState>(() => {
    const perms = new Set(meQuery.data?.permissions ?? []);
    return {
      initializing,
      session,
      me: meQuery.data,
      meLoading: meQuery.isLoading,
      meError: meQuery.error,
      can: (p) => perms.has(p),
      signIn,
      signOut,
    };
  }, [initializing, session, meQuery.data, meQuery.isLoading, meQuery.error, signIn, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
