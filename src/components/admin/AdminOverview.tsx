'use client';

import Link from 'next/link';
import { AdminShell } from '@/components/staff/AdminShell';
import { HourBars } from '@/components/admin/HourBars';
import { Badge } from '@/components/ui/badge';
import { cn, money, timeAgo } from '@/lib/utils';
import type { StaffUser, TableCard } from '@/types';
import {
  BellRing,
  ChefHat,
  IndianRupee,
  MessageSquareHeart,
  Star,
  TrendingUp,
  Users,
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
  const cards = [
    {
      label: "Today's revenue",
      value: money(stats.todayRevenue),
      hint: `${stats.todayOrders} orders · avg ${money(report.averageOrderValue)}`,
      icon: IndianRupee,
      chip: 'bg-[#e6f4ea] text-[#137333]',
    },
    {
      label: 'Tables occupied',
      value: `${stats.occupiedTables}/${stats.totalTables}`,
      hint: `${stats.totalTables - stats.occupiedTables} free right now`,
      icon: Users,
      chip: 'bg-[#dbeafe] text-[#1d4ed8]',
    },
    {
      label: 'Orders in progress',
      value: String(stats.pendingOrders + stats.kitchenOrders),
      hint: `${stats.pendingOrders} awaiting confirmation`,
      icon: ChefHat,
      chip: 'bg-[#fef9c3] text-[#854d0e]',
    },
    {
      label: 'Open calls',
      value: String(stats.openCalls),
      hint: stats.openCalls ? 'Needs a waiter now' : 'All clear',
      icon: BellRing,
      chip: stats.openCalls ? 'bg-[#f3e8fd] text-[#7c3aed]' : 'bg-secondary text-muted-foreground',
    },
  ];


  return (
    <AdminShell user={user}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {cards.map((c) => (
            <div key={c.label} className="rounded-xl border border-border bg-card p-3 shadow-soft">
              <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg', c.chip)}>
                <c.icon className="h-4 w-4" />
              </span>
              <p className="mt-2 text-2xl font-bold leading-none">{c.value}</p>
              <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {c.label}
              </p>
              <p className="text-[11px] text-muted-foreground">{c.hint}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <TrendingUp className="h-4 w-4" /> Revenue by hour (today)
            </h2>
            {report.byHour.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">No sales yet today.</p>
            ) : (
              <HourBars rows={report.byHour} className="mt-3" tickEvery={6} />
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-4 shadow-soft">
            <h2 className="text-base font-semibold">Top items today</h2>
            {report.topItems.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">Nothing sold yet.</p>
            ) : (
              <ol className="mt-2 space-y-1.5">
                {report.topItems.slice(0, 5).map((item, i) => (
                  <li key={item.name} className="flex items-center gap-2 text-sm">
                    <span className="w-4 text-xs font-bold text-muted-foreground">{i + 1}</span>
                    <span className="flex-1 truncate">{item.name}</span>
                    <span className="text-xs text-muted-foreground">×{item.qty}</span>
                    <span className="font-semibold">{money(item.revenue)}</span>
                  </li>
                ))}
              </ol>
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
