import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/format';
import { EmptyState, Skeleton } from './States';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  empty,
  onRowClick,
  sort,
  onSort,
  selectable,
  selected,
  onToggle,
  onToggleAll,
  isSelectable,
  footer,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (r: T) => string;
  loading?: boolean;
  empty?: ReactNode;
  onRowClick?: (r: T) => void;
  sort?: { by: string; dir: 'asc' | 'desc' };
  onSort?: (key: string) => void;
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  onToggleAll?: (ids: string[], on: boolean) => void;
  isSelectable?: (r: T) => boolean;
  footer?: ReactNode;
}) {
  const selectableRows = (rows ?? []).filter((r) => !isSelectable || isSelectable(r));
  const allOn = selectableRows.length > 0 && selectableRows.every((r) => selected?.has(rowKey(r)));
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-full border-separate border-spacing-0">
        <thead className="bg-slate-50/80">
          <tr>
            {selectable && (
              <th className="th w-10 border-b border-line">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  className="size-4 rounded accent-navy-700"
                  checked={allOn}
                  disabled={!selectableRows.length}
                  onChange={(e) => onToggleAll?.(selectableRows.map(rowKey), e.target.checked)}
                />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn('th border-b border-line', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>
                {c.sortable && onSort ? (
                  <button type="button" onClick={() => onSort(c.key)} className={cn('inline-flex items-center gap-1 uppercase hover:text-ink', c.align === 'right' && 'flex-row-reverse')}>
                    {c.header}
                    {sort?.by === c.key ? (
                      sort.dir === 'asc' ? <ArrowUp className="size-3" aria-label="sorted ascending" /> : <ArrowDown className="size-3" aria-label="sorted descending" />
                    ) : (
                      <ArrowUpDown className="size-3 opacity-40" aria-hidden />
                    )}
                  </button>
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows
            ? Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>
                  {selectable && <td className="td border-b border-line" />}
                  {columns.map((c) => (
                    <td key={c.key} className="td border-b border-line">
                      <Skeleton className="h-4 w-full max-w-32" />
                    </td>
                  ))}
                </tr>
              ))
            : rows?.map((r) => {
                const id = rowKey(r);
                const canSelect = !isSelectable || isSelectable(r);
                return (
                  <tr
                    key={id}
                    onClick={onRowClick ? () => onRowClick(r) : undefined}
                    className={cn('group transition-colors', onRowClick && 'cursor-pointer hover:bg-navy-50/50', selected?.has(id) && 'bg-navy-50/70')}
                  >
                    {selectable && (
                      <td className="td border-b border-line" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${id}`}
                          className="size-4 rounded accent-navy-700"
                          disabled={!canSelect}
                          checked={!!selected?.has(id)}
                          onChange={() => onToggle?.(id)}
                        />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.key} className={cn('td border-b border-line', c.align === 'right' && 'text-right tabular-nums', c.align === 'center' && 'text-center', c.className)}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                );
              })}
        </tbody>
        {footer}
      </table>
      {!loading && rows && rows.length === 0 && <div className="py-6">{empty ?? <EmptyState title="No records found" description="Try changing the filters or search term." />}</div>}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-ink-3">
      <span>
        Showing <b className="text-ink">{from}</b>–<b className="text-ink">{to}</b> of <b className="text-ink">{total}</b>
      </span>
      <div className="flex items-center gap-1">
        <button type="button" className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-white disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
          <ChevronLeft className="size-4" />
        </button>
        <span className="px-2 text-ink-2">
          Page {page} of {pages}
        </span>
        <button type="button" className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-white disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
}
