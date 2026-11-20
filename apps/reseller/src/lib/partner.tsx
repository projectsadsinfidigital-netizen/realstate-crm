import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Upload } from 'lucide-react';
import {
  RESELLER_USER_ROLE_LABELS,
  type MeResponse,
  type ResellerLicenceDto,
  type ResellerStatus,
  type ResellerUserRole,
} from '@rems/shared-types';
import { Link } from 'react-router-dom';
import { Button, buttonVariants } from '@rems/ui/components/ui/button';
import { cn } from '@rems/ui/lib/utils';
import { useToast } from '@rems/ui/components/common/feedback';
import { api } from '@rems/ui/services/api';

/** GET /me on the partner portal. */
export interface PartnerMe {
  resellerUserId: string;
  resellerId: string;
  resellerName: string;
  resellerSlug: string;
  resellerStatus: ResellerStatus;
  role: ResellerUserRole;
  isOwner: boolean;
  email: string;
  fullName: string;
  licence: ResellerLicenceDto | null;
}

export const partnerMeKey = ['partner-me'] as const;
const fetchPartnerMe = () => api.get<PartnerMe>('/me');

/** Session description for the shared AuthProvider / AppShell (same shape as /auth/me). */
export async function loadPartnerSession(): Promise<MeResponse> {
  const me = await fetchPartnerMe();
  return {
    user: { id: me.resellerUserId, email: me.email, fullName: me.fullName, status: 'ACTIVE' },
    company: { id: me.resellerId, name: me.resellerName, slug: me.resellerSlug, status: 'ACTIVE' },
    context: 'RESELLER',
    roles: [{ key: me.role, name: me.isOwner ? 'Owner' : RESELLER_USER_ROLE_LABELS[me.role] }],
    memberKind: null,
    isOwner: me.isOwner,
    permissions: [],
    // The shared shell shows its read-only banner for a suspended partner.
    subscription:
      me.resellerStatus === 'SUSPENDED'
        ? { status: 'SUSPENDED', planCode: me.licence?.planCode ?? null, planName: me.licence?.planName ?? null, currentPeriodEnd: me.licence?.currentPeriodEnd ?? null, access: 'READ_ONLY' }
        : null,
  };
}

export function usePartnerMe() {
  return useQuery({ queryKey: partnerMeKey, queryFn: fetchPartnerMe, staleTime: 30_000 });
}

/** What the signed-in partner user may use. */
export function usePartnerAccess() {
  const me = usePartnerMe().data;
  const admin = me?.role === 'RESELLER_ADMIN';
  const status = me?.resellerStatus;
  return { me, admin, status, active: status === 'ACTIVE', pending: status === 'PENDING', suspended: status === 'SUSPENDED' };
}

/** Opens a short-lived signed download link returned by the API. */
export async function openSignedLink(path: string) {
  const { url } = await api.get<{ url: string }>(path);
  window.open(url, '_blank', 'noopener');
}

/** File picker that uploads straight away (multipart). Extra form fields are sent with the file. */
export function UploadButton({
  path,
  accept,
  fields,
  label = 'Upload',
  onDone,
  disabled,
  variant = 'outline',
}: {
  path: string;
  accept: string;
  fields?: Record<string, string>;
  label?: ReactNode;
  onDone?: () => void;
  disabled?: boolean;
  variant?: 'outline' | 'default';
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          const form = new FormData();
          for (const [k, v] of Object.entries(fields ?? {})) form.set(k, v);
          form.set('file', file);
          setBusy(true);
          try {
            await api.upload(path, form);
            toast.success('Uploaded.');
            onDone?.();
          } catch (err) {
            toast.error(err);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button variant={variant} size="sm" disabled={disabled || busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="animate-spin" /> : <Upload />} {label}
      </Button>
    </>
  );
}

/** "₹1,999" style money from a decimal string. */
export const rupees = (v: string | number) =>
  `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** A router link styled as a button. */
export function LinkButton({
  to,
  children,
  variant = 'default',
  size = 'default',
  className,
}: {
  to: string;
  children: ReactNode;
  variant?: 'default' | 'outline' | 'ghost';
  size?: 'default' | 'sm';
  className?: string;
}) {
  return (
    <Link to={to} className={cn(buttonVariants({ variant, size }), className)}>
      {children}
    </Link>
  );
}