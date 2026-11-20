import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import type { PermissionKey } from '@rems/shared-types';
import { Button } from '../components/ui/button';
import { ErrorState } from '../components/common';
import { setDevTenantSlug } from '../lib/tenant';
import { useAuth } from './AuthProvider';

export function FullPageSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
    </div>
  );
}

/**
 * Signed in with Supabase AND accepted by the API for this workspace (the API decides membership).
 * `context` makes each app refuse the other kind of account: the Super Admin panel only accepts
 * platform accounts, the tenant app only company accounts.
 */
export function RequireAuth({ context, children }: { context: 'PLATFORM' | 'COMPANY' | 'RESELLER'; children: ReactNode }) {
  const { initializing, session, me, meLoading, meError, signOut } = useAuth();
  if (initializing) return <FullPageSpinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (meLoading) return <FullPageSpinner />;
  const wrongContext = me && me.context !== context;
  if (meError || !me || wrongContext) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6">
        {wrongContext ? (
          <p className="max-w-md text-center text-sm">
            {context === 'PLATFORM'
              ? 'This panel is for platform administrators only.'
              : context === 'RESELLER'
                ? 'This portal is for partner accounts only.'
                : 'This account is not a member of this company workspace.'}
          </p>
        ) : (
          <ErrorState error={meError} />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={signOut}>
            Sign out
          </Button>
          {import.meta.env.DEV && context === 'COMPANY' && (
            <Button
              variant="ghost"
              onClick={() => {
                setDevTenantSlug(null);
                void signOut().then(() => window.location.reload());
              }}
            >
              Reset dev workspace
            </Button>
          )}
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

/** Route guard: needs ANY of the permissions (the server enforces them anyway). */
export function Guard({ anyOf, children }: { anyOf: PermissionKey[]; children: ReactNode }) {
  const { can } = useAuth();
  return anyOf.some(can) ? <>{children}</> : <Navigate to="/" replace />;
}

export const guarded = (anyOf: PermissionKey[], el: ReactNode) => <Guard anyOf={anyOf}>{el}</Guard>;
