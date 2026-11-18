import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Building2 } from 'lucide-react';
import { cn } from '../../lib/utils';

/** Logo tile used in the sidebar, sign-in page and website header. */
export function BrandMark({ icon: Icon = Building2, size = 'md', className }: { icon?: LucideIcon; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const box = { sm: 'size-8 rounded-md', md: 'size-9 rounded-lg', lg: 'size-11 rounded-lg' }[size];
  const glyph = { sm: 'size-4', md: 'size-[18px]', lg: 'size-5' }[size];
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-sm shadow-blue-900/20', box, className)}>
      <Icon className={glyph} />
    </span>
  );
}

// Soft, readable colour pairs for initials avatars (background + text).
const AVATAR_TONES = [
  'bg-blue-100 text-blue-700',
  'bg-emerald-100 text-emerald-700',
  'bg-amber-100 text-amber-800',
  'bg-violet-100 text-violet-700',
  'bg-rose-100 text-rose-700',
  'bg-cyan-100 text-cyan-800',
  'bg-orange-100 text-orange-800',
  'bg-teal-100 text-teal-700',
];

function toneFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length]!;
}

/** Initials avatar. `colorful` gives each name its own stable colour (customer lists). */
export function Avatar({ name, className, colorful }: { name: string; className?: string; colorful?: boolean }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
        colorful ? toneFor(name) : 'bg-slate-200 text-slate-700',
        className,
      )}
    >
      {initials || '?'}
    </span>
  );
}

/** Name with a coloured initials avatar – for people in tables and lists. */
export function PersonCell({ name, sub, size = 'md' }: { name: string; sub?: ReactNode; size?: 'sm' | 'md' }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={name} colorful className={size === 'sm' ? 'size-7 text-[0.65rem]' : 'size-8 text-[0.7rem]'} />
      <span className="min-w-0">
        <span className="block truncate font-medium text-slate-900">{name}</span>
        {sub && <span className="block truncate text-xs text-slate-600">{sub}</span>}
      </span>
    </span>
  );
}
