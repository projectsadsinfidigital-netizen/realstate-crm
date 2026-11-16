import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { PROJECT_STATUSES, PROJECT_TYPES, humanize, type Paginated, type ProjectDto } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';
import { ProjectFormDialog } from './ProjectForm';

export function ProjectsPage() {
  const { can, me } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [projectType, setType] = useState('');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const term = useDebounced(search);
  const readOnly = me?.subscription?.access === 'READ_ONLY';

  const q = useQuery({
    queryKey: ['projects', page, term, status, projectType, archived],
    queryFn: () =>
      api.get<Paginated<ProjectDto>>(
        `/projects${qs({ page, pageSize: 20, search: term, status, projectType, includeArchived: archived ? 'true' : undefined })}`,
      ),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Projects"
        description="Real estate projects, their layouts and inventory."
        actions={
          can('projects:manage') && (
            <Button onClick={() => setCreating(true)} disabled={readOnly} title={readOnly ? 'Unavailable while the subscription is not active' : undefined}>
              <Plus /> New project
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Search name, code, city" />
          <Select className="w-44" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
            <option value="">All statuses</option>
            {PROJECT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select className="w-52" value={projectType} onChange={(e) => (setType(e.target.value), setPage(1))}>
            <option value="">All types</option>
            {PROJECT_TYPES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived
          </label>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No projects" description="Create your first project to start adding layouts and properties." />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Project</Th>
                  <Th>Type</Th>
                  <Th>City</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Properties</Th>
                  <Th className="text-right">Available</Th>
                  <Th className="text-right">Inventory value</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((p) => (
                  <tr key={p.id} className="hover:bg-muted/40">
                    <Td>
                      <Link to={`/projects/${p.id}`} className="font-medium text-primary hover:underline">
                        {p.projectName}
                      </Link>
                      <p className="font-mono text-xs text-muted-foreground">{p.projectCode}</p>
                    </Td>
                    <Td>{humanize(p.projectType)}</Td>
                    <Td>{p.city ?? '—'}</Td>
                    <Td>{p.archivedAt ? <StatusBadge status="ARCHIVED" /> : <StatusBadge status={p.status} />}</Td>
                    <Td className="text-right">{p.inventory.total - p.inventory.CANCELLED}</Td>
                    <Td className="text-right">{p.inventory.AVAILABLE}</Td>
                    <Td className="text-right">{formatINR(p.inventory.totalValue, { decimals: false })}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={20} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <ProjectFormDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
