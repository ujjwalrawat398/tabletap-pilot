import 'server-only';
import { db, transaction } from '@/server/db';
import { getOrderById, type OrderView } from '@/server/repos/orders';

export type PaymentMode = 'cash' | 'upi' | 'card';

export class BillingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Same rounding as the rest of the codebase: round half-up to 2 decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

export type BillLine = {
  name: string;
  qty: number;
  unitPrice: number;
  basePrice: number;
  offerApplied: boolean;
  /** line amount at the price actually charged (effective price) */
  amount: number;
  /** line amount at the full menu price, for the savings line */
  mrpAmount: number;
  notes: string | null;
};

export type BillComputed = {
  lines: BillLine[];
  /** total saved vs full menu price (offer prices); 0 when no offer applied */
  discount: number;
  subtotal: number;
  tax: number;
  /** CGST/SGST split of the stored tax — only when the restaurant has a GSTIN */
  cgst: number;
  sgst: number;
  serviceCharge: number;
  total: number;
  /**
   * Round-off: total − (subtotal + tax + service charge). The order flow
   * already rounds every part to 2 decimals, so this is 0.00 on real bills —
   * but the invoice carries the line so a future rounding change shows up
   * here instead of silently changing the grand total.
   */
  roundOff: number;
  hasGstin: boolean;
  taxRate: number;
  serviceRate: number;
};

export type BillView = {
  order: OrderView;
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
  /** true until the order is settled — a draft bill has no invoice number yet */
  isDraft: boolean;
};

/**
 * Pure bill math from the stored order (the stored subtotal/tax/service/total
 * are the source of truth — the guest was already charged these amounts).
 * The tax amount is split equally into CGST + SGST only when the restaurant
 * has a GSTIN; otherwise the invoice shows one "Tax" line, like today.
 */
export function computeBill(
  order: OrderView,
  restaurant: { gstin: string | null; tax_percent: number; service_charge_percent: number },
): BillComputed {
  const lines: BillLine[] = order.items.map((i) => ({
    name: i.name_snapshot,
    qty: i.qty,
    unitPrice: Number(i.unit_price),
    basePrice: Number(i.base_price),
    offerApplied: i.offer_applied,
    amount: round2(Number(i.unit_price) * i.qty),
    mrpAmount: round2(Number(i.base_price) * i.qty),
    notes: i.notes,
  }));
  const discount = round2(
    lines.reduce((s, l) => s + (l.offerApplied ? Math.max(0, l.mrpAmount - l.amount) : 0), 0),
  );
  const tax = round2(order.tax);
  const hasGstin = Boolean(restaurant.gstin);
  const cgst = hasGstin ? round2(tax / 2) : 0;
  // SGST takes the remainder so cgst + sgst always equals the stored tax exactly.
  const sgst = hasGstin ? round2(tax - cgst) : 0;
  const serviceCharge = round2(order.service_charge);
  const total = round2(order.total);
  return {
    lines,
    discount,
    subtotal: round2(order.subtotal),
    tax,
    cgst,
    sgst,
    serviceCharge,
    total,
    roundOff: round2(total - (round2(order.subtotal) + tax + serviceCharge)),
    hasGstin,
    taxRate: Number(restaurant.tax_percent ?? 0),
    serviceRate: Number(restaurant.service_charge_percent ?? 0),
  };
}

/** Full bill for one order: stored amounts + restaurant billing details. */
export async function getBill(restaurantId: string, orderId: string): Promise<BillView | null> {
  const order = await getOrderById(restaurantId, orderId);
  if (!order) return null;
  const restaurant = await db.one<{
    name: string;
    slug: string;
    address: string | null;
    phone: string | null;
    gstin: string | null;
    invoice_prefix: string | null;
    tax_percent: number;
    service_charge_percent: number;
  }>(
    `select name, slug, address, phone, gstin, invoice_prefix, tax_percent, service_charge_percent
       from restaurants where id = $1`,
    [restaurantId],
  );
  if (!restaurant) return null;
  return {
    order,
    restaurant: {
      name: restaurant.name,
      slug: restaurant.slug,
      address: restaurant.address,
      phone: restaurant.phone,
      gstin: restaurant.gstin,
      invoice_prefix: restaurant.invoice_prefix,
      tax_percent: Number(restaurant.tax_percent ?? 0),
      service_charge_percent: Number(restaurant.service_charge_percent ?? 0),
    },
    computed: computeBill(order, restaurant),
    isDraft: !order.settled_at,
  };
}

/**
 * Mark a ready/served order paid and issue its invoice number.
 *
 * The number comes from the restaurant's counter, bumped atomically inside
 * the same transaction as the settle — two staff settling at the same
 * instant get different numbers, and a failed settle never consumes one.
 * The order status is NOT changed: settling only records payment.
 */
export async function settleOrder(
  restaurantId: string,
  orderId: string,
  paymentMode: PaymentMode,
): Promise<{ invoiceNo: string; paymentMode: PaymentMode; settledAt: string }> {
  const result = await transaction(async (tx) => {
    const order = await tx.one<{ status: string; settled_at: string | null }>(
      `select status, settled_at from orders where id = $1 and restaurant_id = $2 for update`,
      [orderId, restaurantId],
    );
    if (!order) throw new BillingError('Order not found.', 404);
    if (order.settled_at) throw new BillingError('This bill is already settled.', 409);
    if (order.status !== 'ready' && order.status !== 'served') {
      throw new BillingError(`Cannot settle a ${order.status} order — it must be ready or served first.`, 409);
    }

    const restaurant = await tx.one<{ slug: string; invoice_prefix: string | null }>(
      `select slug, invoice_prefix from restaurants where id = $1`,
      [restaurantId],
    );
    if (!restaurant) throw new BillingError('Restaurant not found.', 404);

    // Atomic counter bump: the UPDATE holds the row lock until commit, so no
    // two transactions can read the same "next" number. `next_invoice_no`
    // starts at 1, so the first issued number is PREFIX-0001.
    const counter = await tx.one<{ issued: number }>(
      `update restaurants set next_invoice_no = next_invoice_no + 1
          where id = $1 returning next_invoice_no - 1 as issued`,
      [restaurantId],
    );
    const issued = counter?.issued ?? 1;
    const prefix = (restaurant.invoice_prefix ?? restaurant.slug).toUpperCase();
    const invoiceNo = `${prefix}-${String(issued).padStart(4, '0')}`;

    const settled = await tx.one<{ settled_at: string }>(
      `update orders set invoice_no = $2, payment_mode = $3, settled_at = now()
          where id = $1 and restaurant_id = $4 and settled_at is null
          returning settled_at`,
      [orderId, invoiceNo, paymentMode, restaurantId],
    );
    if (!settled) throw new BillingError('This bill is already settled.', 409);
    return { invoiceNo, paymentMode, settledAt: settled.settled_at };
  });
  return result;
}

export type BillRow = {
  orderId: string;
  invoiceNo: string;
  settledAt: string;
  tableNumber: number;
  batchNo: number;
  total: number;
  paymentMode: PaymentMode;
  status: string;
  voidedAt: string | null;
  voidReason: string | null;
};

export type BillsSummary = {
  bills: BillRow[];
  byMode: Record<PaymentMode, { count: number; total: number }>;
  /** Day-end tally: settled, non-voided bills only. */
  grandTotal: number;
  count: number;
  /** Voided bills stay listed (their numbers are never reused) but never count in sales. */
  voided: { count: number; total: number };
};

/**
 * Void a settled bill — the real counter's answer to a wrong bill.
 * The bill is never edited and never deleted: it keeps its invoice number
 * (the number is consumed forever, so the series has no gaps), is marked
 * void with a reason, and drops out of sales totals. Only settled bills
 * can be voided, and a voided bill cannot be voided again.
 */
export async function voidOrder(
  restaurantId: string,
  orderId: string,
  reason: string,
): Promise<{ invoiceNo: string; voidedAt: string }> {
  const row = await db.one<{ invoice_no: string; voided_at: string }>(
    `update orders set voided_at = now(), void_reason = $3
        where id = $1 and restaurant_id = $2
          and settled_at is not null and voided_at is null
        returning invoice_no, voided_at`,
    [orderId, restaurantId, reason],
  );
  if (!row) {
    const existing = await db.one<{ settled_at: string | null; voided_at: string | null }>(
      `select settled_at, voided_at from orders where id = $1 and restaurant_id = $2`,
      [orderId, restaurantId],
    );
    if (!existing) throw new BillingError('Order not found.', 404);
    if (existing.voided_at) throw new BillingError('This bill is already voided.', 409);
    throw new BillingError('Only a settled bill can be voided.', 409);
  }
  return { invoiceNo: row.invoice_no, voidedAt: row.voided_at };
}

/** Settled bills in a date range (restaurant timezone), with totals per payment mode. */
export async function getBills(restaurantId: string, from: string, to: string): Promise<BillsSummary> {
  const [rows, modeRows] = await Promise.all([
    db.query<any>(
      `select o.id, o.invoice_no, o.settled_at, o.total, o.payment_mode, o.status, o.batch_no,
              o.voided_at, o.void_reason, t.number as table_number
         from orders o join tables t on t.id = o.table_id
        where o.restaurant_id = $1 and o.settled_at is not null
          and (o.settled_at at time zone 'Asia/Kolkata')::date between $2::date and $3::date
        order by o.settled_at desc`,
      [restaurantId, from, to],
    ),
    db.query<any>(
      `select payment_mode, count(*)::int as n, coalesce(sum(total), 0) as total
         from orders
        where restaurant_id = $1 and settled_at is not null and voided_at is null
          and (settled_at at time zone 'Asia/Kolkata')::date between $2::date and $3::date
        group by 1`,
      [restaurantId, from, to],
    ),
  ]);
  const byMode: Record<PaymentMode, { count: number; total: number }> = {
    cash: { count: 0, total: 0 },
    upi: { count: 0, total: 0 },
    card: { count: 0, total: 0 },
  };
  for (const r of modeRows) {
    const mode = r.payment_mode as PaymentMode;
    if (byMode[mode]) byMode[mode] = { count: Number(r.n), total: Number(r.total) };
  }
  const bills: BillRow[] = rows.map((r) => ({
    orderId: r.id,
    invoiceNo: r.invoice_no,
    settledAt: r.settled_at,
    tableNumber: Number(r.table_number),
    batchNo: Number(r.batch_no),
    total: Number(r.total),
    paymentMode: r.payment_mode as PaymentMode,
    status: r.status,
    voidedAt: r.voided_at ?? null,
    voidReason: r.void_reason ?? null,
  }));
  const live = bills.filter((b) => !b.voidedAt);
  const voided = bills.filter((b) => b.voidedAt);
  return {
    bills,
    byMode,
    grandTotal: live.reduce((s, b) => s + b.total, 0),
    count: live.length,
    voided: { count: voided.length, total: voided.reduce((s, b) => s + b.total, 0) },
  };
}
