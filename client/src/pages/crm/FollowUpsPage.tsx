import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi, useDebounced } from '@/hooks/useApi';
import { PageHeader, Tabs, Toolbar } from '@/components/ui/Page';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FilterSelect, SearchInput } from '@/components/ui/Field';
import { Pagination } from '@/components/ui/Table';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { TaskList } from '@/components/crm/TaskList';
import { TaskFormModal } from '@/components/forms/CrmForms';

type View = 'overdue' | 'today' | 'upcoming' | 'done' | 'all';

export default function FollowUpsPage() {
  const { session, can } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') ?? 'today') as View;
  const assignee = params.get('assignee') ?? '';
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const { data: people } = useApi(() => (isAdmin ? api.tasks.assigneeOptions() : Promise.resolve([])), [isAdmin]);
  const { data, error, loading, reload } = useApi(() => api.tasks.listTasks({ view, assignee: assignee || undefined, search: q || undefined, page, pageSize: 25 }), [view, assignee, q, page]);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
    setPage(1);
  };
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const c = data?.counts;
  return (
    <>
      <PageHeader
        title="Follow-ups"
        subtitle={isAdmin ? 'Calls, meetings and reminders across the team.' : 'Your calls, meetings and reminders.'}
        crumbs={[{ label: 'CRM' }, { label: 'Follow-ups' }]}
        actions={
          can('leads:write') && (
            <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
              Add follow-up
            </Button>
          )
        }
      />
      <Card>
        <div className="px-4 pt-2">
          <Tabs
            value={view}
            onChange={(v) => set('view', v === 'today' ? '' : v)}
            tabs={[
              { id: 'overdue', label: <span className={c?.overdue ? 'text-red-700' : ''}>Overdue</span>, count: c?.overdue },
              { id: 'today', label: 'Today', count: c?.today },
              { id: 'upcoming', label: 'Upcoming', count: c?.upcoming },
              { id: 'done', label: 'Completed', count: c?.done },
              { id: 'all', label: 'All', count: c?.all },
            ]}
          />
        </div>
        <Toolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Title, lead or customer" className="w-full sm:w-72" />
          {isAdmin && <FilterSelect label="Assigned to" value={assignee} onChange={(v) => set('assignee', v)} allLabel="Everyone" options={(people ?? []).map((p) => ({ value: p.id, label: p.label }))} />}
        </Toolbar>
        {loading && !data ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : (
          <TaskList
            tasks={data?.items ?? []}
            showRelated
            showAssignee={isAdmin}
            empty={view === 'overdue' ? 'Nothing overdue – nice work' : view === 'today' ? 'Nothing else due today' : 'No follow-ups here'}
          />
        )}
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
      <TaskFormModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
