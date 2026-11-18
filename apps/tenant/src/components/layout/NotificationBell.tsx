import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import type { NotificationDto } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatDateTime, cn } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

/** In-app notifications (own only). Polls every minute. */
export function NotificationBell() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<{ data: NotificationDto[]; unread: number }>('/notifications'),
    refetchInterval: 60_000,
  });
  const read = useCrudMutation((id: string) => api.patch(`/notifications/${id}/read`, {}), { invalidate: [['notifications']] });
  const readAll = useCrudMutation(() => api.post('/notifications/read-all', {}), { invalidate: [['notifications']] });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const unread = q.data?.unread ?? 0;
  return (
    <div className="relative" ref={box}>
      <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`} onClick={() => setOpen((o) => !o)}>
        <Bell />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[0.65rem] font-semibold text-white">{unread > 9 ? '9+' : unread}</span>
        )}
      </Button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-96 max-w-[90vw] rounded-lg border border-border bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <Button size="sm" variant="ghost" onClick={() => readAll.mutate(undefined)}>
                <CheckCheck /> Mark all read
              </Button>
            )}
          </div>
          <div className="max-h-[60vh] divide-y divide-border overflow-y-auto">
            {(q.data?.data ?? []).map((n) => (
              <button
                key={n.id}
                type="button"
                className={cn('block w-full px-4 py-3 text-left text-sm hover:bg-muted/50', !n.readAt && 'bg-blue-50/60')}
                onClick={() => {
                  if (!n.readAt) read.mutate(n.id);
                  if (n.link) {
                    setOpen(false);
                    navigate(n.link);
                  }
                }}
              >
                <p className="flex items-center gap-2 font-medium">
                  {!n.readAt && <span className="size-1.5 rounded-full bg-primary" />}
                  {n.title}
                </p>
                <p className="text-muted-foreground">{n.message}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</p>
              </button>
            ))}
            {q.data && q.data.data.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted-foreground">You are all caught up.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
