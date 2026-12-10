'use client';

import Link from 'next/link';
import { AdminShell } from '@/components/staff/AdminShell';
import { KpiCard } from '@/components/admin/KpiCard';
import { RevenueLineChart, RevenueSparkline } from '@/components/admin/RevenueLineChart';
import { Badge } from '@/components/ui/badge';
import { cn, money, timeAgo } from '@/lib/utils';
import type { StaffUser, TableCard } from '@/types';
import {
  MessageSquareHeart,
  Star,
  TrendingUp,
} from 'lucide-react';

type Stats = {
  pendingOrders: number;
  kitchenOrders: number;
  openCalls: number;
  occupiedTables: number;
  totalTables: number;
  todayRevenue: number;
  todayOrders: number;
  newFeedback: number;
  avgRating: number | null;
};

type Report = {
  topItems: { name: string; qty: number; revenue: number }[];
  byHour: { hour: number; orders: number; revenue: number }[];
  averageOrderValue: number;
};

export function AdminOverview({
  user,
  stats,
  tables,
  report,
}: {
  user: StaffUser;
  stats: Stats;
  tables: TableCard[];
  report: Report;
}) {
  return (
    <AdminShell user={user}>
      <div className="space-y-4">
        <div className="flex items-end justify-between">
          <h1 className="text-xl font-bold leading-tight">Today at a glance</h1>
          <p className="text-xs text-muted-foreground">
            {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
          </p>
        </div>

        {/* KPI strip — one northstar + three drivers. No delta vs yesterday:
            the overview endpoint does not return yesterday's numbers, and a
            delta must never be invented. */}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <KpiCard
            label="Today's revenue"
            value={money(stats.todayRevenue)}
            hint={`${stats.todayOrders} orders · avg ${money(report.averageOrderValue)}`}
            definition="Total of today's orders, after discounts."
            northstar
            sparkline={<RevenueSparkline rows={report.byHour} />}
          />
          <KpiCard
            label="Orders today"
            value={String(stats.todayOrders)}
            hint={`${stats.pendingOrders} awaiting confirmation`}
            definition="Orders placed today, all statuses."
          />
          <KpiCard
            label="Tables occupied"
            value={`${stats.occupiedTables}/${stats.totalTables}`}
            hint={`${stats.totalTables - stats.occupiedTables} free right now`}
            definition="Tables with an open visit right now."
          />
          <KpiCard
            label="Open calls"
            value={String(stats.openCalls)}
            hint={stats.openCalls ? 'Needs a waiter now' : 'All clear'}
            definition="Waiter calls and bill requests still open."
          />
        </div>

        <div className="grid gap-3 lg:grid-cols-12">
          <section className="rounded-xl border border-border bg-card p-4 shadow-soft lg:col-span-8">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <TrendingUp className="h-4 w-4" /> Revenue by hour (today)
            </h2>
            {report.byHour.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">No sales yet today.</p>
            ) : (
              <RevenueLineChart rows={report.byHour} className="mt-3 text-muted-foreground" />
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-4 shadow-soft lg:col-span-4">
            <h2 className="text-base font-semibold">Top items today</h2>
            {report.topItems.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">Nothing sold yet.</p>
            ) : (
              <table className="mt-2 w-full text-sm">
                <tbody className="divide-y divide-border">
                  {report.topItems.slice(0, 5).map((item, i) => (
                    <tr key={item.name} className="min-h-[48px]">
                      <td className="py-3 pr-2 text-xs font-bold text-muted-foreground">{i + 1}</td>
                      <td className="py-3 pr-2">{item.name}</td>
                      <td className="py-3 pr-2 text-right text-xs text-muted-foreground tabular-nums">
                        ×{item.qty}
                      </td>
                      <td className="py-3 text-right font-semibold tabular-nums">{money(item.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Floor status</h2>
            <Link href="/waiter" className="text-xs font-semibold text-primary underline">
              Open waiter board →
            </Link>
          </div>
          <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#7c3aed]" /> Bill
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#b45309]" /> Called
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#854d0e]" /> Order
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#1d4ed8]" /> Seated
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#9ca3af]" /> Free
            </span>
          </p>
          <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-10">
            {tables.map((t) => (
              <div
                key={t.id}
                className={cn(
                  'rounded-lg border p-2 text-center text-xs font-bold',
                  t.bill_requests > 0
                    ? 'border-[#e9d5ff] bg-[#f3e8fd] text-[#7c3aed]'
                    : t.open_calls > 0
                      ? 'border-[#fed7aa] bg-[#fef3e2] text-[#b45309]'
                      : t.pending_orders > 0
                        ? 'border-[#fde68a] bg-[#fef9c3] text-[#854d0e]'
                        : t.status === 'occupied'
                          ? 'border-[#bfdbfe] bg-[#dbeafe] text-[#1d4ed8]'
                          : 'border-[#e3e6ea] bg-white text-muted-foreground',
                )}
                title={`Table ${t.number}`}
              >
                {t.number}
              </div>
            ))}
          </div>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          <Link
            href="/admin/feedback"
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-soft"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <MessageSquareHeart className="h-5 w-5" />
            </span>
            <div className="flex-1">
              <p className="text-sm font-semibold">Private feedback</p>
              <p className="text-xs text-muted-foreground">{stats.newFeedback} unread</p>
            </div>
            <Badge variant={stats.newFeedback ? 'warning' : 'muted'}>{stats.newFeedback}</Badge>
          </Link>

          <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-soft">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <Star className="h-5 w-5" />
            </span>
            <div className="flex-1">
              <p className="text-sm font-semibold">Average rating</p>
              <p className="text-xs text-muted-foreground">All public-review prompts</p>
            </div>
            <span className="text-lg font-bold">{stats.avgRating ?? '—'}</span>
          </div>
        </div>

        <p className="text-center text-[11px] text-muted-foreground">
          Signed in as {user.email} · refreshed {timeAgo(new Date())} ago
        </p>
      </div>
    </AdminShell>
  );
}
