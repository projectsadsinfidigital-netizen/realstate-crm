import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, ListOrdered, MousePointerClick, Pencil, RotateCcw } from 'lucide-react';
import { ConfirmDialog } from '@rems/ui/components/common/feedback';
import type { LayoutGridDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatINR } from '@rems/utils/format';
import { api } from '@rems/ui/services/api';
import { PlotGrid, type GridPlot } from './PlotGrid';

export function LayoutGridPage() {
  const { id = '' } = useParams();
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<GridPlot | null>(null);
  const [editing, setEditing] = useState(false);
  const [extraRows, setExtraRows] = useState(1);
  const [cols, setCols] = useState('');
  const readOnly = me?.subscription?.access === 'READ_ONLY';
  const q = useQuery({ queryKey: ['layout-grid', id], queryFn: () => api.get<LayoutGridDto>(`/layouts/${id}/grid`) });

  const move = useCrudMutation(
    (v: { propertyId: string; layoutRow: number | null; layoutCol: number | null }) =>
      api.patch(`/properties/${v.propertyId}/position`, { layoutRow: v.layoutRow, layoutCol: v.layoutCol }),
    { invalidate: [['layout-grid', id]], onSuccess: () => setSelected(null) },
  );
  const setColumns = useCrudMutation((n: number) => api.patch(`/layouts/${id}`, { gridColumns: n }), {
    success: 'Grid width updated.',
    invalidate: [['layout-grid', id]],
  });
  const [resetting, setResetting] = useState(false);
  const reset = useCrudMutation(() => api.post(`/layouts/${id}/grid/reset`, {}), {
    success: 'Plots are back in plot-number order.',
    invalidate: [['layout-grid', id]],
    onSuccess: () => (setResetting(false), setSelected(null)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const g = q.data!;
  const manage = can('inventory:manage') && !readOnly;
  const current = selected ? (g.plots.find((p) => p.id === selected.id) ?? null) : null;
  const manual = g.plots.filter((p) => p.placed).length;

  return (
    <>
      <Link to={`/projects/${g.layout.projectId}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {g.layout.projectName}
      </Link>
      <PageHeader
        title={`${g.layout.layoutName} · plot grid`}
        description={`${g.plots.length} plots · ${g.layout.gridColumns} per row · laid out in plot-number order${manual ? ` (${manual} moved by hand)` : ''}.`}
        actions={
          manage && (
            <>
              {manual > 0 && (
                <Button variant="outline" onClick={() => setResetting(true)}>
                  <ListOrdered /> Reset to plot-number order
                </Button>
              )}
              {editing ? (
                <Button onClick={() => (setEditing(false), setSelected(null))}>
                  <Check /> Done
                </Button>
              ) : (
                <Button variant="outline" onClick={() => (setEditing(true), setSelected(null))}>
                  <Pencil /> Edit positions
                </Button>
              )}
            </>
          )
        }
      />
      <ConfirmDialog
        open={resetting}
        title="Reset plot positions?"
        message={`${manual} plot${manual === 1 ? ' was' : 's were'} moved by hand. All plots will be laid out again in plot-number order, ${g.layout.gridColumns} per row. Plot details and bookings are not affected.`}
        confirmLabel="Reset positions"
        pending={reset.isPending}
        onConfirm={() => reset.mutate(undefined)}
        onClose={() => setResetting(false)}
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_270px]">
        <Card className="min-w-0 p-4">
          {g.plots.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No plots in this layout yet. Add properties to this layout from <Link className="text-primary hover:underline" to={`/inventory?projectId=${g.layout.projectId}&layoutId=${g.layout.id}`}>the inventory</Link>.
            </p>
          ) : (
            <PlotGrid
              grid={g}
              selectedId={current?.id}
              onSelect={setSelected}
              editing={editing}
              extraRows={editing ? extraRows : 0}
              onCellClick={(row, col) => current && move.mutate({ propertyId: current.id, layoutRow: row, layoutCol: col })}
            />
          )}
          {editing && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <Button size="sm" variant="outline" onClick={() => setExtraRows((n) => n + 1)}>
                Add empty row
              </Button>
              <span className="text-muted-foreground">Plots per row</span>
              <Input className="w-20" type="number" min={1} max={99} placeholder={String(g.layout.gridColumns)} value={cols} onChange={(e) => setCols(e.target.value)} />
              <Button size="sm" variant="outline" disabled={!cols || Number(cols) < 1 || setColumns.isPending} onClick={() => setColumns.mutate(Number(cols))}>
                Apply
              </Button>
              <span className="text-xs text-muted-foreground">Dashed border = auto-placed.</span>
            </div>
          )}
        </Card>
        <Card className="h-fit xl:sticky xl:top-4">
          <CardHeader>
            <CardTitle>{current ? `Plot ${current.plotNumber ?? current.propertyCode}` : 'Select a plot'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {current ? (
              <>
                <Row k="Code" v={current.propertyCode} />
                <Row k="Status" v={<StatusBadge status={current.status} />} />
                <Row k="Area" v={`${Number(current.area).toLocaleString('en-IN')} ${current.areaUnit.toLowerCase()}`} />
                <Row k="Price" v={formatINR(current.totalPrice, { decimals: false })} />
                <Row k="Facing" v={current.facing ?? '—'} />
                {current.customerName && <Row k="Customer" v={current.customerName} />}
                <Row k="Position" v={`Row ${current.row + 1}, col ${current.col + 1}${current.placed ? '' : ' (auto)'}`} />
                <div className="flex flex-col gap-2 pt-3">
                  {editing ? (
                    <>
                      <p className="flex items-center gap-1.5 text-xs text-amber-700">
                        <MousePointerClick className="size-3.5" /> Click an empty cell to move this plot.
                      </p>
                      {current.placed && (
                        <Button size="sm" variant="outline" onClick={() => move.mutate({ propertyId: current.id, layoutRow: null, layoutCol: null })}>
                          <RotateCcw /> Back to automatic placement
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <Link to={`/inventory/${current.id}`}>
                        <Button size="sm" variant="outline" className="w-full">
                          Property details
                        </Button>
                      </Link>
                      {current.bookingId && can('bookings:read') && (
                        <Link to={`/bookings/${current.bookingId}`}>
                          <Button size="sm" variant="outline" className="w-full">
                            Open booking
                          </Button>
                        </Link>
                      )}
                      {current.status === 'AVAILABLE' && can('bookings:manage') && !readOnly && (
                        <Button size="sm" onClick={() => navigate(`/bookings/new?propertyId=${current.id}`)}>
                          Book this plot
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">Click a plot on the grid to see its details{manage ? ', book it, or move it in edit mode' : ''}.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}
