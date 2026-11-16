import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@rems/ui/components/ui/button';
import { Dialog, FormField, Textarea } from '@rems/ui/components/ui/form';
import { Card } from '@rems/ui/components/ui/primitives';
import { ApiError } from '@rems/ui/services/api';
import { cn } from '@rems/ui/lib/utils';

// ------------------------------------------------------------------ toasts
interface Toast {
  id: number;
  kind: 'success' | 'error';
  message: string;
}
const ToastContext = createContext<(kind: Toast['kind'], message: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="flex max-w-sm items-start gap-3 rounded-lg border border-border bg-white px-4 py-3 text-sm text-foreground shadow-lift"
          >
            {t.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            ) : (
              <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            )}
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  return {
    success: (m: string) => push('success', m),
    error: (e: unknown) => push('error', e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong.'),
  };
}

// ------------------------------------------------------------------ stat card
export function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'blue',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon: LucideIcon;
  tone?: 'blue' | 'green' | 'amber' | 'violet' | 'slate' | 'rose';
}) {
  const tones = {
    blue: 'text-blue-600',
    green: 'text-emerald-600',
    amber: 'text-amber-600',
    violet: 'text-violet-600',
    slate: 'text-slate-500',
    rose: 'text-rose-600',
  };
  return (
    <Card className="px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <p className="truncate text-[13px] font-medium text-slate-500">{label}</p>
        <Icon className={cn('size-4 shrink-0', tones[tone])} />
      </div>
      <p className="tabular mt-2 truncate text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
      {sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}
    </Card>
  );
}

// ------------------------------------------------------------------ confirm with optional reason
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive,
  requireReason,
  pending,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  requireReason?: boolean;
  pending?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const invalid = requireReason && reason.trim().length < 3;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={destructive ? 'destructive' : 'default'} disabled={invalid || pending} onClick={() => onConfirm(reason.trim())}>
            {pending && <Loader2 className="animate-spin" />}
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <div>{message}</div>
        {requireReason && (
          <FormField label="Reason" required hint="Recorded in the audit log.">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
        )}
      </div>
    </Dialog>
  );
}

/** "Coming in Phase N" placeholder – clearly marked, never shows numbers. */
export function PendingModuleCard({ title, phase, description }: { title: string; phase: number; description: string }) {
  return (
    <Card className="border-dashed bg-transparent p-5 shadow-none">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{title}</p>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600">Coming soon · Phase {phase}</span>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{description}</p>
    </Card>
  );
}
