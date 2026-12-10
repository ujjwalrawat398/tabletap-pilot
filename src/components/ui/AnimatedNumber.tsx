'use client';

import * as React from 'react';
import { money } from '@/lib/utils';

/**
 * Value-change animation (UX animation principle 5): a number counts from
 * its old value to its new one in ~250ms ease-out instead of jumping.
 * Used for bill totals and cart totals — money is never scaled or bounced.
 * Honors prefers-reduced-motion (jumps straight to the new value).
 */
export function AnimatedNumber({
  value,
  format = (v: number) => money(v),
  duration = 250,
  className,
}: {
  value: number;
  format?: (v: number) => string;
  duration?: number;
  className?: string;
}) {
  const [display, setDisplay] = React.useState(value);
  const prevRef = React.useRef(value);

  React.useEffect(() => {
    const from = prevRef.current;
    const to = value;
    prevRef.current = value;
    if (from === to) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(to);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3); // ease-out
      setDisplay(from + (to - from) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <span className={className}>{format(display)}</span>;
}
