import { useMemo } from 'react';
import { humanize, type LayoutGridDto } from '@rems/shared-types';
import { cn } from '@rems/ui/lib/utils';

export type GridPlot = LayoutGridDto['plots'][number];

// Same status colours as the building (tower) view.
const TILE: Record<string, string> = {
  AVAILABLE: 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-500',
  RESERVED: 'border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-500',
  BOOKED: 'border-blue-300 bg-blue-50 text-blue-900 hover:border-blue-500',
  SOLD: 'border-slate-700 bg-slate-700 text-white hover:border-slate-900',
  BLOCKED: 'border-slate-300 bg-[repeating-linear-gradient(135deg,#f8fafc_0_6px,#e2e8f0_6px_12px)] text-slate-700 hover:border-slate-500',
};
const DOT: Record<string, string> = {
  AVAILABLE: 'bg-emerald-500',
  RESERVED: 'bg-amber-500',
  BOOKED: 'bg-blue-500',
  SOLD: 'bg-slate-700',
  BLOCKED: 'bg-slate-400',
};
const AREA_SHORT: Record<string, string> = { SQFT: 'ft²', SQM: 'm²', SQYD: 'yd²', ACRE: 'ac' };
/** Short price for small tiles: ₹37.5 L, ₹1.25 Cr, ₹85K (full price is shown when the plot is selected). */
const tilePrice = (v: string) => {
  const n = Number(v);
  const trim = (x: number, d: number) => String(Number(x.toFixed(d)));
  if (n >= 1e7) return `₹${trim(n / 1e7, 2)} Cr`;
  if (n >= 1e5) return `₹${trim(n / 1e5, 1)} L`;
  if (n >= 1e3) return `₹${trim(n / 1e3, 0)}K`;
  return `₹${trim(n, 0)}`;
};
/** "North-East" → "NE", "east" → "E"; anything else is shortened to 3 letters. */
const facingShort = (f: string) => {
  const words = f.trim().split(/[\s-]+/).filter(Boolean);
  return words.every((w) => /^(north|south|east|west)$/i.test(w)) ? words.map((w) => w[0]!.toUpperCase()).join('') : f.slice(0, 3);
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
      {/* Padding sits inside the scroll area so wide layouts keep their right margin when scrolled. */}
      <div className="overflow-x-auto rounded-xl border border-border bg-[#f7f8f4]">
        <div className="space-y-2 p-4" style={{ minWidth: Math.max(480, cols * 66 + 32) }}>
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
                        className="h-[4.25rem] rounded-md border border-dashed border-slate-400 text-[0.7rem] text-slate-400 hover:border-primary hover:bg-blue-50 hover:text-primary"
                      >
                        {r + 1}·{c + 1}
                      </button>
                    ) : (
                      // Open ground: kept as space so the plan keeps its shape, but not drawn as a missing plot.
                      <div key={c} className="h-[4.25rem]" aria-hidden />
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
                        'relative flex h-[4.25rem] min-w-0 flex-col justify-between overflow-hidden rounded-md border-2 px-1.5 py-1.5 text-left transition',
                        TILE[p.status] ?? TILE.BLOCKED,
                        sel && 'ring-3 ring-primary ring-offset-1',
                        !can && 'cursor-not-allowed opacity-60',
                        editing && !p.placed && 'border-dashed',
                      )}
                    >
                      <span className="flex w-full items-baseline justify-between gap-1">
                        <span className="truncate text-sm font-bold leading-none">{p.plotNumber ?? p.propertyCode}</span>
                        {p.facing && (
                          <span className="shrink-0 text-[0.62rem] font-semibold opacity-70" title={`${p.facing} facing`}>
                            {facingShort(p.facing)}
                          </span>
                        )}
                      </span>
                      <span className="w-full truncate text-[0.66rem] leading-tight opacity-80">
                        {Number(p.area).toLocaleString('en-IN', { maximumFractionDigits: 2 })} {AREA_SHORT[p.areaUnit] ?? p.areaUnit.toLowerCase()}
                      </span>
                      <span className="w-full whitespace-nowrap text-[0.72rem] font-semibold leading-tight">{tilePrice(p.totalPrice)}</span>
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
