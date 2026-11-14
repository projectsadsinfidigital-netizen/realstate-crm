import { useMemo } from 'react';
import { humanize, PLOT_STATUSES } from '@estatepro/shared';
import { formatINRCompact } from '@/lib/money';
import { cn } from '@/lib/format';
import { CHART, Legend } from '@/components/charts';

export interface LayoutPlot {
  id: string;
  plotNumber: string;
  areaSqFt: number;
  totalPricePaise: number;
  status: string;
  layoutRow: number;
  layoutCol: number;
}

const tile: Record<string, string> = {
  AVAILABLE: 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-500',
  BOOKED: 'border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-500',
  SOLD: 'border-blue-300 bg-blue-50 text-blue-900 hover:border-blue-500',
  BLOCKED: 'border-red-300 bg-[repeating-linear-gradient(135deg,#fef2f2_0_6px,#fee2e2_6px_12px)] text-red-900 hover:border-red-500',
};

/** Site-plan style grid. Every two rows are separated by an internal road. */
export function PlotLayout({ plots, selectedId, onSelect, cols }: { plots: LayoutPlot[]; selectedId?: string; onSelect: (p: LayoutPlot) => void; cols: number }) {
  const rows = useMemo(() => {
    const byRow = new Map<number, LayoutPlot[]>();
    for (const p of plots) byRow.set(p.layoutRow, [...(byRow.get(p.layoutRow) ?? []), p]);
    return [...byRow.entries()].sort((a, b) => a[0] - b[0]).map(([r, ps]) => ({ r, ps: ps.sort((a, b) => a.layoutCol - b.layoutCol) }));
  }, [plots]);
  const counts = PLOT_STATUSES.map((s) => ({ label: humanize(s), color: CHART.status[s]!, value: plots.filter((p) => p.status === s).length }));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Legend items={counts} />
        <span className="text-xs text-ink-3">Select a plot to see details and actions</span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-[#f7f8f4] p-4">
        <div className="min-w-[640px] space-y-2">
          <div className="flex h-6 items-center justify-center rounded bg-slate-300/60 text-[10px] font-semibold tracking-[0.3em] text-slate-600 uppercase">Main approach road · 40 ft</div>
          {rows.map(({ r, ps }) => (
            <div key={r}>
              <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {Array.from({ length: cols }).map((_, c) => {
                  const p = ps.find((x) => x.layoutCol === c);
                  if (!p) return <div key={c} className="rounded-md border border-dashed border-slate-300" aria-hidden />;
                  const sel = p.id === selectedId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelect(p)}
                      aria-pressed={sel}
                      aria-label={`Plot ${p.plotNumber}, ${humanize(p.status)}, ${p.areaSqFt} square feet`}
                      className={cn(
                        'flex h-16 flex-col items-start justify-between rounded-md border-2 px-2 py-1.5 text-left transition',
                        tile[p.status],
                        sel && 'ring-3 ring-navy-600 ring-offset-1',
                      )}
                    >
                      <span className="text-xs font-bold">{p.plotNumber}</span>
                      <span className="text-[10px] leading-tight opacity-80">
                        {p.areaSqFt} sq ft
                        <br />
                        {formatINRCompact(p.totalPricePaise)}
                      </span>
                    </button>
                  );
                })}
              </div>
              {r % 2 === 1 && r !== rows[rows.length - 1]?.r && (
                <div className="mt-2 flex h-5 items-center justify-center rounded bg-slate-300/50 text-[9px] font-semibold tracking-[0.3em] text-slate-500 uppercase">Internal road · 30 ft</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
