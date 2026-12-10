'use client';

import * as React from 'react';
import { api } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { cn, money } from '@/lib/utils';
import { Ban, Check, Printer, Receipt } from 'lucide-react';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';

/**
 * Cloud Billing v1 — the bill view, shared by the waiter board and the
 * admin Bills list (reprint / void).
 *
 * Petpooja billing UX, adapted to TableTap: the bill panel never moves —
 * items, totals and Settle/Print stay visible while the waiter works;
 * payment is one tap (Cash / UPI / Card) then a big Settle button; the
 * printed bill is a real 80mm thermal invoice with the CGST/SGST breakup
 * a GST invoice legally needs (Petpooja's demo never shows it on screen).
 *
 * Every amount shown comes from the backend bill response — nothing is
 * recomputed in the browser.
 */

export type PaymentMode = 'cash' | 'upi' | 'card';

type BillLine = {
  name: string;
  qty: number;
  unitPrice: number;
  basePrice: number;
  offerApplied: boolean;
  amount: number;
  mrpAmount: number;
  notes: string | null;
};

type BillComputed = {
  lines: BillLine[];
  discount: number;
  subtotal: number;
  tax: number;
  cgst: number;
  sgst: number;
  serviceCharge: number;
  total: number;
  roundOff: number;
  hasGstin: boolean;
  taxRate: number;
  serviceRate: number;
};

export type BillData = {
  order: {
    id: string;
    batch_no: number;
    status: string;
    table_number?: number;
    invoice_no?: string | null;
    payment_mode?: string | null;
    settled_at?: string | null;
    voided_at?: string | null;
    void_reason?: string | null;
    created_at: string;
  };
  restaurant: {
    name: string;
    slug: string;
    address: string | null;
    phone: string | null;
    gstin: string | null;
    invoice_prefix: string | null;
    tax_percent: number;
    service_charge_percent: number;
  };
  computed: BillComputed;
  isDraft: boolean;
};

const MODE_LABEL: Record<PaymentMode, string> = { cash: 'Cash', upi: 'UPI', card: 'Card' };
const MODE_TONE: Record<PaymentMode, string> = {
  cash: 'bg-[#fef9c3] text-[#854d0e]',
  upi: 'bg-[#e6f4ea] text-[#137333]',
  card: 'bg-[#dbeafe] text-[#1d4ed8]',
};

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * The thermal bill that actually prints. Hidden on screen, visible only
 * to the printer (see the @media print rules in globals.css). Same data
 * as the on-screen bill — no second source of truth.
 */
function BillPrint({ bill }: { bill: BillData }) {
  const { order, restaurant, computed } = bill;
  const voided = Boolean(order.voided_at);
  const settled = !bill.isDraft;
  const halfRate = computed.taxRate / 2;
  return (
    <div className="bill-print hidden print:block" aria-hidden>
      <div className="mx-auto w-[300px] max-w-full bg-white px-2 py-3 text-[12px] leading-snug text-black">
        <div className="text-center">
          <p className="text-[15px] font-bold">{restaurant.name}</p>
          {restaurant.address && <p>{restaurant.address}</p>}
          {restaurant.phone && <p>Ph: {restaurant.phone}</p>}
          {restaurant.gstin && <p>GSTIN: {restaurant.gstin}</p>}
          <p className="mt-1 font-bold tracking-wide">TAX INVOICE</p>
        </div>
        <div className="my-2 border-t border-dashed border-black" />
        <div className="flex justify-between">
          <span>Bill No: {order.invoice_no ?? 'DRAFT'}</span>
          <span>Table {order.table_number}</span>
        </div>
        <p>Date: {fmtDateTime(order.settled_at ?? order.created_at)}</p>
        {voided && <p className="mt-1 text-center text-[15px] font-bold">*** VOID ***</p>}
        {!settled && <p className="mt-1 text-center font-bold">*** DRAFT — UNPAID ***</p>}
        <div className="my-2 border-t border-dashed border-black" />
        <ul className="space-y-1">
          {computed.lines.map((line, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>
                {line.qty} × {line.name}
                {line.notes ? ` (${line.notes})` : ''}
              </span>
              <span className="font-mono">{money(line.amount)}</span>
            </li>
          ))}
        </ul>
        <div className="my-2 border-t border-dashed border-black" />
        <div className="space-y-0.5">
          <p className="flex justify-between">
            <span>Sub Total</span>
            <span className="font-mono">{money(computed.subtotal)}</span>
          </p>
          {computed.discount > 0 && (
            <p className="flex justify-between">
              <span>You saved</span>
              <span className="font-mono">−{money(computed.discount)}</span>
            </p>
          )}
          {computed.hasGstin ? (
            <>
              <p className="flex justify-between">
                <span>CGST ({halfRate}%)</span>
                <span className="font-mono">{money(computed.cgst)}</span>
              </p>
              <p className="flex justify-between">
                <span>SGST ({halfRate}%)</span>
                <span className="font-mono">{money(computed.sgst)}</span>
              </p>
            </>
          ) : (
            <p className="flex justify-between">
              <span>Tax ({computed.taxRate}%)</span>
              <span className="font-mono">{money(computed.tax)}</span>
            </p>
          )}
          {computed.serviceCharge > 0 && (
            <p className="flex justify-between">
              <span>Service charge ({computed.serviceRate}%)</span>
              <span className="font-mono">{money(computed.serviceCharge)}</span>
            </p>
          )}
          {computed.roundOff !== 0 && (
            <p className="flex justify-between">
              <span>Round-off</span>
              <span className="font-mono">{money(computed.roundOff)}</span>
            </p>
          )}
        </div>
        <div className="my-2 border-t border-dashed border-black" />
        <p className="flex justify-between text-[15px] font-bold">
          <span>Grand Total</span>
          <span className="font-mono">{money(computed.total)}</span>
        </p>
        <div className="my-2 border-t border-dashed border-black" />
        <p className="text-center">
          {settled
            ? `Paid by ${MODE_LABEL[(order.payment_mode as PaymentMode) ?? 'cash']}`
            : 'Payment pending'}
        </p>
        <p className="mt-2 text-center">Including all taxes</p>
        <p className="text-center font-bold">Thank you, visit again!</p>
      </div>
    </div>
  );
}

export function BillDialog({
  order,
  onClose,
  onChanged,
}: {
  /** null = closed. Table number is shown in the header. */
  order: { id: string; tableNumber: number } | null;
  onClose: () => void;
  /** After a settle or void, so the board / bills list can refresh. */
  onChanged?: () => void;
}) {
  const { push } = useToast();
  const [bill, setBill] = React.useState<BillData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<PaymentMode | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [voiding, setVoiding] = React.useState(false);
  const [voidReason, setVoidReason] = React.useState('');

  const load = React.useCallback(async (orderId: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<BillData>(`/api/waiter/bill?id=${orderId}`);
      setBill(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the bill');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (order) {
      setBill(null);
      setMode(null);
      setVoiding(false);
      setVoidReason('');
      void load(order.id);
    }
  }, [order, load]);

  const canSettle =
    bill && bill.isDraft && (bill.order.status === 'ready' || bill.order.status === 'served');
  const settled = bill && !bill.isDraft;
  const voided = Boolean(bill?.order.voided_at);

  async function settle() {
    if (!bill || !mode) return;
    setBusy('settle');
    try {
      const res = await api.post<{ invoiceNo: string; paymentMode: PaymentMode; settledAt: string }>(
        '/api/waiter/settle',
        { orderId: bill.order.id, paymentMode: mode },
      );
      push(`Bill settled — ${res.invoiceNo}`, 'success');
      await load(bill.order.id);
      onChanged?.();
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not settle the bill', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function voidBill() {
    if (!bill || voidReason.trim().length < 3) return;
    setBusy('void');
    try {
      const res = await api.post<{ invoiceNo: string; voidedAt: string }>('/api/waiter/void', {
        orderId: bill.order.id,
        reason: voidReason.trim(),
      });
      push(`Bill ${res.invoiceNo} voided`, 'success');
      setVoiding(false);
      setVoidReason('');
      await load(bill.order.id);
      onChanged?.();
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not void the bill', 'error');
    } finally {
      setBusy(null);
    }
  }

  const c = bill?.computed;

  return (
    <Dialog open={Boolean(order)} onOpenChange={(o) => !o && onClose()}>
      {order && (
        <DialogContent
          title={`Bill · Table ${order.tableNumber}`}
          description={
            bill
              ? settled
                ? `${bill.order.invoice_no} · ${fmtDateTime(bill.order.settled_at ?? bill.order.created_at)}`
                : `Batch #${bill.order.batch_no} · ${bill.order.status}`
              : 'Loading the bill…'
          }
        >
          {loading || !bill || !c ? (
            <div className="space-y-2 py-4">
              {error ? (
                <p className="rounded-xl bg-[#fdf3f2] p-3 text-center text-sm text-[#b3261e]">{error}</p>
              ) : (
                <>
                  <div className="skeleton h-16 w-full" />
                  <div className="skeleton h-24 w-full" />
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {/* status */}
              {voided ? (
                <p className="rounded-xl border border-[#f0c6c2] bg-[#fdf3f2] p-3 text-sm text-[#b3261e]">
                  <span className="font-bold">VOID</span>
                  {bill.order.void_reason ? ` — ${bill.order.void_reason}` : ''}
                  <br />
                  <span className="text-xs">This bill stays in the records and never counts in sales.</span>
                </p>
              ) : settled ? (
                <div className="animate-fade-in flex items-center gap-2 rounded-xl bg-[#e6f4ea] p-3">
                  <Check className="animate-check-pop h-5 w-5 shrink-0 text-[#137333]" />
                  <div>
                    <p className="text-sm font-bold text-[#137333]">
                      Settled · {MODE_LABEL[(bill.order.payment_mode as PaymentMode) ?? 'cash']}
                    </p>
                    <p className="font-mono text-xs text-[#137333]">{bill.order.invoice_no}</p>
                  </div>
                </div>
              ) : (
                <p className="rounded-xl bg-[#fef9c3] p-2.5 text-xs font-medium text-[#854d0e]">
                  Draft bill — not settled yet. Printing does not settle it.
                </p>
              )}

              {/* grand total = the northstar: biggest number on the bill, at the
                  top, counting up on change (value change, never scale/pulse). */}
              <div className="rounded-xl border border-border bg-card p-3 text-center">
                <p className="text-xs font-semibold text-muted-foreground">
                  Grand total · incl. taxes
                </p>
                <p className="mt-0.5 text-[28px] font-bold leading-8 tabular-nums">
                  <AnimatedNumber value={c.total} />
                </p>
              </div>

              {/* items — from the backend bill, never recomputed here */}
              <ul className="space-y-1.5 text-sm">
                {c.lines.map((line, i) => (
                  <li key={i} className="flex min-h-[48px] items-center justify-between gap-2">
                    <span className="flex-1">
                      <span className="font-bold">{line.qty}×</span> {line.name}
                      {line.notes && (
                        <span className="text-[11px] text-amber-700 dark:text-amber-400"> ({line.notes})</span>
                      )}
                      {line.offerApplied && (
                        <span className="ml-1 text-[11px] text-muted-foreground line-through">
                          {money(line.basePrice)}
                        </span>
                      )}
                    </span>
                    <span className="font-semibold tabular-nums">{money(line.amount)}</span>
                  </li>
                ))}
              </ul>

              {/* totals — fixed order: subtotal, savings, tax, service, round-off, grand total */}
              <div className="space-y-1 rounded-xl border border-border bg-secondary/50 p-3 text-sm">
                <p className="flex justify-between">
                  <span className="text-muted-foreground">Sub Total</span>
                  <span>{money(c.subtotal)}</span>
                </p>
                {c.discount > 0 && (
                  <p className="flex justify-between text-[#137333]">
                    <span>You saved</span>
                    <span className="font-semibold">−{money(c.discount)}</span>
                  </p>
                )}
                {c.hasGstin ? (
                  <>
                    <p className="flex justify-between">
                      <span className="text-muted-foreground">CGST ({c.taxRate / 2}%)</span>
                      <span>{money(c.cgst)}</span>
                    </p>
                    <p className="flex justify-between">
                      <span className="text-muted-foreground">SGST ({c.taxRate / 2}%)</span>
                      <span>{money(c.sgst)}</span>
                    </p>
                  </>
                ) : (
                  <p className="flex justify-between">
                    <span className="text-muted-foreground">Tax ({c.taxRate}%)</span>
                    <span>{money(c.tax)}</span>
                  </p>
                )}
                {c.serviceCharge > 0 && (
                  <p className="flex justify-between">
                    <span className="text-muted-foreground">Service charge ({c.serviceRate}%)</span>
                    <span>{money(c.serviceCharge)}</span>
                  </p>
                )}
                {c.roundOff !== 0 && (
                  <p className="flex justify-between">
                    <span className="text-muted-foreground">Round-off</span>
                    <span>{money(c.roundOff)}</span>
                  </p>
                )}
                <p className="mt-1 flex justify-between rounded-lg bg-[#e6f4ea] px-2 py-2 text-base font-bold text-[#137333]">
                  <span>Grand Total</span>
                  <span>{money(c.total)}</span>
                </p>
              </div>

              {/* void form */}
              {voiding && settled && !voided && (
                <div className="space-y-2 rounded-xl border border-[#f0c6c2] bg-[#fdf3f2] p-3">
                  <p className="text-sm font-semibold text-[#b3261e]">Void this bill?</p>
                  <p className="text-xs text-[#b3261e]">
                    The bill is never edited or deleted — it keeps its number and drops out of sales.
                  </p>
                  <Textarea
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="e.g. Wrong items billed, re-billing the table"
                    maxLength={200}
                  />
                  <div className="flex gap-2">
                    <Button variant="outline" className="flex-1" onClick={() => setVoiding(false)}>
                      Cancel
                    </Button>
                    <Button
                      variant="destructive"
                      className="flex-1"
                      disabled={voidReason.trim().length < 3}
                      loading={busy === 'void'}
                      onClick={voidBill}
                    >
                      Void bill
                    </Button>
                  </div>
                </div>
              )}

              {/* sticky action bar — totals and Settle/Print never scroll away */}
              <div className="sticky bottom-0 -mx-5 -mb-5 space-y-2 border-t border-border bg-card px-5 pb-5 pt-3">
                {!settled && !canSettle && (
                  <p className="rounded-lg bg-secondary p-2.5 text-center text-xs text-muted-foreground">
                    {bill.order.status === 'rejected'
                      ? 'This order was rejected — there is nothing to bill.'
                      : 'Settle once the kitchen marks this order ready.'}
                  </p>
                )}
                {canSettle && (
                  <>
                    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Payment mode">
                      {(['cash', 'upi', 'card'] as PaymentMode[]).map((m) => (
                        <Button
                          key={m}
                          type="button"
                          variant="outline"
                          size="lg"
                          aria-pressed={mode === m}
                          onClick={() => setMode(m)}
                          className={cn(
                            'h-12 text-base font-bold',
                            mode === m && 'border-2 border-[#137333] bg-[#e6f4ea] text-[#137333]',
                          )}
                        >
                          {MODE_LABEL[m]}
                        </Button>
                      ))}
                    </div>
                    <Button
                      variant="success"
                      size="lg"
                      className="h-12 w-full text-base font-bold"
                      disabled={!mode}
                      loading={busy === 'settle'}
                      onClick={settle}
                    >
                      <Check className="h-5 w-5" /> Settle · {money(c.total)}
                    </Button>
                  </>
                )}
                {settled && !voided && !voiding && (
                  <Button
                    variant="outline"
                    className="w-full border-[#f0c6c2] text-[#b3261e] hover:bg-[#fdf3f2]"
                    onClick={() => setVoiding(true)}
                  >
                    <Ban className="h-4 w-4" /> Void bill
                  </Button>
                )}
                <Button variant="outline" className="w-full" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" /> {settled ? 'Reprint bill' : 'Print bill'}
                </Button>
              </div>

              {/* the thermal bill that prints (hidden on screen) */}
              <BillPrint bill={bill} />
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

/** Bill entry point for an order row — the receipt icon the waiter taps. */
export function BillButton({
  orderId,
  tableNumber,
  onOpen,
}: {
  orderId: string;
  tableNumber: number;
  onOpen: (order: { id: string; tableNumber: number }) => void;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => onOpen({ id: orderId, tableNumber })}
      aria-label={`Open bill for table ${tableNumber}`}
    >
      <Receipt className="h-4 w-4" /> Bill
    </Button>
  );
}
