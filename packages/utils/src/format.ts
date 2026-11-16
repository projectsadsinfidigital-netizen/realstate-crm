import { formatINR, humanize } from '@rems/shared-types';

export { formatINR, humanize };

/** ₹1.23 Cr / ₹45.6 L / ₹9,999 – compact Indian notation for dashboards. */
export function compactINR(value: string | number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return formatINR(n, { decimals: false });
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export const areaLabel: Record<string, string> = { SQFT: 'sq ft', SQM: 'sq m', SQYD: 'sq yd', ACRE: 'acre' };
