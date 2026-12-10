'use client';

import { money } from '@/lib/utils';

type HourRow = { hour: number; orders?: number; revenue: number };

/**
 * Revenue-over-time line chart, drawn from the hourly rows the overview /
 * reports endpoints already return — no new data, no new dependency.
 * Dashboard-video rules: line = change over time, gridlines at ~15% opacity
 * so "the data wins", soft brand fill under the line, one dot on the peak.
 */
export function RevenueLineChart({ rows, className }: { rows: HourRow[]; className?: string }) {
  const W = 600;
  const H = 180;
  const PAD = { l: 8, r: 8, t: 14, b: 22 };
  const byHour = new Map<number, number>();
  for (const r of rows) byHour.set(r.hour, r.revenue);
  const values = Array.from({ length: 24 }, (_, h) => byHour.get(h) ?? 0);
  const max = Math.max(1, ...values);
  const peak = values.indexOf(Math.max(...values));

  const x = (h: number) => PAD.l + (h / 23) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);

  const line = values.map((v, h) => `${h === 0 ? 'M' : 'L'}${x(h).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(23).toFixed(1)},${H - PAD.b} L${x(0).toFixed(1)},${H - PAD.b} Z`;
  const gridYs = [0.25, 0.5, 0.75].map((f) => PAD.t + f * (H - PAD.t - PAD.b));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={className}
      role="img"
      aria-label={`Revenue by hour today, peak ${money(values[peak] ?? 0)} at ${peak}:00`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: 'auto' }}
    >
      <defs>
        <linearGradient id="rev-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.18" />
          <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0" />
        </linearGradient>
      </defs>
      {gridYs.map((gy) => (
        <line key={gy} x1={PAD.l} x2={W - PAD.r} y1={gy} y2={gy} stroke="currentColor" strokeOpacity="0.15" />
      ))}
      <path d={area} fill="url(#rev-fill)" />
      <path d={line} fill="none" stroke="hsl(var(--primary))" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {values[peak] > 0 && (
        <circle cx={x(peak)} cy={y(values[peak])} r="4" fill="hsl(var(--primary))" stroke="hsl(var(--card))" strokeWidth="1.5" />
      )}
      {[0, 6, 12, 18, 23].map((h) => (
        <text key={h} x={x(h)} y={H - 6} textAnchor="middle" fontSize="11" fill="currentColor" opacity="0.55">
          {h}:00
        </text>
      ))}
      <text x={PAD.l} y={PAD.t - 4} fontSize="11" fill="currentColor" opacity="0.55">
        Peak {money(values[peak] ?? 0)} · {peak}:00
      </text>
    </svg>
  );
}

/** Small trend sparkline for the northstar KPI card — same hourly data. */
export function RevenueSparkline({ rows }: { rows: HourRow[] }) {
  const W = 220;
  const H = 36;
  const byHour = new Map<number, number>();
  for (const r of rows) byHour.set(r.hour, r.revenue);
  const values = Array.from({ length: 24 }, (_, h) => byHour.get(h) ?? 0);
  const max = Math.max(1, ...values);
  const pts = values
    .map((v, h) => `${((h / 23) * W).toFixed(1)},${(H - 4 - (v / max) * (H - 8)).toFixed(1)}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-9 w-full" role="img" aria-hidden preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke="hsl(var(--primary))" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
