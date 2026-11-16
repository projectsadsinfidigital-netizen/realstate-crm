/**
 * Exact money helpers using integer paise (BigInt) – no floating point.
 * Used by the API for authoritative amounts and by the web app for display.
 */

/** "15999.5" → 1599950n. Accepts up to 2 decimals. */
export function toPaise(amount: string | number): bigint {
  const s = typeof amount === 'number' ? amount.toFixed(2) : amount.trim();
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error(`Invalid amount: ${amount}`);
  const paise = BigInt(m[2]!) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] ? -paise : paise;
}

/** 1599950n → "15999.50" */
export function fromPaise(paise: bigint): string {
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  return `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** Round half-up of numerator/denominator (both positive). */
function divRound(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d);
}

export interface GstBreakdown {
  /** taxable value */
  amount: string;
  taxAmount: string;
  totalAmount: string;
}

/**
 * GST on a price. `ratePercent` like "18" or "18.00".
 *  - exclusive: price is the taxable value, tax is added on top
 *  - inclusive: price already contains tax; it is split into taxable value + tax
 */
export function gstBreakdown(price: string, ratePercent: string, inclusive: boolean): GstBreakdown {
  const p = toPaise(price);
  const rateBp = toPaise(ratePercent); // percent × 100 (basis points)
  if (rateBp === 0n) return { amount: fromPaise(p), taxAmount: '0.00', totalAmount: fromPaise(p) };
  if (!inclusive) {
    const tax = divRound(p * rateBp, 10_000n);
    return { amount: fromPaise(p), taxAmount: fromPaise(tax), totalAmount: fromPaise(p + tax) };
  }
  const base = divRound(p * 10_000n, 10_000n + rateBp);
  return { amount: fromPaise(base), taxAmount: fromPaise(p - base), totalAmount: fromPaise(p) };
}

/** Savings of paying annually vs 12 monthly payments. */
export function annualSavings(monthly: string, annual: string): string {
  return fromPaise(toPaise(monthly) * 12n - toPaise(annual));
}

/** ₹ formatting with Indian grouping (1,59,990.00). */
export function formatINR(amount: string | number, opts: { decimals?: boolean } = {}): string {
  const n = typeof amount === 'number' ? amount : Number(amount);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: opts.decimals === false ? 0 : 2,
    maximumFractionDigits: opts.decimals === false ? 0 : 2,
  }).format(n);
}

/** Square feet per unit. SQM uses the exact international definition (1 ft = 0.3048 m). */
export const SQFT_PER_UNIT = {
  SQFT: '1',
  SQYD: '9',
  SQM: '10.763910416709722',
  ACRE: '43560',
} as const;
