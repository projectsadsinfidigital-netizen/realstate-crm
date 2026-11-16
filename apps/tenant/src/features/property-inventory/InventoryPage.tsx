import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Grid3x3, Plus } from 'lucide-react';
import { PROPERTY_STATUSES, PROPERTY_TYPES, humanize, type Paginated, type PropertyDto } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, Pagination, SearchBar, StatusBadge } from '@rems/ui/components/common';
import { useToast } from '@rems/ui/components/common/feedback';
import { Button } from '@rems/ui/components/ui/button';
import { Card, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { areaLabel, compactINR, formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';
import { BulkPlotsDialog, PropertyFormDialog, useProjectsAndLayouts } from './PropertyForms';
import { PropertyGrid, saveView, savedView, ViewToggle, type InventoryView } from './PropertyGrid';

export function InventoryPage() {
  const { can, me } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const term = useDebounced(search);
  const readOnly = me?.subscription?.access === 'READ_ONLY';

  const f = {
    projectId: params.get('projectId') ?? '',
    layoutId: params.get('layoutId') ?? '',
    propertyType: params.get('propertyType') ?? '',
    status: params.get('status') ?? '',
    minPrice: params.get('minPrice') ?? '',
    maxPrice: params.get('maxPrice') ?? '',
  };
  const setFilter = (k: keyof typeof f, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'projectId') next.delete('layoutId');
    setParams(next, { replace: true });
    setPage(1);
  };
  const { projects, layouts } = useProjectsAndLayouts(f.projectId || undefined);
  const filters = { ...f, search: term };

  // Table or grid: kept in the address (shareable) and remembered for next time.
  const view: InventoryView = params.get('view') === 'grid' ? 'grid' : params.get('view') === 'table' ? 'table' : savedView();
  const setView = (v: InventoryView) => {
    saveView(v);
    const next = new URLSearchParams(params);
    next.set('view', v);
    setParams(next, { replace: true });
    setPage(1);
  };
  const pageSize = view === 'grid' ? 24 : 25;

  const q = useQuery({
    queryKey: ['properties', page, pageSize, filters],
    queryFn: () => api.get<Paginated<PropertyDto> & { totalValue: string }>(`/properties${qs({ page, pageSize, ...filters })}`),
    placeholderData: keepPreviousData,
  });

  const exportCsv = () =>
    api.download(`/properties${qs({ ...filters, format: 'csv' })}`, `inventory-${new Date().toISOString().slice(0, 10)}.csv`).catch(toast.error);

  return (
    <>
      <PageHeader
        title="Properties"
        description="Plots, land, flats and commercial units across all projects."
        actions={
          <>
            <Button variant="outline" onClick={exportCsv}>
              <Download /> CSV
            </Button>
            {can('inventory:manage') && (
              <>
                <Button variant="outline" onClick={() => setBulk(true)} disabled={readOnly}>
                  <Grid3x3 /> Generate plots
                </Button>
                <Button onClick={() => setAdding(true)} disabled={readOnly}>
                  <Plus /> Add property
                </Button>
              </>
            )}
          </>
        }
      />
      <Card>
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
          <SearchBar value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder="Code, plot, unit, block" />
          <Select value={f.projectId} onChange={(e) => setFilter('projectId', e.target.value)}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.projectName}
              </option>
            ))}
          </Select>
          <Select value={f.layoutId} onChange={(e) => setFilter('layoutId', e.target.value)} disabled={!f.projectId}>
            <option value="">All layouts</option>
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.layoutName}
              </option>
            ))}
          </Select>
          <Select value={f.propertyType} onChange={(e) => setFilter('propertyType', e.target.value)}>
            <option value="">All types</option>
            {PROPERTY_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
          <Select value={f.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All statuses</option>
            {PROPERTY_STATUSES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
          <Input placeholder="Min price ₹" inputMode="numeric" value={f.minPrice} onChange={(e) => setFilter('minPrice', e.target.value.replace(/[^\d.]/g, ''))} />
          <Input placeholder="Max price ₹" inputMode="numeric" value={f.maxPrice} onChange={(e) => setFilter('maxPrice', e.target.value.replace(/[^\d.]/g, ''))} />
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground lg:justify-end">
            {q.data && (
              <span className="whitespace-nowrap" title={formatINR(q.data.totalValue, { decimals: false })}>
                {q.data.total} · <span className="font-medium text-foreground">{compactINR(q.data.totalValue)}</span>
              </span>
            )}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>
        {q.isLoading ? (
          <LoadingSkeleton />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : q.data!.data.length === 0 ? (
          <EmptyState title="No properties match" description="Change the filters or add properties to a project." />
        ) : view === 'grid' ? (
          <>
            <PropertyGrid items={q.data!.data} />
            <Pagination page={page} pageSize={pageSize} total={q.data!.total} onPage={setPage} />
          </>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Property</Th>
                  <Th>Project / layout</Th>
                  <Th>Type</Th>
                  <Th className="text-right">Area</Th>
                  <Th className="text-right">Rate</Th>
                  <Th className="text-right">Total</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {q.data!.data.map((p) => (
                  <tr key={p.id} className="hover:bg-muted/40">
                    <Td>
                      <Link to={`/inventory/${p.id}`} className="font-medium text-primary hover:underline">
                        {p.propertyCode}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {p.plotNumber ? `Plot ${p.plotNumber}` : p.unitNumber ? `Unit ${p.unitNumber}${p.block ? ` · ${p.block}` : ''}` : ''}
                      </p>
                    </Td>
                    <Td>
                      {p.projectName}
                      {p.layoutName && <p className="text-xs text-muted-foreground">{p.layoutName}</p>}
                    </Td>
                    <Td>{humanize(p.propertyType)}</Td>
                    <Td className="text-right">
                      {Number(p.area).toLocaleString('en-IN')} {areaLabel[p.areaUnit]}
                    </Td>
                    <Td className="text-right">
                      {formatINR(p.ratePerUnit, { decimals: false })}/{areaLabel[p.rateUnit]}
                    </Td>
                    <Td className="text-right font-medium">{formatINR(p.totalPrice, { decimals: false })}</Td>
                    <Td>
                      <StatusBadge status={p.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={pageSize} total={q.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      <PropertyFormDialog open={adding} onClose={() => setAdding(false)} defaultProjectId={f.projectId || undefined} defaultLayoutId={f.layoutId || undefined} />
      <BulkPlotsDialog open={bulk} onClose={() => setBulk(false)} defaultProjectId={f.projectId || undefined} />
    </>
  );
}
