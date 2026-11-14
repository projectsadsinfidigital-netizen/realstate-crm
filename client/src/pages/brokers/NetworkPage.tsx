import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Minus, Plus, Users } from 'lucide-react';
import { LEVEL_LABELS } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useApi } from '@/hooks/useApi';
import { formatINRCompact } from '@/lib/money';
import { cn } from '@/lib/format';
import type { NetworkNode } from '@/mock/services/brokers';
import { PageHeader, SegmentedControl } from '@/components/ui/Page';
import { Card, CardBody, KeyValue } from '@/components/ui/Card';
import { Badge, LevelBadge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { SearchInput } from '@/components/ui/Field';
import { EmptyState, ErrorState, PageLoader } from '@/components/ui/States';

function flatten(nodes: NetworkNode[], parent: string | null = null, out: { node: NetworkNode; parent: string | null }[] = []) {
  for (const n of nodes) {
    out.push({ node: n, parent });
    flatten(n.children, n.id, out);
  }
  return out;
}

const levelRing: Record<string, string> = { P3: 'border-t-navy-700', P2: 'border-t-violet-500', P1: 'border-t-slate-400' };

function NodeCard({ n, selected, match, onSelect, onToggle, expanded }: { n: NetworkNode; selected: boolean; match: boolean; onSelect: () => void; onToggle: () => void; expanded: boolean }) {
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cn(
          'w-[196px] rounded-xl border border-t-[3px] border-line bg-white p-3 text-left shadow-card transition hover:shadow-md',
          levelRing[n.role === 'ASSISTANT' ? 'P1' : n.level],
          selected && 'ring-2 ring-navy-600',
          match && 'bg-amber-50 ring-2 ring-amber-400',
          !n.isActive && 'opacity-60',
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-ink">{n.name}</p>
            <p className="text-[11px] text-ink-3">{n.code}</p>
          </div>
          {n.role === 'ASSISTANT' ? <Badge dot={false} className="text-[10px]">Asst.</Badge> : <LevelBadge level={n.level} />}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-1 text-[11px]">
          <span className="text-ink-3">
            Personal
            <b className="block text-[12px] text-ink tabular-nums">{formatINRCompact(n.personalSalesPaise)}</b>
          </span>
          <span className="text-ink-3">
            Team
            <b className="block text-[12px] text-ink tabular-nums">{formatINRCompact(n.teamSalesPaise)}</b>
          </span>
        </div>
        <p className="mt-2 flex items-center gap-1 text-[11px] text-ink-3">
          <Users className="size-3" aria-hidden /> {n.teamSize} downline
          {!n.isActive && <span className="ml-auto font-medium text-red-700">Inactive</span>}
        </p>
      </button>
      {n.children.length > 0 && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${n.name}'s team`}
          className="relative z-10 -mt-2.5 flex size-5 items-center justify-center rounded-full border border-line bg-white text-ink-2 shadow-sm hover:bg-navy-50"
        >
          {expanded ? <Minus className="size-3" /> : <Plus className="size-3" />}
        </button>
      )}
    </div>
  );
}

export default function NetworkPage() {
  const { session } = useAuth();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';
  const { data, error, reload } = useApi(() => api.brokers.networkTree(), []);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<NetworkNode | null>(null);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'chart' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth < 768 ? 'list' : 'chart'));
  const [zoom, setZoom] = useState(1);

  const flat = useMemo(() => (data ? flatten(data.roots) : []), [data]);
  const scroller = useRef<HTMLDivElement>(null);

  // Open with the top two levels visible so the chart fits; deeper teams expand on demand.
  const initialised = useRef(false);
  useEffect(() => {
    if (!data || initialised.current) return;
    initialised.current = true;
    const deep = new Set<string>();
    const walk = (ns: NetworkNode[], depth: number) =>
      ns.forEach((n) => {
        if (depth >= 1 && n.children.length) deep.add(n.id);
        walk(n.children, depth + 1);
      });
    walk(data.roots, 0);
    setCollapsed(deep);
  }, [data]);

  // First render: zoom out (down to 60 %) so the opening chart fits the panel.
  const tree = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !initialised.current || !tree.current || !scroller.current) return;
    fitted.current = true;
    const ratio = (scroller.current.clientWidth - 48) / tree.current.offsetWidth;
    if (ratio < 1) setZoom(Math.max(0.6, Math.floor(ratio * 10) / 10));
  }, [collapsed]);

  // Keep the top of the hierarchy in view when the chart is wider than the panel.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [collapsed, view, zoom, data]);
  const parentOf = useMemo(() => new Map(flat.map((f) => [f.node.id, f.parent])), [flat]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return new Set<string>();
    return new Set(flat.filter((f) => f.node.name.toLowerCase().includes(q) || f.node.code.toLowerCase().includes(q)).map((f) => f.node.id));
  }, [flat, search]);

  // Searching expands the path to every match.
  const isExpanded = (id: string) => {
    if (matches.size) {
      for (const m of matches) {
        let p = parentOf.get(m);
        while (p) {
          if (p === id) return true;
          p = parentOf.get(p) ?? null;
        }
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

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <PageLoader />;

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

  const renderList = (nodes: NetworkNode[], depth = 0) =>
    nodes.map((n) => (
      <div key={n.id}>
        <div className={cn('flex items-center gap-2 border-b border-line py-2 pr-3', matches.has(n.id) && 'bg-amber-50')} style={{ paddingLeft: 12 + depth * 22 }}>
          {n.children.length ? (
            <button type="button" aria-label={isExpanded(n.id) ? 'Collapse' : 'Expand'} aria-expanded={isExpanded(n.id)} onClick={() => toggle(n.id)} className="rounded p-0.5 hover:bg-slate-100">
              {isExpanded(n.id) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          ) : (
            <span className="w-5" />
          )}
          <button type="button" onClick={() => setSelected(n)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            {n.role === 'ASSISTANT' ? <Badge dot={false}>Asst.</Badge> : <LevelBadge level={n.level} />}
            <span className="truncate text-sm font-medium">{n.name}</span>
            <span className="hidden text-xs text-ink-3 sm:inline">{n.code}</span>
          </button>
          <span className="hidden text-xs text-ink-3 tabular-nums sm:inline">{formatINRCompact(n.personalSalesPaise)} / {formatINRCompact(n.teamSalesPaise)}</span>
          <span className="w-14 text-right text-xs text-ink-3">{n.teamSize} team</span>
        </div>
        {n.children.length > 0 && isExpanded(n.id) && renderList(n.children, depth + 1)}
      </div>
    ));

  const totalMembers = flat.length;
  return (
    <>
      <PageHeader
        title={isAdmin ? 'Broker Network' : 'My Team'}
        subtitle={isAdmin ? `${totalMembers} members across the referral hierarchy.` : 'Your downline and its performance. Contact details of team members are not shown.'}
        crumbs={[{ label: 'People' }, { label: isAdmin ? 'Broker Network' : 'My Team' }]}
        actions={
          <>
            <SearchInput value={search} onChange={setSearch} placeholder="Find by name or ID" className="w-60" label="Find broker" />
            <SegmentedControl label="View" value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart' }, { value: 'list', label: 'List' }]} />
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Card className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
              <span className="flex items-center gap-1.5"><span className="h-1 w-4 rounded bg-navy-700" />P3 Team Leader</span>
              <span className="flex items-center gap-1.5"><span className="h-1 w-4 rounded bg-violet-500" />P2 Senior Broker</span>
              <span className="flex items-center gap-1.5"><span className="h-1 w-4 rounded bg-slate-400" />P1 Broker / Assistant</span>
              {matches.size > 0 && <span className="font-medium text-amber-700">{matches.size} match{matches.size > 1 ? 'es' : ''}</span>}
            </div>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" icon={<ChevronsUpDown className="size-3.5" />} onClick={() => setCollapsed(new Set())}>
                Expand all
              </Button>
              <Button size="sm" variant="ghost" icon={<ChevronsDownUp className="size-3.5" />} onClick={() => setCollapsed(new Set(flat.filter((f) => f.node.children.length).map((f) => f.node.id)))}>
                Collapse all
              </Button>
              {view === 'chart' && (
                <>
                  <Button size="sm" variant="ghost" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>−</Button>
                  <span className="w-10 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
                  <Button size="sm" variant="ghost" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(1.3, z + 0.1))}>+</Button>
                </>
              )}
            </div>
          </div>
          {flat.length === 0 ? (
            <EmptyState title="No team members yet" description="Share your referral code to build your team." />
          ) : view === 'chart' ? (
            <div ref={scroller} className="overflow-auto bg-[radial-gradient(#e4e8ee_1px,transparent_1px)] [background-size:16px_16px] p-6" style={{ maxHeight: '72vh' }}>
              <div ref={tree} className="org-tree mx-auto w-max origin-top" style={{ transform: `scale(${zoom})` }}>
                {isAdmin ? (
                  <ul>
                    <li>
                      <div className="flex w-[220px] items-center gap-3 rounded-xl bg-navy-900 p-3 text-white shadow-card">
                        <Building2 className="size-5 text-emerald-400" aria-hidden />
                        <div>
                          <p className="text-[13px] font-semibold">{data.rootLabel}</p>
                          <p className="text-[11px] text-navy-200">Super Admin · {totalMembers} members</p>
                        </div>
                      </div>
                      {renderChart(data.roots)}
                    </li>
                  </ul>
                ) : (
                  renderChart(data.roots)
                )}
              </div>
            </div>
          ) : (
            <div className="max-h-[72vh] overflow-y-auto">{renderList(data.roots)}</div>
          )}
        </Card>

        <Card className="h-fit xl:sticky xl:top-20">
          {selected ? (
            <CardBody>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-base font-semibold">{selected.name}</p>
                  <p className="text-xs text-ink-3">{selected.code}</p>
                </div>
                {selected.role === 'ASSISTANT' ? <Badge dot={false}>Assistant</Badge> : <LevelBadge level={selected.level} />}
              </div>
              <div className="mt-4">
                <KeyValue
                  cols={2}
                  items={[
                    { label: 'Level', value: selected.role === 'ASSISTANT' ? 'Assistant' : LEVEL_LABELS[selected.level] },
                    { label: 'Status', value: selected.isActive ? 'Active' : 'Inactive' },
                    { label: 'Personal sales', value: formatINRCompact(selected.personalSalesPaise) },
                    { label: 'Team sales', value: formatINRCompact(selected.teamSalesPaise) },
                    { label: 'Downline members', value: selected.teamSize },
                    { label: 'Direct members', value: selected.children.length },
                    ...(selected.commissionEarnedPaise !== undefined ? [{ label: 'Commission earned', value: formatINRCompact(selected.commissionEarnedPaise) }] : []),
                    { label: 'Next level', value: selected.nextLevel ?? '—' },
                  ]}
                />
              </div>
              {selected.children.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-xs font-semibold text-ink-3 uppercase">Direct downline</p>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {selected.children.map((c) => (
                      <li key={c.id}>
                        <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setSelected(c)}>
                          <span className="truncate">{c.name}</span>
                          <span className="flex items-center gap-2 text-xs text-ink-3">
                            {formatINRCompact(c.personalSalesPaise)} {c.role === 'ASSISTANT' ? <Badge dot={false}>Asst.</Badge> : <LevelBadge level={c.level} />}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {isAdmin && (
                <ButtonLink to={`/brokers/${selected.id}`} className="mt-5 w-full">
                  View full profile
                </ButtonLink>
              )}
              {!isAdmin && selected.id === session?.broker?.id && (
                <ButtonLink to={`/brokers/${selected.id}`} className="mt-5 w-full">
                  My profile
                </ButtonLink>
              )}
            </CardBody>
          ) : (
            <EmptyState title="Select a member" description="Click a card to see team performance and downline." />
          )}
          {!isAdmin && (
            <p className="border-t border-line px-5 py-3 text-xs text-ink-3">
              Need a change in your team? Contact your administrator. <Link to="/promotions" className="text-navy-700 hover:underline">Promotion progress</Link>
            </p>
          )}
        </Card>
      </div>
    </>
  );
}
