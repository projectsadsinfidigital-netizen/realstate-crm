import { useId } from 'react';

/** Tiny trend line with a soft fill (no axes). Decorative: the number next to it carries the meaning. */
export function Sparkline({ values, color = '#2563eb', className }: { values: number[]; color?: string; className?: string }) {
  const id = useId();
  if (values.length < 2) return null;
  const w = 100;
  const h = 28;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 2 - ((v - min) / span) * (h - 4)] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1]!;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className ?? 'h-8 w-full'} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Draws itself on first show (styles.css: .ui-spark-*) */}
      <polygon className="ui-spark-fill" points={`0,${h} ${line} ${w},${h}`} fill={`url(#${id})`} />
      <polyline
        className="ui-spark-line"
        pathLength={1}
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle className="ui-spark-dot" cx={last[0]} cy={last[1]} r="2.2" fill={color} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
