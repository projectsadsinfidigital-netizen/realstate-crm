import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Minus, Plus, Users } from 'lucide-react';
import type { NetworkNode } from '@rems/shared-types';
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, SearchBar } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent } from '@rems/ui/components/ui/primitives';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { compactINR } from '@rems/utils/format';
import { cn } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { LevelBadge } from './BrokersPage';

function flatten(nodes: NetworkNode[], parent: string | null = null, out: { node: NetworkNode; parent: string | null }[] = []) {
  for (const n of nodes) {
    out.push({ node: n, parent });
    flatten(n.children, n.id, out);
  }
  return out;
}

const levelTop: Record<string, string> = { P3: 'border-t-slate-900', P2: 'border-t-violet-500', P1: 'border-t-slate-400' };

function NodeCard({ n, selected, match, onSelect, onToggle, expanded }: { n: NetworkNode; selected: boolean; match: boolean; onSelect: () => void; onToggle: () => void; expanded: boolean }) {
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cn(
          'w-[196px] rounded-xl border border-t-[3px] border-border bg-white p-3 text-left shadow-sm transition hover:shadow-md',
          levelTop[n.levelCode] ?? 'border-t-slate-400',
          selected && 'ring-2 ring-primary',
          match && 'bg-amber-50 ring-2 ring-amber-400',
          n.status !== 'ACTIVE' && 'opacity-60',
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[0.82rem] font-semibold">{n.fullName}</p>
            <p className="text-[0.7rem] text-muted-foreground">{n.brokerCode}</p>
          </div>
          <LevelBadge code={n.levelCode} />
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-1 text-[0.7rem] text-muted-foreground">
          <span>
            Personal
            <b className="block text-xs text-foreground tabular-nums">{compactINR(n.personalCollected)}</b>
          </span>
          <span>
            Team
            <b className="block text-xs text-foreground tabular-nums">{compactINR(n.teamCollected)}</b>
          </span>
        </div>
        <p className="mt-2 flex items-center gap-1 text-[0.7rem] text-muted-foreground">
          <Users className="size-3" aria-hidden /> {n.teamSize} downline
          {n.status !== 'ACTIVE' && <span className="ml-auto font-medium text-red-700">Inactive</span>}
        </p>
      </button>
      {n.children.length > 0 && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${n.fullName}'s team`}
          className="relative z-10 -mt-2.5 flex size-5 items-center justify-center rounded-full border border-border bg-white shadow-sm hover:bg-blue-50"
        >
          {expanded ? <Minus className="size-3" /> : <Plus className="size-3" />}
        </button>
      )}
    </div>
  );
}

/** Referral hierarchy as an org chart or an indented list. Brokers see only their own subtree (server-enforced). */
export function NetworkPage() {
  const { can, me } = useAuth();
  const isBroker = can('self:broker');
  const q = useQuery({ queryKey: ['network'], queryFn: () => api.get<{ roots: NetworkNode[] }>('/brokers/network') });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<NetworkNode | null>(null);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'chart' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'list' : 'chart'));
  const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const roots = useMemo(() => q.data?.roots ?? [], [q.data]);
  const flat = useMemo(() => flatten(roots), [roots]);

  // Open with the top two levels visible; deeper teams expand on demand.
  const initialised = useRef(false);
  useEffect(() => {
    if (!q.data || initialised.current) return;
    initialised.current = true;
    const deep = new Set<string>();
    const walk = (ns: NetworkNode[], depth: number) =>
      ns.forEach((n) => {
        if (depth >= 1 && n.children.length) deep.add(n.id);
        walk(n.children, depth + 1);
      });
    walk(q.data.roots, 0);
    setCollapsed(deep);
  }, [q.data]);

  // Zoom out (down to 60 %) once so the opening chart fits the panel.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !initialised.current || !tree.current || !scroller.current) return;
    fitted.current = true;
    const ratio = (scroller.current.clientWidth - 48) / tree.current.offsetWidth;
    if (ratio < 1) setZoom(Math.max(0.6, Math.floor(ratio * 10) / 10));
  }, [collapsed]);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [collapsed, view, zoom, q.data]);

  const parentOf = useMemo(() => new Map(flat.map((f) => [f.node.id, f.parent])), [flat]);
  const matches = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (s.length < 2) return new Set<string>();
    return new Set(flat.filter((f) => f.node.fullName.toLowerCase().includes(s) || f.node.brokerCode.toLowerCase().includes(s)).map((f) => f.node.id));
  }, [flat, search]);
  const isExpanded = (id: string) => {
    for (const m of matches) {
      let p = parentOf.get(m);
      while (p) {
        if (p === id) return true;
        p = parentOf.get(p) ?? null;
      }
    }
    return !collapsed.has(id);
  };
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const renderChart = (nodes: NetworkNode[]) => (
    <ul>
      {nodes.map((n) => (
        <li key={n.id}>
          <NodeCard n={n} selected={selected?.id === n.id} match={matches.has(n.id)} onSelect={() => setSelected(n)} onToggle={() => toggle(n.id)} expanded={isExpanded(n.id)} />
          {n.children.length > 0 && isExpanded(n.id) && renderChart(n.children)}
        </li>
      ))}
    </ul>
  );
  const renderList = (nodes: NetworkNode[], depth = 0): React.ReactNode =>
    nodes.map((n) => (
      <div key={n.id}>
        <div className={cn('flex items-center gap-2 border-b border-border py-2 pr-3', matches.has(n.id) && 'bg-amber-50')} style={{ paddingLeft: 12 + depth * 22 }}>
          {n.children.length ? (
            <button type="button" aria-label={isExpanded(n.id) ? 'Collapse' : 'Expand'} aria-expanded={isExpanded(n.id)} onClick={() => toggle(n.id)} className="rounded p-0.5 hover:bg-muted">
              {isExpanded(n.id) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          ) : (
            <span className="w-5" />
          )}
          <button type="button" onClick={() => setSelected(n)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <LevelBadge code={n.levelCode} />
            <span className="truncate text-sm font-medium">{n.fullName}</span>
            <span className="hidden text-xs text-muted-foreground sm:inline">{n.brokerCode}</span>
          </button>
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
            {compactINR(n.personalCollected)} / {compactINR(n.teamCollected)}
          </span>
          <span className="w-16 text-right text-xs text-muted-foreground">{n.teamSize} team</span>
        </div>
        {n.children.length > 0 && isExpanded(n.id) && renderList(n.children, depth + 1)}
      </div>
    ));

  return (
    <>
      <PageHeader
        title={isBroker ? 'My team' : 'Broker network'}
        description={isBroker ? 'Your downline and its performance (collections on confirmed bookings).' : `${flat.length} brokers in the referral hierarchy.`}
        actions={
          <>
            <SearchBar value={search} onChange={setSearch} placeholder="Find by name or code" />
            <div className="flex rounded-md border border-border bg-white p-0.5">
              {(['chart', 'list'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setView(v)} className={cn('rounded px-3 py-1 text-sm capitalize', view === v ? 'bg-primary text-white' : 'hover:bg-muted')}>
                  {v}
                </button>
              ))}
            </div>
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <Card className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-1 w-4 rounded bg-slate-900" />
                P3
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1 w-4 rounded bg-violet-500" />
                P2
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1 w-4 rounded bg-slate-400" />
                P1
              </span>
              {matches.size > 0 && <span className="font-medium text-amber-700">{matches.size} match{matches.size > 1 ? 'es' : ''}</span>}
            </div>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" onClick={() => setCollapsed(new Set())}>
                <ChevronsUpDown /> Expand all
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCollapsed(new Set(flat.filter((f) => f.node.children.length).map((f) => f.node.id)))}>
                <ChevronsDownUp /> Collapse all
              </Button>
              {view === 'chart' && (
                <>
                  <Button size="sm" variant="ghost" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>
                    −
                  </Button>
                  <span className="w-10 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
                  <Button size="sm" variant="ghost" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(1.3, z + 0.1))}>
                    +
                  </Button>
                </>
              )}
            </div>
          </div>
          {flat.length === 0 ? (
            <EmptyState title={isBroker ? 'No team members yet' : 'No brokers yet'} description={isBroker ? 'Share your referral code to build your team.' : 'Register brokers to build the network.'} />
          ) : view === 'chart' ? (
            <div ref={scroller} className="overflow-auto bg-[radial-gradient(#e4e8ee_1px,transparent_1px)] [background-size:16px_16px] p-6" style={{ maxHeight: '72vh' }}>
              <div ref={tree} className="org-tree mx-auto w-max origin-top" style={{ transform: `scale(${zoom})` }}>
                {isBroker ? (
                  renderChart(roots)
                ) : (
                  <ul>
                    <li>
                      <div className="flex w-[220px] items-center gap-3 rounded-xl bg-slate-900 p-3 text-white shadow-sm">
                        <Building2 className="size-5 text-emerald-400" aria-hidden />
                        <div>
                          <p className="text-[0.82rem] font-semibold">{me?.company?.name}</p>
                          <p className="text-[0.7rem] text-slate-300">{flat.length} brokers</p>
                        </div>
                      </div>
                      {renderChart(roots)}
                    </li>
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <div className="max-h-[72vh] overflow-y-auto">{renderList(roots)}</div>
          )}
        </Card>
        <Card className="h-fit xl:sticky xl:top-4">
          {selected ? (
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-base font-semibold">{selected.fullName}</p>
                  <p className="text-xs text-muted-foreground">{selected.brokerCode}</p>
                </div>
                <LevelBadge code={selected.levelCode} />
              </div>
              <KV k="Status" v={selected.status === 'ACTIVE' ? 'Active' : 'Inactive'} />
              <KV k="Personal collections" v={compactINR(selected.personalCollected)} />
              <KV k="Team collections" v={compactINR(selected.teamCollected)} />
              <KV k="Downline" v={selected.teamSize} />
              <KV k="Direct members" v={selected.children.length} />
              {selected.children.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {selected.children.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-muted/50" onClick={() => setSelected(c)}>
                        <span className="truncate">{c.fullName}</span>
                        <LevelBadge code={c.levelCode} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {!isBroker && (
                <Link to={`/brokers/${selected.id}`}>
                  <Button className="mt-2 w-full" variant="outline">
                    View full profile
                  </Button>
                </Link>
              )}
            </CardContent>
          ) : (
            <EmptyState title="Select a member" description="Click a card to see performance and direct downline." />
          )}
        </Card>
      </div>
    </>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right font-medium">{v}</span>
    </div>
  );
}
