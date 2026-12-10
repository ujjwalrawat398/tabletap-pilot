'use client';

import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * One KPI card, used everywhere (Admin overview + Reports share it):
 * small grey label → large bold near-black value → small hint line.
 * Colour is used ONLY for a delta — the value itself stays near-black.
 * The northstar card is bigger and carries a sparkline.
 */
export function KpiCard({
  label,
  value,
  hint,
  definition,
  northstar = false,
  sparkline,
}: {
  label: string;
  value: string;
  hint?: string;
  /** one-line definition of what the metric means (the "ⓘ" tooltip) */
  definition?: string;
  northstar?: boolean;
  sparkline?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-border bg-card p-3 shadow-soft',
        northstar && 'ring-1 ring-primary/30',
      )}
    >
      <p className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
        {label}
        {definition && (
          <span title={definition} aria-label={definition} className="inline-flex cursor-help">
            <Info className="h-3.5 w-3.5" aria-hidden />
          </span>
        )}
      </p>
      <p
        className={cn(
          'mt-1 font-bold leading-none tabular-nums',
          northstar ? 'text-[32px] leading-9' : 'text-[28px] leading-8',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      {sparkline && <div className="mt-2">{sparkline}</div>}
    </div>
  );
}
