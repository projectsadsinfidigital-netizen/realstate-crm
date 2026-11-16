import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Loader2, Mail, Settings2 } from 'lucide-react';
import type { Paginated, ReminderDto, ReminderSettings, ReminderSettingsDto, SendReminderResult } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, Pagination } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Badge, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { formatINR } from '@rems/utils/format';
import { formatDate, formatDateTime } from '@rems/ui/lib/utils';
import { api, qs } from '@rems/ui/services/api';

const KIND: Record<ReminderDto['kind'], string> = { DUE_SOON: 'Due soon', DUE_TODAY: 'Due today', OVERDUE: 'Overdue', MANUAL: 'Sent by staff' };
const STATUS: Record<ReminderDto['status'], { label: string; tone: 'green' | 'blue' | 'red' | 'neutral' | 'amber' }> = {
  SENT: { label: 'Sent', tone: 'green' },
  LOGGED: { label: 'Recorded (email not set up)', tone: 'blue' },
  FAILED: { label: 'Failed', tone: 'red' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
  PENDING: { label: 'Sending', tone: 'amber' },
} as Record<string, { label: string; tone: 'green' | 'blue' | 'red' | 'neutral' | 'amber' }>;

/** Whether the signed-in user may send reminders right now. */
export function useCanRemind() {
  const { can, me } = useAuth();
  return can('installments:manage') && me?.subscription?.access !== 'READ_ONLY';
}

/** "Send reminder" for one unpaid installment. Tells the user exactly what happened. */
export function RemindButton({ installmentId, size = 'sm', label = 'Remind' }: { installmentId: string; size?: 'sm' | 'default'; label?: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.post<SendReminderResult>(`/reminders/installments/${installmentId}`, {}),
    onSuccess: (r) => {
      const email = r.reminders.find((x) => x.channel === 'EMAIL');
      const app = r.reminders.find((x) => x.channel === 'IN_APP');
      const parts: string[] = [];
      if (email?.status === 'SENT') parts.push(`Email sent to ${email.recipient}`);
      else if (email?.status === 'LOGGED') parts.push('Reminder recorded – email delivery is not set up yet');
      else if (email?.status === 'FAILED') parts.push(`Email failed: ${email.error ?? 'unknown error'}`);
      else if (email?.status === 'SKIPPED') parts.push('No email address on file');
      if (app?.status === 'SENT') parts.push('shown in the customer portal');
      if (email?.status === 'FAILED') toast.error(new Error(parts.join('; ')));
      else toast.success(`${parts.join('; ')}.`);
      for (const key of ['reminders', 'emis', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: toast.error,
  });
  return (
    <Button size={size} variant="outline" onClick={() => m.mutate()} disabled={m.isPending} title="Send a payment reminder to the customer now">
      {m.isPending ? <Loader2 className="animate-spin" /> : <BellRing />} {label}
    </Button>
  );
}

/** Automatic reminder settings. */
export function ReminderSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['reminder-settings'], queryFn: () => api.get<ReminderSettingsDto>('/reminders/settings'), enabled: open });
  const [draft, setDraft] = useState<ReminderSettings | null>(null);
  const v: ReminderSettings | null = draft ?? (q.data ? { enabled: q.data.enabled, daysBefore: q.data.daysBefore, overdueEveryDays: q.data.overdueEveryDays, maxOverdueReminders: q.data.maxOverdueReminders } : null);
  const save = useMutation({
    mutationFn: (body: ReminderSettings) => api.put<ReminderSettingsDto>('/reminders/settings', body),
    onSuccess: () => {
      toast.success('Reminder settings saved.');
      void qc.invalidateQueries({ queryKey: ['reminder-settings'] });
      setDraft(null);
      onClose();
    },
    onError: toast.error,
  });
  const set = (k: keyof ReminderSettings, val: number | boolean) => v && setDraft({ ...v, [k]: val });
  const num = (k: 'daysBefore' | 'overdueEveryDays' | 'maxOverdueReminders', min: number, max: number) => (
    <Input type="number" min={min} max={max} value={v?.[k] ?? ''} onChange={(e) => set(k, Math.min(max, Math.max(min, Math.floor(Number(e.target.value) || 0))))} />
  );
  return (
    <Dialog
      open={open}
      onClose={() => (setDraft(null), onClose())}
      title="Automatic payment reminders"
      description="Customers are reminded by email (and in their portal, if they have a login) before and after an installment is due."
      footer={
        <>
          <Button variant="outline" onClick={() => (setDraft(null), onClose())}>
            Cancel
          </Button>
          <Button onClick={() => v && save.mutate(v)} disabled={!v || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      {q.isLoading || !v ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="space-y-4 text-sm">
          {!q.data?.emailDelivery && (
            <p className="flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-blue-900">
              <Mail className="mt-0.5 size-4 shrink-0" />
              Email delivery is not set up on the server yet, so reminders are recorded but not emailed. Customers with a portal login still see them there.
            </p>
          )}
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={v.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Send reminders automatically
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Days before due date" hint="0 = only on the due date">
              {num('daysBefore', 0, 30)}
            </FormField>
            <FormField label="Repeat overdue every (days)">{num('overdueEveryDays', 1, 60)}</FormField>
            <FormField label="Max overdue reminders" hint="0 = no limit">
              {num('maxOverdueReminders', 0, 50)}
            </FormField>
          </div>
          <p className="text-xs text-slate-500">
            Example: an installment due on the 10th gets a reminder on the {v.daysBefore > 0 ? `${10 - v.daysBefore}th, ` : ''}10th and 11th, then every {v.overdueEveryDays} days until it is paid
            {v.maxOverdueReminders > 0 ? ` (at most ${v.maxOverdueReminders} overdue reminders)` : ''}.
          </p>
        </div>
      )}
    </Dialog>
  );
}

export function ReminderSettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Settings2 /> Reminder settings
      </Button>
      <ReminderSettingsDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** Reminder history, for one customer or the whole company. */
export function ReminderLog({ customerId, compact }: { customerId?: string; compact?: boolean }) {
  const [page, setPage] = useState(1);
  const pageSize = compact ? 8 : 25;
  const q = useQuery({
    queryKey: ['reminders', customerId ?? 'all', page, pageSize],
    queryFn: () => api.get<Paginated<ReminderDto>>(`/reminders${qs({ customerId, page, pageSize })}`),
    placeholderData: keepPreviousData,
  });
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data!.data;
  if (!rows.length) return <EmptyState icon={BellRing} title="No reminders yet" description="Automatic reminders appear here once an installment is due soon or overdue." />;
  if (compact) {
    return (
      <ul className="divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r.id} className="px-5 py-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800">
                {KIND[r.kind]} · {r.channel === 'EMAIL' ? 'Email' : 'Portal'}
              </span>
              <Badge tone={STATUS[r.status]?.tone ?? 'neutral'}>{STATUS[r.status]?.label ?? r.status}</Badge>
            </div>
            <p className="text-xs text-slate-500">
              {r.bookingNumber} #{r.installmentNumber} · {formatINR(r.amountDue)} due {formatDate(r.dueDate)} · {formatDateTime(r.createdAt)}
            </p>
            {r.status === 'FAILED' && r.error && <p className="text-xs text-red-700">{r.error}</p>}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>When</Th>
            <Th>Customer</Th>
            <Th>Installment</Th>
            <Th className="text-right">Amount due</Th>
            <Th>Type</Th>
            <Th>Channel</Th>
            <Th>Result</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <Td className="whitespace-nowrap">{formatDateTime(r.createdAt)}</Td>
              <Td className="font-medium text-slate-900">{r.customerName}</Td>
              <Td>
                {r.bookingNumber} #{r.installmentNumber}
                <span className="block text-xs text-slate-500">due {formatDate(r.dueDate)}</span>
              </Td>
              <Td className="text-right">{formatINR(r.amountDue)}</Td>
              <Td>
                {KIND[r.kind]}
                {r.trigger === 'AUTO' && <span className="block text-xs text-slate-500">automatic</span>}
              </Td>
              <Td>
                {r.channel === 'EMAIL' ? 'Email' : 'Portal'}
                {r.recipient && r.channel === 'EMAIL' && <span className="block text-xs text-slate-500">{r.recipient}</span>}
              </Td>
              <Td>
                <Badge tone={STATUS[r.status]?.tone ?? 'neutral'}>{STATUS[r.status]?.label ?? r.status}</Badge>
                {(r.status === 'FAILED' || r.status === 'SKIPPED') && r.error && <span className="block text-xs text-slate-500">{r.error}</span>}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Pagination page={page} pageSize={pageSize} total={q.data!.total} onPage={setPage} />
    </>
  );
}
