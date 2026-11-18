import { useMemo } from 'react';
import { humanize, type LayoutGridDto } from '@rems/shared-types';
import { compactINR } from '@rems/utils/format';
import { cn } from '@rems/ui/lib/utils';

export type GridPlot = LayoutGridDto['plots'][number];

const TILE: Record<string, string> = {
  AVAILABLE: 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-500',
  RESERVED: 'border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-500',
  BOOKED: 'border-blue-300 bg-blue-50 text-blue-900 hover:border-blue-500',
  SOLD: 'border-violet-300 bg-violet-50 text-violet-900 hover:border-violet-500',
  BLOCKED: 'border-slate-300 bg-[repeating-linear-gradient(135deg,#f8fafc_0_6px,#e2e8f0_6px_12px)] text-slate-700 hover:border-slate-500',
};
const DOT: Record<string, string> = {
  AVAILABLE: 'bg-emerald-500',
  RESERVED: 'bg-amber-500',
  BOOKED: 'bg-blue-500',
  SOLD: 'bg-violet-500',
  BLOCKED: 'bg-slate-400',
};

/**
 * Site-plan style grid. Every two rows are separated by an internal road.
 * - `selectable(plot)` decides which plots can be clicked (e.g. only AVAILABLE when booking).
 * - In `editing` mode, empty cells are clickable targets (`onCellClick`) for moving the selected plot.
 */
export function PlotGrid({
  grid,
  selectedId,
  onSelect,
  selectable = () => true,
  editing = false,
  extraRows = 0,
  onCellClick,
}: {
  grid: LayoutGridDto;
  selectedId?: string | null;
  onSelect: (p: GridPlot) => void;
  selectable?: (p: GridPlot) => boolean;
  editing?: boolean;
  extraRows?: number;
  onCellClick?: (row: number, col: number) => void;
}) {
  const cols = grid.layout.gridColumns;
  const rowCount = Math.max(grid.rows, 1) + extraRows;
  const byCell = useMemo(() => new Map(grid.plots.map((p) => [`${p.row}:${p.col}`, p])), [grid.plots]);
  const counts = ['AVAILABLE', 'RESERVED', 'BOOKED', 'SOLD', 'BLOCKED'].map((s) => ({ s, n: grid.plots.filter((p) => p.status === s).length }));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        {counts.map(({ s, n }) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className={cn('size-2.5 rounded-sm', DOT[s])} />
            {humanize(s)} <b className="text-foreground">{n}</b>
          </span>
        ))}
        {editing && <span className="ml-auto font-medium text-amber-700">Edit mode: select a plot, then click an empty cell to move it.</span>}
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-[#f7f8f4] p-4">
        <div className="space-y-2" style={{ minWidth: Math.max(480, cols * 72) }}>
          <div className="flex h-6 items-center justify-center rounded bg-slate-300/60 text-[0.65rem] font-semibold uppercase tracking-[0.3em] text-slate-600">Main approach road</div>
          {Array.from({ length: rowCount }, (_, r) => (
            <div key={r}>
              <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {Array.from({ length: cols }, (_, c) => {
                  const p = byCell.get(`${r}:${c}`);
                  if (!p) {
                    return editing && onCellClick ? (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Empty cell row ${r + 1}, column ${c + 1}`}
                        onClick={() => onCellClick(r, c)}
                        className="h-16 rounded-md border border-dashed border-slate-400 text-[0.65rem] text-slate-400 hover:border-primary hover:bg-blue-50 hover:text-primary"
                      >
                        {r + 1}·{c + 1}
                      </button>
                    ) : (
                      <div key={c} className="h-16 rounded-md border border-dashed border-slate-300" aria-hidden />
                    );
                  }
                  const sel = p.id === selectedId;
                  const can = editing || selectable(p);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!can}
                      onClick={() => onSelect(p)}
                      aria-pressed={sel}
                      title={`${p.propertyCode} · ${humanize(p.status)}${p.customerName ? ` · ${p.customerName}` : ''}`}
                      aria-label={`Plot ${p.plotNumber ?? p.propertyCode}, ${humanize(p.status)}`}
                      className={cn(
                        'relative flex h-16 flex-col items-start justify-between overflow-hidden rounded-md border-2 px-2 py-1.5 text-left transition',
                        TILE[p.status] ?? TILE.BLOCKED,
                        sel && 'ring-3 ring-primary ring-offset-1',
                        !can && 'cursor-not-allowed opacity-60',
                        editing && !p.placed && 'border-dashed',
                      )}
                    >
                      <span className="text-xs font-bold">{p.plotNumber ?? p.propertyCode}</span>
                      <span className="text-[0.65rem] leading-tight opacity-80">
                        {Number(p.area).toLocaleString('en-IN')} {p.areaUnit.toLowerCase()}
                        <br />
                        {compactINR(p.totalPrice)}
                      </span>
                    </button>
                  );
                })}
              </div>
              {r % 2 === 1 && r !== rowCount - 1 && (
                <div className="mt-2 flex h-5 items-center justify-center rounded bg-slate-300/50 text-[9px] font-semibold uppercase tracking-[0.3em] text-slate-600">Internal road</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
