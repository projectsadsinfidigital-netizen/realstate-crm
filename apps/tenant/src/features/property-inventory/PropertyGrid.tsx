import { Link } from 'react-router-dom';
import { ClipboardPlus, Compass, LayoutGrid, List, Map } from 'lucide-react';
import { humanize, type PropertyDto, type PropertyStatus } from '@rems/shared-types';
import { StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { areaLabel, compactINR, formatINR } from '@rems/utils/format';
import { cn } from '@rems/ui/lib/utils';

export type InventoryView = 'table' | 'grid';

const VIEW_KEY = 'inventory.view';
export function savedView(): InventoryView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'table';
  } catch {
    return 'table';
  }
}
export function saveView(v: InventoryView) {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* private mode – the choice just isn't remembered */
  }
}

/** Table / Grid switch. */
export function ViewToggle({ value, onChange }: { value: InventoryView; onChange: (v: InventoryView) => void }) {
  const item = (v: InventoryView, Icon: typeof List, label: string) => (
    <button
      type="button"
      onClick={() => onChange(v)}
      aria-pressed={value === v}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors',
        value === v ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:text-slate-800',
      )}
    >
      <Icon className="size-3.5" /> {label}
    </button>
  );
  return (
    <div className="inline-flex rounded-md bg-slate-100 p-0.5" role="group" aria-label="View">
      {item('table', List, 'Table')}
      {item('grid', LayoutGrid, 'Grid')}
    </div>
  );
}

// Status colours for the card header (each card also shows the status label).
const HEAD: Record<PropertyStatus, { bg: string; edge: string; text: string }> = {
  AVAILABLE: {
    bg: 'from-emerald-50 to-white',
    edge: 'bg-emerald-500',
    text: 'text-emerald-700',
  },
  RESERVED: {
    bg: 'from-amber-50 to-white',
    edge: 'bg-amber-500',
    text: 'text-amber-700',
  },
  BOOKED: {
    bg: 'from-blue-50 to-white',
    edge: 'bg-blue-600',
    text: 'text-blue-700',
  },
  SOLD: {
    bg: 'from-violet-50 to-white',
    edge: 'bg-violet-600',
    text: 'text-violet-700',
  },
  BLOCKED: {
    bg: 'from-slate-100 to-white',
    edge: 'bg-slate-400',
    text: 'text-slate-600',
  },
  CANCELLED: {
    bg: 'from-red-50 to-white',
    edge: 'bg-red-400',
    text: 'text-red-700',
  },
};

/** Big number shown in the card header: plot / unit number, else the code. */
const mark = (p: PropertyDto) => p.plotNumber ?? p.unitNumber ?? p.propertyCode;

function where(p: PropertyDto) {
  if (p.plotNumber) return `Plot ${p.plotNumber}`;
  if (p.unitNumber)
    return `Unit ${p.unitNumber}${p.floorNumber !== null && p.floorNumber !== undefined ? ` · Floor ${p.floorNumber}` : ''}${p.block ? ` · ${p.block}` : ''}`;
  return humanize(p.propertyType);
}

/** Card view of the property list. */
export function PropertyGrid({ items }: { items: PropertyDto[] }) {
  const { can, me } = useAuth();
  const canBook = can('bookings:manage') && me?.subscription?.access !== 'READ_ONLY';
  return (
    <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {items.map((p) => (
        <div
          key={p.id}
          className="group flex flex-col overflow-hidden rounded-lg border border-border bg-white shadow-card transition-shadow hover:shadow-lift"
        >
          <div className={cn('h-1', HEAD[p.status].edge)} />
          <Link to={`/inventory/${p.id}`} className="flex flex-1 flex-col">
            <div className={cn('flex items-start justify-between gap-2 bg-gradient-to-b px-4 pb-3 pt-3.5', HEAD[p.status].bg)}>
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={cn(
                    'flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-white px-2 text-lg font-bold tracking-tight shadow-sm ring-1 ring-black/5',
                    HEAD[p.status].text,
                  )}
                >
                  {mark(p).length > 5 ? mark(p).slice(0, 5) : mark(p)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[0.95rem] font-semibold text-slate-900 group-hover:text-primary">{p.propertyCode}</p>
                  <p className="truncate text-xs text-slate-600">{where(p)}</p>
                </div>
              </div>
              <StatusBadge status={p.status} />
            </div>
            <div className="flex-1 px-4 pb-3">
              <p className="mt-2 truncate text-sm text-slate-600">
                {p.projectName}
                {p.layoutName && <span className="text-slate-400"> · {p.layoutName}</span>}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-md bg-slate-50 px-3 py-2 text-xs">
                <div>
                  <p className="text-slate-600">Area</p>
                  <p className="tabular font-medium text-slate-800">
                    {Number(p.area).toLocaleString('en-IN')} {areaLabel[p.areaUnit]}
                  </p>
                </div>
                <div>
                  <p className="text-slate-600">Rate</p>
                  <p className="tabular font-medium text-slate-800">
                    {formatINR(p.ratePerUnit, { decimals: false })}/{areaLabel[p.rateUnit]}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-end justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-600">Total price</p>
                  <p className="tabular text-lg font-semibold tracking-tight text-slate-900" title={formatINR(p.totalPrice)}>
                    {compactINR(p.totalPrice)}
                  </p>
                </div>
                <div className="text-right text-xs text-slate-600">
                  {humanize(p.propertyType)}
                  {p.facing && (
                    <span className="flex items-center justify-end gap-1">
                      <Compass className="size-3" /> {p.facing}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </Link>
          {(p.layoutId || (canBook && p.status === 'AVAILABLE')) && (
            <div className="flex gap-2 border-t border-border bg-slate-50/60 px-4 py-2.5">
              {canBook && p.status === 'AVAILABLE' && (
                <Link to={`/bookings/new?propertyId=${p.id}`} className="flex-1">
                  <Button size="sm" className="w-full">
                    <ClipboardPlus /> Book
                  </Button>
                </Link>
              )}
              {p.layoutId && (
                <Link to={`/layouts/${p.layoutId}/grid`} className={canBook && p.status === 'AVAILABLE' ? '' : 'flex-1'}>
                  <Button size="sm" variant="outline" className="w-full" title="See it on the layout's plot map">
                    <Map /> Plot map
                  </Button>
                </Link>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
