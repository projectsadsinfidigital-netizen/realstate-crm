import { useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Ban, FileSpreadsheet, Loader2, Paperclip, Pencil, Plus, Receipt, Wallet } from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  expenseSchema,
  humanize,
  type ExpenseDto,
  type Paginated,
  type ProjectDto,
} from '@rems/shared-types';
import { DateRange, EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { ConfirmDialog, useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatDate } from '@rems/ui/lib/utils';
import { formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';

const PAGE_SIZE = 25;
const today = () => new Date().toISOString().slice(0, 10);

export function ExpensesPage() {
  const { can, me } = useAuth();
  const toast = useToast();
  const writable = can('expenses:manage') && me?.subscription?.access !== 'READ_ONLY';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [projectId, setProjectId] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('RECORDED');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [editing, setEditing] = useState<ExpenseDto | 'new' | null>(null);
  const [voiding, setVoiding] = useState<ExpenseDto | null>(null);
  const term = useDebounced(search);
  const filters = { search: term, projectId, category, status, from, to };
  const reset = <T,>(set: (v: T) => void) => (v: T) => (set(v), setPage(1));

  const projects = useQuery({ queryKey: ['projects', 'all'], queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100') });
  const q = useQuery({
    queryKey: ['expenses', page, filters],
    queryFn: () => api.get<Paginated<ExpenseDto> & { totalAmount: string }>(`/expenses${qs({ page, pageSize: PAGE_SIZE, ...filters })}`),
    placeholderData: keepPreviousData,
  });
  const voidM = useCrudMutation((v: { id: string; reason: string }) => api.post(`/expenses/${v.id}/void`, { reason: v.reason }), {
    success: 'Expense voided. It stays in the records but no longer counts.',
    invalidate: [['expenses'], ['reports']],
    onSuccess: () => setVoiding(null),
  });
  const receipt = useMutation({
    mutationFn: (id: string) => api.get<{ url: string }>(`/expenses/${id}/receipt`),
    onSuccess: ({ url }) => window.open(url, '_blank', 'noopener'),
    onError: toast.error,
  });

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Money spent on projects and running the company. Wrong entries are voided with a reason – never deleted."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => api.download(`/expenses${qs({ ...filters, format: 'csv' })}`, `Expenses_${today()}.csv`).catch(toast.error)}
            >
              <FileSpreadsheet /> Export to Excel
            </Button>
            {writable && (
              <Button onClick={() => setEditing('new')}>
                <Plus /> Record expense
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={reset(setSearch)} placeholder="Search number, paid to, reference" />
          <Select className="w-48" value={projectId} onChange={(e) => reset(setProjectId)(e.target.value)} aria-label="Project">
            <option value="">All projects</option>
            <option value="none">Company (no project)</option>
            {projects.data?.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName}
              </option>
            ))}
          </Select>
          <Select className="w-44" value={category} onChange={(e) => reset(setCategory)(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {humanize(c)}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={status} onChange={(e) => reset(setStatus)(e.target.value)} aria-label="Status">
            <option value="RECORDED">Recorded</option>
            <option value="VOID">Voided</option>
            <option value="">All</option>
          </Select>
          <DateRange from={from} to={to} onFrom={reset(setFrom)} onTo={reset(setTo)} />
          {q.data && (
            <div className="ml-auto text-right">
              <div className="text-xs font-medium text-slate-600">Total{status === 'VOID' ? ' (voided excluded)' : ''}</div>
              <div className="tabular text-lg font-semibold text-slate-900">{formatINR(q.data.totalAmount)}</div>
            </div>
          )}
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data!.data.length ? (
          <EmptyState
            icon={Wallet}
            title="No expenses found"
            description="Record construction, materials, salaries and other costs to see project-wise spending in Reports."
            action={writable && <Button onClick={() => setEditing('new')}><Plus /> Record expense</Button>}
          />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Expense</Th>
                  <Th>Project</Th>
                  <Th>Category</Th>
                  <Th>Paid to</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((e) => (
                  <tr key={e.id} className={e.status === 'VOID' ? 'text-slate-400' : 'hover:bg-muted/40'}>
                    <Td className="whitespace-nowrap">{formatDate(e.expenseDate)}</Td>
                    <Td>
                      <div className="whitespace-nowrap font-mono text-xs">{e.expenseNumber}</div>
                      {e.description && <div className="line-clamp-1 max-w-xs text-xs text-slate-600">{e.description}</div>}
                    </Td>
                    <Td>{e.projectName ?? <span className="text-slate-500">Company</span>}</Td>
                    <Td>{humanize(e.category)}</Td>
                    <Td>
                      {e.paidTo}
                      <div className="text-xs text-slate-600">
                        {humanize(e.paymentMethod)}
                        {e.referenceNumber ? ` · ${e.referenceNumber}` : ''}
                      </div>
                    </Td>
                    <Td className={`whitespace-nowrap text-right tabular font-medium ${e.status === 'VOID' ? 'line-through' : ''}`}>{formatINR(e.amount)}</Td>
                    <Td>
                      <StatusBadge status={e.status} />
                      {e.voidReason && <div className="mt-0.5 max-w-[12rem] text-xs text-slate-500">{e.voidReason}</div>}
                    </Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-1">
                        {e.receipt && (
                          <Button size="sm" variant="ghost" onClick={() => receipt.mutate(e.id)} title={`Open ${e.receipt.name}`} aria-label="Open receipt">
                            <Receipt />
                          </Button>
                        )}
                        {writable && e.status === 'RECORDED' && (
                          <>
                            <ReceiptUpload expense={e} />
                            <Button size="sm" variant="ghost" onClick={() => setEditing(e)} aria-label="Edit">
                              <Pencil />
                            </Button>
                            <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => setVoiding(e)} aria-label="Void">
                              <Ban />
                            </Button>
                          </>
                        )}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      {editing && <ExpenseDialog expense={editing === 'new' ? undefined : editing} projects={projects.data?.data ?? []} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!voiding}
        title={`Void ${voiding?.expenseNumber}?`}
        message={
          voiding && (
            <>
              {formatINR(voiding.amount)} paid to {voiding.paidTo} will no longer count in totals or reports. The entry stays visible under “Voided”
              and in the audit log.
            </>
          )
        }
        confirmLabel="Void expense"
        destructive
        requireReason
        pending={voidM.isPending}
        onConfirm={(reason) => voiding && voidM.mutate({ id: voiding.id, reason })}
        onClose={() => setVoiding(null)}
      />
    </>
  );
}

function ReceiptUpload({ expense }: { expense: ExpenseDto }) {
  const input = useRef<HTMLInputElement>(null);
  const m = useCrudMutation(
    (file: File) => {
      const form = new FormData();
      form.set('file', file);
      return api.upload(`/expenses/${expense.id}/receipt`, form);
    },
    { success: 'Receipt attached.', invalidate: [['expenses']] },
  );
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) m.mutate(f);
          e.target.value = '';
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        disabled={m.isPending}
        onClick={() => input.current?.click()}
        title={expense.receipt ? 'Replace receipt' : 'Attach receipt (PDF or image, max 10 MB)'}
        aria-label="Attach receipt"
      >
        {m.isPending ? <Loader2 className="animate-spin" /> : <Paperclip />}
      </Button>
    </>
  );
}

type EIn = z.input<typeof expenseSchema>;
type EOut = z.output<typeof expenseSchema>;

function ExpenseDialog({ expense, projects, onClose }: { expense?: ExpenseDto; projects: ProjectDto[]; onClose: () => void }) {
  const form = useForm<EIn, unknown, EOut>({
    resolver: zodResolver(expenseSchema),
    defaultValues: expense
      ? {
          projectId: expense.projectId,
          category: expense.category,
          expenseDate: expense.expenseDate,
          amount: expense.amount,
          paymentMethod: expense.paymentMethod,
          paidTo: expense.paidTo,
          referenceNumber: expense.referenceNumber,
          description: expense.description,
        }
      : { projectId: null, category: 'CONSTRUCTION', expenseDate: today(), amount: '', paymentMethod: 'BANK_TRANSFER', paidTo: '', referenceNumber: '', description: '' },
  });
  const m = useCrudMutation((v: EOut) => (expense ? api.patch(`/expenses/${expense.id}`, v) : api.post('/expenses', v)), {
    success: expense ? 'Expense updated.' : 'Expense recorded.',
    invalidate: [['expenses'], ['reports']],
    onSuccess: onClose,
  });
  const e = form.formState.errors;
  return (
    <Dialog
      open
      onClose={onClose}
      title={expense ? `Edit ${expense.expenseNumber}` : 'Record expense'}
      description={expense ? 'Every change is recorded in the audit log.' : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Project" hint="Leave empty for company costs (office, salaries …).">
          <Select {...form.register('projectId', { setValueAs: (v: string) => (v === '' ? null : v) })}>
            <option value="">Company (no project)</option>
            {projects
              .filter((p) => !p.archivedAt || p.id === expense?.projectId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName}
                </option>
              ))}
          </Select>
        </FormField>
        <FormField label="Category" required error={e.category?.message}>
          <Select {...form.register('category')}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {humanize(c)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Date" required error={e.expenseDate?.message}>
          <Input type="date" max={today()} {...form.register('expenseDate')} />
        </FormField>
        <FormField label="Amount (₹)" required error={e.amount?.message}>
          <Input inputMode="decimal" {...form.register('amount')} placeholder="0.00" />
        </FormField>
        <FormField label="Paid to" required error={e.paidTo?.message}>
          <Input {...form.register('paidTo')} placeholder="Vendor, contractor or person" />
        </FormField>
        <FormField label="Payment method" required>
          <Select {...form.register('paymentMethod')}>
            {PAYMENT_METHODS.map((p) => (
              <option key={p} value={p}>
                {humanize(p)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Bill / reference no." error={e.referenceNumber?.message}>
          <Input {...form.register('referenceNumber')} />
        </FormField>
        <FormField label="Description" className="sm:col-span-2" error={e.description?.message}>
          <Textarea rows={2} {...form.register('description')} />
        </FormField>
      </div>
    </Dialog>
  );
}
