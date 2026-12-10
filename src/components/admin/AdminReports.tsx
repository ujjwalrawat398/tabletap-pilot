'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AdminShell } from '@/components/staff/AdminShell';
import { BillDialog } from '@/components/staff/BillDialog';
import { HourBars } from '@/components/admin/HourBars';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api-client';
import { cn, money } from '@/lib/utils';
import { toCsv } from '@/lib/sanitize';
import type { StaffUser } from '@/types';
import { Download, Receipt } from 'lucide-react';
import { KpiCard } from '@/components/admin/KpiCard';

/** Cloud Billing v1 — settled bills + day-end totals by payment mode. */
type BillRow = {
  orderId: string;
  invoiceNo: string;
  settledAt: string;
  tableNumber: number;
  batchNo: number;
  total: number;
  paymentMode: 'cash' | 'upi' | 'card';
  status: string;
  voidedAt: string | null;
  voidReason: string | null;
};

type BillsSummary = {
  bills: BillRow[];
  byMode: Record<'cash' | 'upi' | 'card', { count: number; total: number }>;
  grandTotal: number;
  count: number;
  voided: { count: number; total: number };
};

const MODE_LABEL: Record<'cash' | 'upi' | 'card', string> = { cash: 'Cash', upi: 'UPI', card: 'Card' };
const MODE_TONE: Record<'cash' | 'upi' | 'card', string> = {
  cash: 'bg-[#fef9c3] text-[#854d0e]',
  upi: 'bg-[#e6f4ea] text-[#137333]',
  card: 'bg-[#dbeafe] text-[#1d4ed8]',
};

function fmtBillTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

type Report = {
  from: string;
  to: string;
  totalOrders: number;
  totalRevenue: number;
  rejectedOrders: number;
  averageOrderValue: number;
  topItems: { name: string; qty: number; revenue: number }[];
  byHour: { hour: number; orders: number; revenue: number }[];
  byDay: { date: string; orders: number; revenue: number }[];
  byTable: { table_number: number; orders: number; revenue: number }[];
};

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function AdminReports({ user, report }: { user: StaffUser; report: Report }) {
  const router = useRouter();
  const [from, setFrom] = React.useState(report.from);
  const [to, setTo] = React.useState(report.to);

  // Cloud Billing v1 — settled bills for the same date range as the report.
  const [bills, setBills] = React.useState<BillsSummary | null>(null);
  const [billsError, setBillsError] = React.useState<string | null>(null);
  const [billOrder, setBillOrder] = React.useState<{ id: string; tableNumber: number } | null>(null);

  const loadBills = React.useCallback(async (f: string, t: string) => {
    try {
      setBillsError(null);
      setBills(await api.get<BillsSummary>(`/api/admin/bills?from=${f}&to=${t}`));
    } catch (err) {
      setBillsError(err instanceof Error ? err.message : 'Could not load bills');
    }
  }, []);

  React.useEffect(() => {
    void loadBills(report.from, report.to);
  }, [report.from, report.to, loadBills]);


  function apply(next?: { from?: string; to?: string }) {
    const f = next?.from ?? from;
    const t = next?.to ?? to;
    router.push(`/admin/reports?from=${f}&to=${t}`);
  }

  function quickRange(days: number) {
    const end = new Date();
    const start = new Date(Date.now() - (days - 1) * 86400_000);
    setFrom(start.toISOString().slice(0, 10));
    setTo(end.toISOString().slice(0, 10));
    apply({ from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) });
  }

  return (
    <AdminShell user={user}>
      <div className="space-y-4">
        <section className="rounded-xl border border-border bg-card p-3 shadow-soft">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <Label htmlFor="from" className="text-xs">
                From
              </Label>
              <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 h-10" />
            </div>
            <div>
              <Label htmlFor="to" className="text-xs">
                To
              </Label>
              <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 h-10" />
            </div>
            <Button variant="success" onClick={() => apply()} className="h-10">
              Apply
            </Button>
            <div className="ml-auto flex gap-1">
              <Button variant="outline" size="sm" onClick={() => quickRange(1)}>
                Today
              </Button>
              <Button variant="outline" size="sm" onClick={() => quickRange(7)}>
                7 days
              </Button>
              <Button variant="outline" size="sm" onClick={() => quickRange(30)}>
                30 days
              </Button>
            </div>
          </div>
        </section>

        {/* KPI strip — same component as the overview, different metrics.
            No delta vs a previous period: the report endpoint returns only
            this range, and a delta must never be invented. */}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <KpiCard
            label="Revenue"
            value={money(report.totalRevenue)}
            hint="In the selected range"
            definition="Total of all orders in the selected range, after discounts."
            northstar
          />
          <KpiCard
            label="Orders"
            value={String(report.totalOrders)}
            hint={`${report.rejectedOrders} rejected`}
            definition="Orders placed in the selected range."
          />
          <KpiCard
            label="Avg order"
            value={money(report.averageOrderValue)}
            hint="Revenue ÷ orders"
            definition="Average value of one order in the selected range."
          />
          <KpiCard
            label="Rejected"
            value={String(report.rejectedOrders)}
            hint="Not counted in sales"
            definition="Orders the staff rejected in the selected range."
          />
        </div>

        {/* Cloud Billing v1 — settled bills + day-end totals by payment mode */}
        <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Bills</h2>
            {bills && (
              <span className="text-xs text-muted-foreground">
                {bills.count} settled · {money(bills.grandTotal)}
              </span>
            )}
          </div>

          {billsError ? (
            <p className="mt-2 rounded-lg bg-[#fdf3f2] p-2.5 text-xs text-[#b3261e]">{billsError}</p>
          ) : !bills ? (
            <div className="mt-2 space-y-2">
              <div className="skeleton h-10 w-full" />
              <div className="skeleton h-10 w-full" />
            </div>
          ) : (
            <>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                {(['cash', 'upi', 'card'] as const).map((m) => (
                  <div key={m} className={cn('rounded-xl p-2', MODE_TONE[m])}>
                    <p className="text-base font-bold leading-none">{money(bills.byMode[m].total)}</p>
                    <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide">
                      {MODE_LABEL[m]} · {bills.byMode[m].count}
                    </p>
                  </div>
                ))}
              </div>
              {bills.voided.count > 0 && (
                <p className="mt-2 text-center text-[11px] text-muted-foreground">
                  {bills.voided.count} voided bill{bills.voided.count === 1 ? '' : 's'} (
                  {money(bills.voided.total)}) — kept in the list, never counted in sales.
                </p>
              )}

              {bills.bills.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  No settled bills in this range. Tap “Bill” on a ready order to settle one.
                </p>
              ) : (
                <table className="mt-3 w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="pb-1 font-semibold">Bill</th>
                      <th className="pb-1 font-semibold">Table</th>
                      <th className="pb-1 text-right font-semibold">Mode</th>
                      <th className="pb-1 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {bills.bills.map((b) => (
                      <tr key={b.orderId}>
                        <td className="py-3 pr-2">
                          <button
                            type="button"
                            className="text-left underline-offset-2 hover:underline"
                            onClick={() => setBillOrder({ id: b.orderId, tableNumber: b.tableNumber })}
                            aria-label={`Reprint bill ${b.invoiceNo}`}
                          >
                            <span className="font-mono text-[13px] font-bold">{b.invoiceNo}</span>
                            <span className="block text-[11px] text-muted-foreground">
                              {fmtBillTime(b.settledAt)}
                            </span>
                            {b.voidedAt && (
                              <span className="block text-[11px] font-semibold text-[#b3261e]">
                                VOID{b.voidReason ? ` — ${b.voidReason}` : ''}
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="py-3">Table {b.tableNumber}</td>
                        <td className="py-3 text-right">
                          <Badge
                            variant="outline"
                            className={cn('border-transparent', MODE_TONE[b.paymentMode])}
                          >
                            {MODE_LABEL[b.paymentMode]}
                          </Badge>
                        </td>
                        <td
                          className={cn(
                            'py-3 text-right font-semibold',
                            b.voidedAt && 'text-muted-foreground line-through',
                          )}
                        >
                          {money(b.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="mt-2 text-center text-[11px] text-muted-foreground">
                Tap a bill to reprint it.
              </p>
            </>
          )}
        </section>

        <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Orders by hour</h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                downloadCsv(`hourly-${report.from}_${report.to}.csv`, [
                  ['Hour', 'Orders', 'Revenue'],
                  ...report.byHour.map((h) => [`${h.hour}:00`, h.orders, h.revenue]),
                ])
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
          </div>
          {report.byHour.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">No sales in this range.</p>
          ) : (
            <HourBars rows={report.byHour} className="mt-3" tickEvery={4} />
          )}
        </section>

        <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Top items</h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                downloadCsv(`top-items-${report.from}_${report.to}.csv`, [
                  ['Item', 'Quantity', 'Revenue'],
                  ...report.topItems.map((i) => [i.name, i.qty, i.revenue]),
                ])
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
          </div>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="pb-1 font-semibold">Item</th>
                <th className="pb-1 text-right font-semibold">Qty</th>
                <th className="pb-1 text-right font-semibold">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {report.topItems.map((item) => (
                <tr key={item.name}>
                  <td className="py-3">{item.name}</td>
                  <td className="py-3 text-right">{item.qty}</td>
                  <td className="py-3 text-right font-semibold">{money(item.revenue)}</td>
                </tr>
              ))}
              {report.topItems.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-3 text-center text-xs text-muted-foreground">
                    Nothing sold in this range
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <div className="grid gap-3 lg:grid-cols-2">
          <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
            <h2 className="text-base font-semibold">Daily totals</h2>
            <table className="mt-2 w-full text-sm">
              <tbody className="divide-y divide-border">
                {report.byDay.map((d) => (
                  <tr key={d.date}>
                    <td className="py-3">{d.date}</td>
                    <td className="py-3 text-right text-xs text-muted-foreground">{d.orders} orders</td>
                    <td className="py-3 text-right font-semibold">{money(d.revenue)}</td>
                  </tr>
                ))}
                {report.byDay.length === 0 && (
                  <tr>
                    <td className="py-3 text-center text-xs text-muted-foreground">No data</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>

          <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
            <h2 className="text-base font-semibold">Top tables</h2>
            <table className="mt-2 w-full text-sm">
              <tbody className="divide-y divide-border">
                {report.byTable.map((t) => (
                  <tr key={t.table_number}>
                    <td className="py-3">Table {t.table_number}</td>
                    <td className="py-3 text-right text-xs text-muted-foreground">{t.orders} orders</td>
                    <td className="py-3 text-right font-semibold">{money(t.revenue)}</td>
                  </tr>
                ))}
                {report.byTable.length === 0 && (
                  <tr>
                    <td className="py-3 text-center text-xs text-muted-foreground">No data</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </div>

        <Button
          variant="outline"
          className="w-full"
          onClick={() =>
            downloadCsv(`sales-${report.from}_${report.to}.csv`, [
              ['Table', 'Orders', 'Revenue'],
              ...report.byTable.map((t) => [t.table_number, t.orders, t.revenue]),
              [],
              ['Date', 'Orders', 'Revenue'],
              ...report.byDay.map((d) => [d.date, d.orders, d.revenue]),
            ])
          }
        >
          <Download className="h-4 w-4" /> Export full report (CSV)
        </Button>
      </div>

      {/* Reprint a bill from the list */}
      <BillDialog
        order={billOrder}
        onClose={() => setBillOrder(null)}
        onChanged={() => void loadBills(report.from, report.to)}
      />
    </AdminShell>
  );
}
