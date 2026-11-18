import { useEffect, useRef, useState } from 'react';

/**
 * Counts the number inside a formatted value up from zero, keeping its format:
 * "₹2.20 L" → ₹0.00 L … ₹2.20 L, "1,250" → 0 … 1,250. Re-animates from the old value when it changes.
 * Text without a number is shown as is. No animation for people who prefer reduced motion.
 */
export function CountUp({ value, duration = 1100 }: { value: string; duration?: number }) {
  const match = /-?[\d,]*\.?\d+/.exec(value);
  const target = match ? Number(match[0].replace(/,/g, '')) : null;
  const decimals = match && match[0].includes('.') ? match[0].split('.')[1]!.length : 0;
  const grouped = !!match && match[0].includes(',');
  const [shown, setShown] = useState(0);
  const from = useRef(0);

  useEffect(() => {
    if (target === null) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(target);
      from.current = target;
      return;
    }
    const start = performance.now();
    const begin = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(begin + (target - begin) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  if (!match || target === null) return <>{value}</>;
  const num = grouped
    ? shown.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : shown.toFixed(decimals);
  return (
    <>
      {value.slice(0, match.index)}
      {num}
      {value.slice(match.index + match[0].length)}
    </>
  );
}
