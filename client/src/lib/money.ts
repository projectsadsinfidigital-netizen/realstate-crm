/**
 * Money is held as integer paise (1 ₹ = 100 paise) – never floating point.
 * Percentages are held as integer "pct units" (1 unit = 0.0001 %), so 2.5 % = 25_000.
 * Multiplications go through BigInt to stay exact for large amounts.
 */
export type Paise = number;

export const PCT_SCALE = 10_000; // units per 1 %

/** Parse a validated decimal string ("1250000.50") into integer paise without floats. */
export function toPaise(value: string | number): Paise {
  const s = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid amount: ${s}`);
  const neg = s.startsWith('-');
  const [int, frac = ''] = s.replace('-', '').split('.');
  const p = Number(int) * 100 + Number(frac.padEnd(2, '0'));
  return neg ? -p : p;
}

/** Integer paise → decimal string for inputs ("1250000.50"). */
export function paiseToInput(p: Paise): string {
  const neg = p < 0;
  const abs = Math.abs(p);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return (neg ? '-' : '') + s.replace(/\.00$/, '');
}

export function toPctUnits(value: string | number): number {
  const s = String(value).trim();
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(s)) throw new Error(`Invalid percentage: ${s}`);
  const [int, frac = ''] = s.split('.');
  return Number(int) * PCT_SCALE + Number(frac.padEnd(4, '0'));
}

export function pctUnitsToString(u: number): string {
  const int = Math.floor(u / PCT_SCALE);
  const frac = String(u % PCT_SCALE).padStart(4, '0').replace(/0+$/, '');
  return frac ? `${int}.${frac}` : String(int);
}

/** amount × pct, rounded half-up to the nearest paisa, using exact integer arithmetic. */
export function applyPct(amount: Paise, pctUnits: number): Paise {
  const neg = amount < 0;
  const num = BigInt(Math.abs(amount)) * BigInt(pctUnits);
  const den = BigInt(100 * PCT_SCALE);
  const q = num / den;
  const r = num % den;
  const rounded = r * 2n >= den ? q + 1n : q;
  const n = Number(rounded);
  return neg ? -n : n;
}

/** area (sq ft, up to 2 dp) × rate (paise per sq ft) → paise, rounded half-up. */
export function multiplyArea(areaSqFt: number, ratePaise: Paise): Paise {
  const areaHundredths = BigInt(Math.round(areaSqFt * 100));
  const num = areaHundredths * BigInt(ratePaise);
  const q = num / 100n;
  const r = num % 100n;
  return Number(r * 2n >= 100n ? q + 1n : q);
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatINR(p: Paise, opts: { exact?: boolean } = {}): string {
  // Whole rupees print without decimals; anything with paise always shows two decimals.
  return (opts.exact || p % 100 !== 0 ? inr2 : inr).format(p / 100);
}

/** Compact Indian notation: ₹4.2 Cr, ₹18.5 L, ₹42.3 K */
export function formatINRCompact(p: Paise): string {
  const r = p / 100;
  const abs = Math.abs(r);
  const sign = r < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)} Cr`;
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)} L`;
  if (abs >= 1e3) return `${sign}₹${trim(abs / 1e3)} K`;
  return `${sign}₹${trim(abs)}`;
}
function trim(n: number) {
  return n.toFixed(2).replace(/\.?0+$/, '');
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n);
}
