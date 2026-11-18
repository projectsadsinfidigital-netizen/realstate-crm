import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CalendarDays, CircleCheck, FileText, IndianRupee, Phone, Search } from 'lucide-react';
import { humanize, installmentPaymentSchema, PAYMENT_METHODS, type EmiDashboardDto, type EmiItem } from '@rems/shared-types';
import { EmptyState, StatusBadge } from '@rems/ui/components/common';
import { FieldsDialog, type FieldDef } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { compactINR, formatINR } from '@rems/utils/format';
import { cn, formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { RemindButton, useCanRemind } from '@/features/finance/Reminders';
import { PersonCell } from '@rems/ui/components/layout/BrandMark';

type Filter = 'overdue' | 'today' | 'week' | 'month' | { date: string };

const paymentFields: FieldDef[] = [
  { name: 'amount', label: 'Amount received (₹)', type: 'money', required: true },
  { name: 'paymentMethod', label: 'Method', type: 'select', options: PAYMENT_METHODS.map((m) => ({ value: m, label: m === 'UPI' ? 'UPI' : humanize(m) })) },
  { name: 'transactionReference', label: 'Reference (UTR / cheque no. / UPI ref)', hidden: (v) => v.paymentMethod === 'CASH', required: true },
  { name: 'paymentDate', label: 'Payment date', type: 'date', required: true },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

/** "today", "in 3 days", "12 days late". */
function whenText(i: EmiItem, today: string) {
  if (i.daysOverdue > 0) return { text: `${i.daysOverdue} day${i.daysOverdue === 1 ? '' : 's'} late`, tone: 'text-red-700' };
  const days = Math.round((Date.parse(`${i.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return { text: 'Due today', tone: 'text-amber-700' };
  if (days === 1) return { text: 'Tomorrow', tone: 'text-slate-600' };
  return { text: `In ${days} days`, tone: 'text-slate-600' };
}

const ago = (iso: string) => {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

function Metric({ icon: Icon, tone, label, value, sub, active, onClick }: { icon: typeof AlertTriangle; tone: string; label: string; value: string; sub: string; active?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border bg-white px-4 py-4 text-left shadow-card transition-colors hover:border-slate-300',
        active ? 'border-primary ring-1 ring-primary' : 'border-border',
      )}
    >
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', tone)}>
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0">
        <span className="block text-[0.82rem] font-medium text-slate-600">{label}</span>
        <span className="tabular mt-0.5 block truncate text-xl font-semibold tracking-tight text-slate-900">{value}</span>
        <span className="block truncate text-xs text-slate-600">{sub}</span>
      </span>
    </button>
  );
}

export function EmiTab({ d }: { d: EmiDashboardDto }) {
  const { can, me } = useAuth();
  const canRemind = useCanRemind();
  const canPay = can('transactions:manage') && me?.subscription?.access !== 'READ_ONLY';
  const today = d.asOf.slice(0, 10);
  const weekEnd = d.next14Days[6]!.date;
  const [filter, setFilter] = useState<Filter>(d.overdue.count ? 'overdue' : 'week');
  const [search, setSearch] = useState('');
  const [paying, setPaying] = useState<EmiItem | null>(null);

  const pay = useCrudMutation((v: { id: string; body: unknown }) => api.post(`/installments/${v.id}/payment`, v.body), {
    success: 'Payment recorded – it counts once verified.',
    invalidate: [['emis'], ['dashboard'], ['installments'], ['transactions'], ['customer-statement']],
    onSuccess: () => setPaying(null),
  });

  const matches = (i: EmiItem) => {
    if (typeof filter === 'object') return i.dueDate === filter.date;
    if (filter === 'overdue') return i.daysOverdue > 0;
    if (filter === 'today') return i.dueDate === today;
    if (filter === 'week') return i.dueDate >= today && i.dueDate <= weekEnd;
    return i.dueDate >= today;
  };
  const term = search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      d.items.filter(
        (i) =>
          matches(i) &&
          (!term ||
            i.customer.fullName.toLowerCase().includes(term) ||
            i.customer.mobile.includes(term) ||
            i.booking.bookingNumber.toLowerCase().includes(term) ||
            i.booking.propertyCode.toLowerCase().includes(term)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d.items, filter, term],
  );
  const counts = {
    overdue: d.items.filter((i) => i.daysOverdue > 0).length,
    today: d.items.filter((i) => i.dueDate === today).length,
    week: d.items.filter((i) => i.dueDate >= today && i.dueDate <= weekEnd).length,
    month: d.items.filter((i) => i.dueDate >= today).length,
  };
  const monthPct = Number(d.thisMonth.due) > 0 ? Math.round((Number(d.thisMonth.paid) / Number(d.thisMonth.due)) * 100) : null;
  const maxDay = Math.max(1, ...d.next14Days.map((x) => Number(x.amount)));
  const isFilter = (f: Filter) => JSON.stringify(f) === JSON.stringify(filter);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={AlertTriangle}
          tone={d.overdue.count ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-600'}
          label="Overdue EMIs"
          value={compactINR(d.overdue.amount)}
          sub={d.overdue.count ? `${d.overdue.count} EMIs · ${d.overdue.customers} customers` : 'Nothing overdue'}
          active={isFilter('overdue')}
          onClick={() => setFilter('overdue')}
        />
        <Metric
          icon={CalendarClock}
          tone="bg-amber-50 text-amber-600"
          label="Due today"
          value={compactINR(d.dueToday.amount)}
          sub={`${d.dueToday.count} EMI${d.dueToday.count === 1 ? '' : 's'}`}
          active={isFilter('today')}
          onClick={() => setFilter('today')}
        />
        <Metric
          icon={CalendarDays}
          tone="bg-blue-50 text-blue-600"
          label="Due in the next 7 days"
          value={compactINR(d.dueThisWeek.amount)}
          sub={`${d.dueThisWeek.count} EMI${d.dueThisWeek.count === 1 ? '' : 's'}`}
          active={isFilter('week')}
          onClick={() => setFilter('week')}
        />
        <div className="rounded-lg border border-border bg-white px-4 py-4 shadow-card">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-600">
              <CircleCheck className="size-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.82rem] font-medium text-slate-600">This month's EMIs</span>
              <span className="tabular mt-0.5 block text-xl font-semibold tracking-tight text-slate-900">
                {monthPct === null ? '—' : `${monthPct}% collected`}
              </span>
              <span className="block truncate text-xs text-slate-600">
                {compactINR(d.thisMonth.paid)} of {compactINR(d.thisMonth.due)} · {d.thisMonth.paidCount}/{d.thisMonth.count} paid
              </span>
            </span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${monthPct ?? 0}%` }} />
          </div>
        </div>
      </div>

      {/* Next 14 days */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Next 14 days</CardTitle>
            <CardDescription>Unpaid EMI amount falling due each day. Click a day to see who pays.</CardDescription>
          </div>
        </CardHeader>
        <div className="grid grid-cols-7 gap-1.5 p-4 sm:grid-cols-14">
          {d.next14Days.map((x) => {
            const dt = new Date(`${x.date}T00:00:00Z`);
            const amount = Number(x.amount);
            const selected = isFilter({ date: x.date });
            return (
              <button
                key={x.date}
                type="button"
                onClick={() => setFilter(selected ? 'week' : { date: x.date })}
                disabled={!x.count}
                title={x.count ? `${x.count} EMI${x.count === 1 ? '' : 's'} · ${formatINR(x.amount, { decimals: false })}` : 'Nothing due'}
                className={cn(
                  'flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-center transition-colors',
                  selected ? 'border-primary bg-blue-50' : 'border-transparent hover:bg-slate-50',
                  x.date === today && !selected && 'border-slate-200 bg-slate-50',
                  !x.count && 'cursor-default opacity-60 hover:bg-transparent',
                )}
              >
                <span className="text-[0.7rem] font-medium uppercase text-slate-400">{dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}</span>
                <span className={cn('text-sm font-semibold', x.date === today ? 'text-primary' : 'text-slate-800')}>{dt.getUTCDate()}</span>
                <span className="flex h-10 w-full items-end justify-center">
                  <span className="w-3 rounded-sm bg-blue-500" style={{ height: amount ? `${Math.max(12, (amount / maxDay) * 100)}%` : '0%' }} />
                </span>
                <span className="tabular text-[0.7rem] text-slate-600">{amount ? compactINR(amount).replace('₹', '') : '—'}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Worklist */}
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
          {(
            [
              ['overdue', 'Overdue'],
              ['today', 'Due today'],
              ['week', 'Next 7 days'],
              ['month', 'Next 30 days'],
            ] as const
          ).map(([f, label]) => (
            <Button key={f} size="sm" variant={isFilter(f) ? 'default' : 'outline'} onClick={() => setFilter(f)}>
              {label}
              <span className={cn('rounded px-1.5 text-[0.7rem]', isFilter(f) ? 'bg-white/20' : 'bg-slate-100 text-slate-600')}>{counts[f]}</span>
            </Button>
          ))}
          {typeof filter === 'object' && (
            <span className="rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">Due on {formatDate(filter.date)}</span>
          )}
          <div className="relative ml-auto w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Customer, mobile, booking, plot" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        {rows.length === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title={filter === 'overdue' ? 'No overdue EMIs' : 'No EMIs here'}
            description={term ? 'No EMI matches your search.' : 'Choose another period above.'}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th>Booking</Th>
                <Th>Due</Th>
                <Th className="text-right">Amount due</Th>
                <Th>Status</Th>
                <Th>Last reminder</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const w = whenText(i, today);
                return (
                  <tr key={i.id}>
                    <Td>
                      <PersonCell
                        name={i.customer.fullName}
                        sub={
                          <a href={`tel:${i.customer.mobile}`} className="inline-flex items-center gap-1 hover:text-primary">
                            <Phone className="size-3" /> {i.customer.mobile}
                          </a>
                        }
                      />
                    </Td>
                    <Td>
                      <Link to={`/bookings/${i.booking.id}`} className="whitespace-nowrap text-primary hover:underline">
                        {i.booking.bookingNumber}
                      </Link>
                      <p className="whitespace-nowrap text-xs text-slate-600">
                        EMI #{i.installmentNumber} · {i.booking.propertyCode}
                      </p>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {formatDate(i.dueDate)}
                      <p className={cn('text-xs font-medium', w.tone)}>{w.text}</p>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      <p className="font-semibold text-slate-900">{formatINR(i.outstanding)}</p>
                      {Number(i.amountPaid) > 0 && <p className="text-xs text-slate-600">of {formatINR(i.dueAmount, { decimals: false })}</p>}
                    </Td>
                    <Td>
                      <StatusBadge status={i.status} />
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-slate-600">{i.lastReminderAt ? ago(i.lastReminderAt) : 'Not yet'}</Td>
                    <Td>
                      <div className="flex justify-end gap-1.5">
                        {canPay && i.booking.status === 'CONFIRMED' && (
                          <Button size="sm" onClick={() => setPaying(i)}>
                            <IndianRupee /> Record payment
                          </Button>
                        )}
                        {canRemind && i.booking.status === 'CONFIRMED' && <RemindButton installmentId={i.id} />}
                        <Link to={`/customers/${i.customer.id}/statement`} title="Statement">
                          <Button size="sm" variant="ghost" aria-label="Statement">
                            <FileText />
                          </Button>
                        </Link>
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {paying && (
        <FieldsDialog
          open
          onClose={() => setPaying(null)}
          title={`Record EMI payment · ${paying.customer.fullName}`}
          description={`${paying.booking.bookingNumber} · EMI #${paying.installmentNumber} · ${formatINR(paying.outstanding)} due ${formatDate(paying.dueDate)}. It is recorded as pending and counts once verified.`}
          fields={paymentFields}
          initial={{ amount: paying.outstanding, paymentMethod: 'UPI', paymentDate: today }}
          schema={installmentPaymentSchema}
          pending={pay.isPending}
          onSubmit={(v) => pay.mutate({ id: paying.id, body: v })}
        />
      )}
    </div>
  );
}
