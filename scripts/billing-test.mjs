#!/usr/bin/env node
/**
 * Cloud Billing v1 test — against a running prod server (DEMO_MODE=on).
 *
 * Drives the real counter flow end to end, exactly like a restaurant:
 *   settings: GSTIN + invoice prefix validation (bad values rejected)
 *   order:    scan -> code -> cart -> send -> confirm -> preparing -> ready
 *   settle:   guards (pending / guest / bad mode / unknown order),
 *             invoice number format + sequential, totals match
 *             (subtotal + tax + service = total), CGST+SGST = tax,
 *             offer discount shown, double settle rejected,
 *             parallel settle of two orders -> distinct consecutive numbers
 *   bills:    admin bills list shows the settled bills, day totals split
 *             by payment mode, voided bills excluded from totals
 *   void:     settled bill voided with a reason keeps its invoice number,
 *             cannot be voided or settled again
 *   edges:    tax 0 -> bill still correct; no GSTIN -> single Tax line
 *
 * Invoice numbers are asserted relatively (previous + 1), never absolutely:
 * the counter persists across runs on a shared local server.
 *
 * Usage: node scripts/billing-test.mjs [http://localhost:3000]
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3000';
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, extra = '') {
  pass++;
  console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`);
}
function bad(name, detail) {
  fail++;
  failures.push(`${name}: ${detail}`);
  console.log(`  ✗ ${name} — ${detail}`);
}
function check(name, condition, detail = '') {
  condition ? ok(name, detail) : bad(name, detail || 'assertion failed');
}

function jar() {
  const store = new Map();
  return {
    header: () => [...store.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
    absorb(res) {
      for (const cookie of res.headers.getSetCookie?.() ?? []) {
        const [pair] = cookie.split(';');
        const idx = pair.indexOf('=');
        store.set(pair.slice(0, idx), pair.slice(idx + 1));
      }
    },
    get: (k) => store.get(k),
  };
}

async function call(method, path, { body, cookies, headers } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookies ? { cookie: cookies.header() } : {}),
      origin: BASE,
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  cookies?.absorb(res);
  let json = null;
  const text = await res.text();
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, json };
}

async function codeCard(waiterJar, tableNumber) {
  for (let i = 0; i < 10; i++) {
    const codes = await call('GET', '/api/waiter/codes', { cookies: waiterJar });
    const card = codes.json.data?.otps?.find(
      (o) => o.table_number === tableNumber && o.state === 'live',
    );
    if (card) return card;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

const today = () => new Date().toISOString().slice(0, 10);
const invNum = (invoiceNo) => Number(invoiceNo?.split('-').pop());

async function main() {
  console.log('Cloud Billing v1');

  const health = await call('GET', '/api/health');
  check('database reachable', health.json.ok === true, `mode=${health.json.mode}`);

  await call('POST', '/api/setup');

  const adminJar = jar();
  const adminLogin = await call('POST', '/api/staff/login', {
    body: { email: 'admin@spiceroute.test', password: 'Demo@1234' },
    cookies: adminJar,
  });
  check('admin login', adminLogin.json.ok === true);

  const waiterJar = jar();
  await call('POST', '/api/staff/login', {
    body: { email: 'waiter@spiceroute.test', password: 'Demo@1234' },
    cookies: waiterJar,
  });
  const kitchenJar = jar();
  await call('POST', '/api/staff/login', {
    body: { email: 'kitchen@spiceroute.test', password: 'Demo@1234' },
    cookies: kitchenJar,
  });

  // ---------------------------------------------------------------- settings
  console.log('\nSettings — GSTIN + invoice prefix');
  const badGstin = await call('POST', '/api/admin/settings', {
    body: { gstin: '123' },
    cookies: adminJar,
  });
  check('short GSTIN rejected', badGstin.status === 422, badGstin.json.error ?? '');
  const badGstin2 = await call('POST', '/api/admin/settings', {
    body: { gstin: '09ABCDE1234F1Z' },
    cookies: adminJar,
  });
  check('14-char GSTIN rejected', badGstin2.status === 422);
  const badPrefix = await call('POST', '/api/admin/settings', {
    body: { invoicePrefix: 'test!' },
    cookies: adminJar,
  });
  check('bad invoice prefix rejected', badPrefix.status === 422);

  const saved = await call('POST', '/api/admin/settings', {
    body: { gstin: '09ABCDE1234F1Z5', invoicePrefix: 'TEST' },
    cookies: adminJar,
  });
  check('valid GSTIN + prefix saved', saved.json.ok === true, saved.json.error ?? '');
  const settings = await call('GET', '/api/admin/settings', { cookies: adminJar });
  check(
    'GSTIN + prefix read back',
    settings.json.data?.restaurant?.gstin === '09ABCDE1234F1Z5' &&
      settings.json.data?.restaurant?.invoice_prefix === 'TEST',
    `gstin=${settings.json.data?.restaurant?.gstin} prefix=${settings.json.data?.restaurant?.invoice_prefix}`,
  );

  // ---------------------------------------------------------------- guest flow
  console.log('\nGuest flow — table 3');
  const tables = await call('GET', '/api/admin/tables', { cookies: adminJar });
  const table = tables.json.data?.tables?.find((t) => t.number === 3);
  const code = table?.table_code;
  check('table 3 code', Boolean(code));

  const guest = jar();
  await call('POST', '/api/public/session', { body: { table_code: code }, cookies: guest });
  const card = await codeCard(waiterJar, 3);
  check('code appears on the waiter board', Boolean(card?.code));
  const verify = await call('POST', '/api/public/verify-otp', {
    body: { table_code: code, code: card.code },
    cookies: guest,
  });
  check('guest verified', verify.json.ok === true);

  const menu = await call('GET', `/api/public/menu?t=${code}`);
  const items = (menu.json.data?.menu ?? []).flatMap((c) => c.items);
  const offerItem = items.find((i) => i.offer_active && i.effective_price < i.price && i.is_available);
  const plainItem = items.find((i) => !i.offer_active && i.is_available && i.effective_price > 0);
  check('offer item on the menu', Boolean(offerItem), offerItem?.name ?? '');
  check('plain item on the menu', Boolean(plainItem), plainItem?.name ?? '');

  async function placeOrder(item, qty) {
    const add = await call('POST', '/api/public/cart', {
      body: { table_code: code, op: 'add', payload: { menuItemId: item.id, qty } },
      cookies: guest,
    });
    if (!add.json.ok) throw new Error(`cart add failed: ${JSON.stringify(add.json)}`);
    const send = await call('POST', '/api/public/order', {
      body: { table_code: code, payload: {} },
      cookies: guest,
    });
    if (!send.json.ok) throw new Error(`order send failed: ${JSON.stringify(send.json)}`);
    return send.json.data.orderId;
  }

  async function driveToReady(orderId) {
    const confirm = await call('POST', '/api/waiter/order', {
      body: { orderId, action: 'confirm' },
      cookies: waiterJar,
    });
    if (!confirm.json.ok) throw new Error(`confirm failed: ${JSON.stringify(confirm.json)}`);
    const prep = await call('POST', '/api/kitchen/order', {
      body: { orderId, action: 'preparing' },
      cookies: kitchenJar,
    });
    if (!prep.json.ok) throw new Error(`preparing failed: ${JSON.stringify(prep.json)}`);
    const ready = await call('POST', '/api/kitchen/order', {
      body: { orderId, action: 'ready' },
      cookies: kitchenJar,
    });
    if (!ready.json.ok) throw new Error(`ready failed: ${JSON.stringify(ready.json)}`);
  }

  async function settle(orderId, mode, jarToUse = waiterJar) {
    return call('POST', '/api/waiter/settle', {
      body: { orderId, paymentMode: mode },
      cookies: jarToUse,
    });
  }

  // ---------------------------------------------------------------- settle guards
  console.log('\nSettle guards');
  const order1 = await placeOrder(offerItem, 2);
  check('order 1 placed (offer item x2)', Boolean(order1));

  const tooEarly = await settle(order1, 'cash');
  check('cannot settle a pending order', tooEarly.status === 409, tooEarly.json.error ?? '');
  const guestSettle = await call('POST', '/api/waiter/settle', {
    body: { orderId: order1, paymentMode: 'cash' },
  });
  check('guest cannot settle (no staff session)', guestSettle.status === 401);
  const kitchenSettle = await settle(order1, 'cash', kitchenJar);
  check('kitchen cannot settle (waiter/admin only)', kitchenSettle.status === 403);
  const badMode = await settle(order1, 'bitcoin');
  check('bad payment mode rejected', badMode.status === 422);
  const unknownOrder = await settle('00000000-0000-4000-8000-000000000000', 'cash');
  check('unknown order -> 404', unknownOrder.status === 404, unknownOrder.json.error ?? '');

  await driveToReady(order1);

  // ---------------------------------------------------------------- settle + invoice
  console.log('\nSettle + invoice');
  const settled1 = await settle(order1, 'upi');
  check('waiter settles with UPI', settled1.json.ok === true, settled1.json.error ?? '');
  const inv1 = settled1.json.data?.invoiceNo ?? '';
  check('invoice number format TEST-NNNN', /^TEST-\d{4}$/.test(inv1), inv1);
  check('payment mode recorded', settled1.json.data?.paymentMode === 'upi');
  check('settled_at recorded', Boolean(settled1.json.data?.settledAt));

  const bill1 = await call('GET', `/api/waiter/bill?id=${order1}`, { cookies: waiterJar });
  const c1 = bill1.json.data?.computed;
  check('bill loads', bill1.json.ok === true && Boolean(c1));
  check(
    'bill totals add up (subtotal + tax + service = total)',
    Math.abs(c1.subtotal + c1.tax + c1.serviceCharge - c1.total) < 0.01,
    `sub=${c1.subtotal} tax=${c1.tax} svc=${c1.serviceCharge} total=${c1.total}`,
  );
  check('offer discount shown', c1.discount > 0, `saved=${c1.discount}`);
  check('GSTIN bill splits CGST + SGST', c1.hasGstin === true && c1.cgst > 0 && c1.sgst > 0);
  check(
    'CGST + SGST equals the stored tax',
    Math.abs(c1.cgst + c1.sgst - c1.tax) < 0.01,
    `cgst=${c1.cgst} sgst=${c1.sgst} tax=${c1.tax}`,
  );
  check('round-off line present (0.00 on real bills)', c1.roundOff === 0, `roundOff=${c1.roundOff}`);
  check('bill is not a draft after settle', bill1.json.data?.isDraft === false);

  // UI endpoints — what the bill view, bills list and settings form use.
  console.log('\nUI endpoints — bill view');
  const billLinesOk =
    Array.isArray(c1.lines) &&
    c1.lines.length > 0 &&
    Math.abs(c1.lines.reduce((s, l) => s + l.amount, 0) - c1.subtotal) < 0.01 &&
    c1.lines.every((l) => typeof l.name === 'string' && l.qty > 0 && l.amount >= 0);
  check('bill view lines add up to the subtotal', billLinesOk, `${c1.lines?.length ?? 0} lines`);
  check('bill view carries the GSTIN split', c1.hasGstin === true && c1.cgst + c1.sgst === c1.tax);
  const guestBill = await call('GET', `/api/waiter/bill?id=${order1}`);
  check('guest cannot open a bill (no staff session)', guestBill.status === 401);
  const unknownBill = await call('GET', '/api/waiter/bill?id=00000000-0000-4000-8000-000000000000', {
    cookies: waiterJar,
  });
  check('unknown order bill -> 404', unknownBill.status === 404);

  const doubleSettle = await settle(order1, 'cash');
  check('double settle rejected', doubleSettle.status === 409, doubleSettle.json.error ?? '');

  // ---------------------------------------------------------------- sequential + parallel
  console.log('\nSequential + parallel settle');
  const order2 = await placeOrder(plainItem, 1);
  await driveToReady(order2);
  const settled2 = await settle(order2, 'cash');
  const inv2 = settled2.json.data?.invoiceNo ?? '';
  check(
    'second invoice is exactly previous + 1 (no gap)',
    invNum(inv2) === invNum(inv1) + 1,
    `${inv1} -> ${inv2}`,
  );

  const orderA = await placeOrder(plainItem, 1);
  const orderB = await placeOrder(offerItem, 1);
  await driveToReady(orderA);
  await driveToReady(orderB);
  const [settledA, settledB] = await Promise.all([settle(orderA, 'cash'), settle(orderB, 'card')]);
  const invA = settledA.json.data?.invoiceNo ?? '';
  const invB = settledB.json.data?.invoiceNo ?? '';
  const parallelNums = [invNum(invA), invNum(invB)].sort((a, b) => a - b);
  check(
    'parallel settle: both succeed with distinct consecutive numbers',
    settledA.json.ok === true &&
      settledB.json.ok === true &&
      parallelNums[0] === invNum(inv2) + 1 &&
      parallelNums[1] === invNum(inv2) + 2,
    `${invA} + ${invB} (after ${inv2})`,
  );

  // ---------------------------------------------------------------- bills list + void
  console.log('\nBills list + void');
  const billsRes = await call('GET', `/api/admin/bills?from=${today()}&to=${today()}`, {
    cookies: adminJar,
  });
  const bills = billsRes.json.data;
  const mine = [inv1, inv2, invA, invB];
  check(
    'bills list shows all settled invoices',
    mine.every((n) => bills?.bills?.some((b) => b.invoiceNo === n)),
    `${bills?.count ?? 0} bills today`,
  );
  check(
    'day totals split by payment mode',
    bills?.byMode?.upi?.count >= 1 && bills?.byMode?.cash?.count >= 2 && bills?.byMode?.card?.count >= 1,
    JSON.stringify(bills?.byMode),
  );
  check('grand total covers the settled bills', bills?.grandTotal >= 0);
  check(
    'grand total equals the sum of the live bills',
    Math.abs(
      (bills?.bills ?? []).filter((b) => !b.voidedAt).reduce((s, b) => s + b.total, 0) -
        (bills?.grandTotal ?? -1),
    ) < 0.01,
    `sum=${(bills?.bills ?? []).filter((b) => !b.voidedAt).reduce((s, b) => s + b.total, 0)} grand=${bills?.grandTotal}`,
  );
  check(
    'all three payment modes appear in the day totals',
    ['cash', 'upi', 'card'].every((m) => bills?.byMode?.[m] !== undefined),
    JSON.stringify(bills?.byMode),
  );

  const voided = await call('POST', '/api/waiter/void', {
    body: { orderId: order1, reason: 'Wrong items billed, re-billing the table' },
    cookies: waiterJar,
  });
  check('settled bill voided with a reason', voided.json.ok === true, voided.json.error ?? '');
  check('void keeps the invoice number', voided.json.data?.invoiceNo === inv1);

  const billsAfterVoid = await call('GET', `/api/admin/bills?from=${today()}&to=${today()}`, {
    cookies: adminJar,
  });
  const voidedRow = billsAfterVoid.json.data?.bills?.find((b) => b.invoiceNo === inv1);
  check('voided bill still listed with its number', Boolean(voidedRow?.voidedAt));
  check(
    'void reason recorded on the bill',
    voidedRow?.voidReason === 'Wrong items billed, re-billing the table',
    voidedRow?.voidReason ?? '',
  );
  check(
    'voided bill excluded from mode totals',
    billsAfterVoid.json.data?.byMode?.upi?.count === bills?.byMode?.upi?.count - 1 &&
      Math.abs(
        billsAfterVoid.json.data?.byMode?.upi?.total - (bills?.byMode?.upi?.total - c1.total),
      ) < 0.01,
    `upi ${bills?.byMode?.upi?.count} x ${bills?.byMode?.upi?.total} -> ${billsAfterVoid.json.data?.byMode?.upi?.count} x ${billsAfterVoid.json.data?.byMode?.upi?.total} (voided ${c1.total})`,
  );
  const voidAgain = await call('POST', '/api/waiter/void', {
    body: { orderId: order1, reason: 'again' },
    cookies: waiterJar,
  });
  check('double void rejected', voidAgain.status === 409);
  const settleVoided = await settle(order1, 'cash');
  check('voided bill cannot be settled again', settleVoided.status === 409);
  const voidNoReason = await call('POST', '/api/waiter/void', {
    body: { orderId: order2, reason: 'x' },
    cookies: waiterJar,
  });
  check('void needs a real reason', voidNoReason.status === 422);

  // ---------------------------------------------------------------- tax 0 + no GSTIN
  console.log('\nEdge cases — tax 0 and no GSTIN');
  await call('POST', '/api/admin/settings', { body: { taxPercent: 0 }, cookies: adminJar });
  const orderZero = await placeOrder(plainItem, 1);
  await driveToReady(orderZero);
  const settledZero = await settle(orderZero, 'cash');
  check('tax-0 order settles', settledZero.json.ok === true);
  const billZero = await call('GET', `/api/waiter/bill?id=${orderZero}`, { cookies: waiterJar });
  const cZero = billZero.json.data?.computed;
  check(
    'tax-0 bill is still correct (tax 0, total = subtotal + service)',
    cZero.tax === 0 && cZero.cgst === 0 && cZero.sgst === 0 &&
      Math.abs(cZero.subtotal + cZero.serviceCharge - cZero.total) < 0.01,
    `tax=${cZero.tax} total=${cZero.total}`,
  );
  await call('POST', '/api/admin/settings', { body: { taxPercent: 5 }, cookies: adminJar });

  // Settings form guard: saving settings WITHOUT the gstin field must not
  // wipe the GSTIN saved earlier (the form only sends it when touched).
  const stillThere = await call('GET', '/api/admin/settings', { cookies: adminJar });
  check(
    'settings save without gstin does not wipe the stored GSTIN',
    stillThere.json.data?.restaurant?.gstin === '09ABCDE1234F1Z5',
    `gstin=${stillThere.json.data?.restaurant?.gstin}`,
  );

  await call('POST', '/api/admin/settings', { body: { gstin: null }, cookies: adminJar });
  const orderNoGst = await placeOrder(plainItem, 1);
  await driveToReady(orderNoGst);
  const settledNoGst = await settle(orderNoGst, 'card');
  check('no-GSTIN order settles', settledNoGst.json.ok === true);
  const billNoGst = await call('GET', `/api/waiter/bill?id=${orderNoGst}`, { cookies: waiterJar });
  const cNoGst = billNoGst.json.data?.computed;
  check(
    'no-GSTIN bill shows a single Tax line (no CGST/SGST split)',
    cNoGst.hasGstin === false && cNoGst.cgst === 0 && cNoGst.sgst === 0 && cNoGst.tax > 0,
    `tax=${cNoGst.tax}`,
  );

  // ---------------------------------------------------------------- restore
  await call('POST', '/api/admin/settings', {
    body: { gstin: null, invoicePrefix: 'SPICE-ROUTE', taxPercent: 5 },
    cookies: adminJar,
  });
  const restored = await call('GET', '/api/admin/settings', { cookies: adminJar });
  check(
    'settings restored (no GSTIN, default prefix, tax 5)',
    restored.json.data?.restaurant?.gstin === null &&
      restored.json.data?.restaurant?.invoice_prefix === 'SPICE-ROUTE' &&
      Number(restored.json.data?.restaurant?.tax_percent) === 5,
  );

  // ---------------------------------------------------------------- summary
  console.log(`\n${'─'.repeat(52)}`);
  console.log(`  ${pass} passed · ${fail} failed`);
  if (fail) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  • ${f}`);
  }
  console.log('');
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error('\nBilling test crashed:', err);
  process.exit(1);
});
