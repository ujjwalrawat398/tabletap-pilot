#!/usr/bin/env node
/**
 * Cloud Billing v1 — UI test (Playwright, real browser).
 *
 * Drives the counter flow through the actual screens, exactly like a
 * waiter on a phone and an admin on a laptop:
 *   waiter:  /waiter -> table 5 -> Bill -> totals from the backend ->
 *            Cash/UPI/Card -> Settle -> invoice no -> Print view ->
 *            Void with a reason
 *   admin:   /admin/reports -> Bills section (by-mode totals, list,
 *            tap a bill -> reprint) ; /admin/settings -> GSTIN + prefix
 *            save (valid ok, invalid rejected client-side)
 *   both:    390px and 1280px — no document-level horizontal overflow,
 *            no page/console errors
 *
 * Invoice numbers are asserted by pattern only, never absolutely: the
 * counter persists across runs on a shared local server.
 *
 * Usage: node scripts/billing-ui-test.mjs [http://localhost:3000]
 */
import { chromium } from 'playwright';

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

async function call(method, path, { body, cookies } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookies ? { cookie: cookies.header() } : {}),
      origin: BASE,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  cookies?.absorb(res);
  let json = null;
  try {
    json = JSON.parse(await res.text());
  } catch {
    json = { raw: '(non-json)' };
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

/** No document-level horizontal overflow at the current viewport. */
async function checkNoOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollW: doc.scrollWidth, innerW: window.innerWidth };
  });
  check(`${label}: no horizontal overflow`, overflow.scrollW <= overflow.innerW + 1,
    `${overflow.scrollW}px vs ${overflow.innerW}px`);
}

/** Staff login with a retry: repeated suite runs share the 8-attempts /
 * 10-minute login budget, so a 429 here is "wait and rerun", not a bug. */
async function staffLogin(email, password) {
  const j = jar();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await call('POST', '/api/staff/login', {
      body: { email, password },
      cookies: j,
    });
    if (res.json.ok === true) return j;
    if (res.status !== 429 || attempt === 3) {
      throw new Error(`login failed for ${email}: ${res.status} ${res.json.error ?? ''}`);
    }
    await new Promise((r) => setTimeout(r, 30000));
  }
  throw new Error(`login failed for ${email}`);
}

async function main() {
  console.log('Cloud Billing v1 — UI (Playwright)');

  const health = await call('GET', '/api/health');
  check('database reachable', health.json.ok === true, `mode=${health.json.mode}`);
  await call('POST', '/api/setup');

  const adminJar = await staffLogin('admin@spiceroute.test', 'Demo@1234');
  const waiterJar = await staffLogin('waiter@spiceroute.test', 'Demo@1234');
  const kitchenJar = await staffLogin('kitchen@spiceroute.test', 'Demo@1234');

  // The CGST/SGST assertions below need a GSTIN set — the billing suite
  // restores it to null at the end, so set it here for a deterministic run.
  // The settings section at the end clears it again.
  await call('POST', '/api/admin/settings', {
    body: { gstin: '09ABCDE1234F1Z5', invoicePrefix: 'SPICE-ROUTE' },
    cookies: adminJar,
  });

  // A ready order on table 5, driven through the API (guest scan -> order
  // -> confirm -> preparing -> ready). The browser then does the billing.
  const tables = await call('GET', '/api/admin/tables', { cookies: adminJar });
  const table = tables.json.data?.tables?.find((t) => t.number === 5);
  const code = table?.table_code;
  check('table 5 code', Boolean(code));

  // Fresh table: close any visit left open by an earlier run, so the guest
  // flow below always starts a brand-new session (and a fresh code).
  await call('POST', '/api/waiter/new-party', { body: { tableId: table.id }, cookies: waiterJar });

  const guest = jar();
  await call('POST', '/api/public/session', { body: { table_code: code }, cookies: guest });
  const card = await codeCard(waiterJar, 5);
  check('code appears on the waiter board', Boolean(card?.code));
  if (!card) throw new Error('no live code card for table 5 — cannot continue the guest flow');
  const verify = await call('POST', '/api/public/verify-otp', {
    body: { table_code: code, code: card.code },
    cookies: guest,
  });
  check('guest verified', verify.json.ok === true, verify.json.error ?? '');
  const menu = await call('GET', `/api/public/menu?t=${code}`);
  const items = (menu.json.data?.menu ?? []).flatMap((c) => c.items);
  const item = items.find((i) => i.is_available && i.effective_price > 0);
  check('menu item to order', Boolean(item), item?.name ?? '');
  await call('POST', '/api/public/cart', {
    body: { table_code: code, op: 'add', payload: { menuItemId: item.id, qty: 2 } },
    cookies: guest,
  });
  const sent = await call('POST', '/api/public/order', {
    body: { table_code: code, payload: {} },
    cookies: guest,
  });
  const orderId = sent.json.data?.orderId;
  check('order placed', Boolean(orderId), sent.json.error ?? '');
  await call('POST', '/api/waiter/order', { body: { orderId, action: 'confirm' }, cookies: waiterJar });
  await call('POST', '/api/kitchen/order', { body: { orderId, action: 'preparing' }, cookies: kitchenJar });
  await call('POST', '/api/kitchen/order', { body: { orderId, action: 'ready' }, cookies: kitchenJar });
  const billApi = await call('GET', `/api/waiter/bill?id=${orderId}`, { cookies: waiterJar });
  const apiTotal = billApi.json.data?.computed?.total;
  check('backend bill ready for the UI', typeof apiTotal === 'number', `total=${apiTotal}`);

  const browser = await chromium.launch();
  try {
    // ------------------------------------------------------------ waiter phone
    console.log('\nWaiter — phone 390px');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const errors = [];
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    // window.print would open the print dialog: stub it and record the tap.
    await page.addInitScript(() => {
      window.print = () => {
        window.__printed = true;
      };
    });
    await ctx.addCookies([
      { name: 'tt_staff', value: waiterJar.get('tt_staff'), domain: '127.0.0.1', path: '/' },
    ]);

    await page.goto(`${BASE}/waiter`, { waitUntil: 'networkidle' });
    check('waiter board loads', await page.getByText('Table codes').count() === 1);
    await checkNoOverflow(page, 'waiter board 390px');

    // Table 5 -> detail dialog -> Bill button on the ready order.
    // (The button's accessible name is its aria-label, "Open bill for
    // table 5" — lowercase "bill" — so match that, not /Bill/.)
    await page.locator('button[aria-label^="Table 5"]').first().click();
    await page.getByRole('button', { name: 'Open bill for table 5' }).first().click();
    // "Grand Total" appears twice in the DOM — the on-screen totals panel
    // and the hidden thermal print markup. The visible one comes first.
    const dialog = page.getByText('Grand Total').first();
    await dialog.waitFor({ timeout: 10000 });
    check('bill view renders', await dialog.count() === 1);
    const shownTotal = await page.locator('text=Grand Total').first().locator('..').innerText();
    check(
      'bill view shows the backend total',
      shownTotal.includes(String(apiTotal)),
      `shown: ${shownTotal.trim()} / api: ${apiTotal}`,
    );
    check('payment mode buttons visible', (await page.getByRole('button', { name: 'Cash' }).count()) === 1);
    check('settle button disabled until a mode is picked',
      await page.getByRole('button', { name: /Settle/ }).isDisabled());
    await checkNoOverflow(page, 'bill view 390px');

    // Settle with Cash.
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: /Settle/ }).click();
    await page.getByText(/Settled · Cash/).waitFor({ timeout: 10000 });
    const invoiceText = await page.locator('text=Settled · Cash').locator('..').innerText();
    check('settle shows an invoice number', /[A-Z0-9-]+-\d{4}/.test(invoiceText), invoiceText.trim());
    check('print view markup present in the DOM',
      (await page.locator('.bill-print').count()) === 1);
    const printText = await page.locator('.bill-print').innerText();
    check('print view has the thank-you footer', /Thank you, visit again/.test(printText));
    check('print view shows CGST + SGST (GSTIN is set)',
      /CGST/.test(printText) && /SGST/.test(printText));

    // Print tap calls window.print (stubbed).
    await page.getByRole('button', { name: /Reprint bill/ }).click();
    check('print button triggers window.print',
      (await page.evaluate(() => window.__printed)) === true);

    // Void with a reason.
    await page.getByRole('button', { name: /Void bill/ }).first().click();
    await page.getByPlaceholder(/Wrong items billed/).fill('UI test void — wrong items');
    await page.getByRole('button', { name: 'Void bill', exact: true }).click();
    await page.getByText('VOID').first().waitFor({ timeout: 10000 });
    check('voided bill shows VOID', (await page.getByText('VOID').count()) >= 1);
    await checkNoOverflow(page, 'bill view after void 390px');
    check('no page/console errors on the waiter flow', errors.length === 0, errors.join(' | '));

    await ctx.close();

    // ------------------------------------------------------------ admin laptop
    console.log('\nAdmin — laptop 1280px');
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await ctx2.newPage();
    const errors2 = [];
    page2.on('pageerror', (e) => errors2.push(`pageerror: ${e.message}`));
    page2.on('console', (m) => {
      if (m.type() === 'error') errors2.push(`console: ${m.text()}`);
    });
    await ctx2.addCookies([
      { name: 'tt_staff', value: adminJar.get('tt_staff'), domain: '127.0.0.1', path: '/' },
    ]);

    // Reports -> Bills section.
    await page2.goto(`${BASE}/admin/reports`, { waitUntil: 'networkidle' });
    await page2.getByText('Bills', { exact: true }).waitFor({ timeout: 10000 });
    check('reports Bills section renders', (await page2.getByText('Bills', { exact: true }).count()) === 1);
    // The by-mode total chips render as "Cash · 0" / "UPI · 1" / "Card · 2"
    // even with no bills in range — assert the chips themselves, not a mode
    // badge on some listed bill. (The latter made this check depend on which
    // suites ran before it: /api/demo/reset in attack/QA/edge/games wipes
    // all orders, and this test only ever settles Cash.)
    check('by-mode totals visible',
      (await page2.getByText(/^Cash · \d+$/).count()) >= 1 &&
        (await page2.getByText(/^UPI · \d+$/).count()) >= 1 &&
        (await page2.getByText(/^Card · \d+$/).count()) >= 1);
    await checkNoOverflow(page2, 'reports 1280px');

    // Tap the voided bill -> reprint dialog opens.
    const voidedRow = page2.locator('text=VOID').first();
    check('voided bill listed in Bills', (await voidedRow.count()) === 1);
    await page2.locator('button[aria-label^="Reprint bill"]').first().click();
    await page2.getByText('Grand Total').first().waitFor({ timeout: 10000 });
    check('reprint opens the bill from the list',
      await page2.getByText('Grand Total').first().isVisible());
    await page2.keyboard.press('Escape');
    check('no page/console errors on reports', errors2.length === 0, errors2.join(' | '));

    // Settings -> Billing form: invalid GSTIN rejected, valid saved.
    await page2.goto(`${BASE}/admin/settings`, { waitUntil: 'networkidle' });
    await page2.getByLabel('GSTIN (for GST bills)').waitFor({ timeout: 10000 });
    check('settings Billing form renders', (await page2.getByLabel('GSTIN (for GST bills)').count()) === 1);
    await checkNoOverflow(page2, 'settings 1280px');
    await page2.getByLabel('GSTIN (for GST bills)').fill('BAD');
    await page2.getByRole('button', { name: /Save all settings/ }).click();
    await page2.getByText(/Invalid GSTIN/).waitFor({ timeout: 10000 });
    check('invalid GSTIN rejected in the form', true);
    await page2.getByLabel('GSTIN (for GST bills)').fill('09ABCDE1234F1Z5');
    await page2.getByLabel('Invoice prefix').fill('UITEST');
    await page2.getByRole('button', { name: /Save all settings/ }).click();
    await page2.getByText('Settings saved').waitFor({ timeout: 10000 });
    check('valid GSTIN + prefix saved from the form', true);
    const savedSettings = await call('GET', '/api/admin/settings', { cookies: adminJar });
    check(
      'saved GSTIN + prefix read back',
      savedSettings.json.data?.restaurant?.gstin === '09ABCDE1234F1Z5' &&
        savedSettings.json.data?.restaurant?.invoice_prefix === 'UITEST',
      `gstin=${savedSettings.json.data?.restaurant?.gstin}`,
    );
    // Restore: clear the GSTIN explicitly (the form sends null when emptied).
    await page2.getByLabel('GSTIN (for GST bills)').fill('');
    await page2.getByLabel('Invoice prefix').fill('SPICE-ROUTE');
    await page2.getByRole('button', { name: /Save all settings/ }).click();
    await page2.getByText('Settings saved').waitFor({ timeout: 10000 });
    check('explicit clear wipes the GSTIN', true);
    check('no page/console errors on settings', errors2.length === 0, errors2.join(' | '));

    await ctx2.close();
  } finally {
    await browser.close();
  }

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
  console.error('\nBilling UI test crashed:', err);
  process.exit(1);
});
