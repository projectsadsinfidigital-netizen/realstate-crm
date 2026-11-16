import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { humanize, type HistoryEntryDto } from '@rems/shared-types';
import { Card, CardHeader, CardTitle } from '@rems/ui/components/ui/primitives';
import { formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { EmptyState, ErrorState, LoadingSkeleton } from './index';

function describe(meta: unknown) {
  if (!meta || typeof meta !== 'object') return null;
  const entries = Object.entries(meta as Record<string, unknown>);
  if (!entries.length) return null;
  return entries
    .slice(0, 6)
    .map(([k, v]) => {
      if (v && typeof v === 'object' && 'from' in v && 'to' in v) {
        const d = v as { from: unknown; to: unknown };
        return `${k}: ${String(d.from ?? '—')} → ${String(d.to ?? '—')}`;
      }
      return `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
    })
    .join(' · ');
}

/** Change history of a record, from the audit log. */
export function HistoryPanel({ path }: { path: string }) {
  const q = useQuery({ queryKey: ['history', path], queryFn: () => api.get<{ data: HistoryEntryDto[] }>(path) });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <History className="size-4" /> History
        </CardTitle>
      </CardHeader>
      {q.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : q.data!.data.length === 0 ? (
        <EmptyState title="No history yet" />
      ) : (
        <ol className="divide-y divide-border">
          {q.data!.data.map((h) => (
            <li key={h.id} className="px-5 py-3 text-sm">
              <div className="flex justify-between gap-4">
                <span className="font-medium">{humanize(h.action)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(h.createdAt)}</span>
              </div>
              <p className="text-xs text-muted-foreground">{h.actorEmail ?? 'System'}</p>
              {describe(h.metadata) && <p className="mt-1 break-words text-xs text-slate-600">{describe(h.metadata)}</p>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
