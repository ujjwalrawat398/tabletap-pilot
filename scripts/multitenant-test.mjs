#!/usr/bin/env node
/**
 * Multi-tenant regression tests: subscriptions + isolation.
 *
 *   node scripts/multitenant-test.mjs [http://127.0.0.1:3000]
 *
 * Expects a local server with DEMO_MODE=on (embedded PGlite). It resets the
 * demo database first, then drives subscription changes through the
 * TEST-ONLY demo endpoint /api/demo/subscription (the super admin lives in
 * a SEPARATE app now — this app has no /superadmin surface at all):
 *   0. proves the super admin surface is gone from this app (404s),
 *   1. creates a second restaurant via the demo endpoint,
 *   2. proves restaurant A and B cannot see or touch each other's data,
 *   3. cancels B and proves guest page + staff login + admin all stop,
 *   4. reactivates B and proves everything works again,
 *   5. expires B's plan and proves the same block, then restores it,
 *   6. final regression: Spice Route untouched.
 *
 * Restaurants are created with a unique slug per run so leftovers from an
 * earlier run never collide. Exit code 1 on any failure.
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3000';
const OWNER_PASSWORD = 'Test@1234';
const RUN = Date.now().toString(36);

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
        const i = pair.indexOf('=');
        store.set(pair.slice(0, i), pair.slice(i + 1));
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
  });
  cookies?.absorb(res);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text };
}

/** Test-only subscription driver (demo endpoint, refused on real Postgres). */
async function demo(op, fields = {}) {
  return call('POST', '/api/demo/subscription', { body: { op, ...fields } });
}

async function loginStaff(email, password) {
  const j = jar();
  const res = await call('POST', '/api/staff/login', { body: { email, password }, cookies: j });
  return { jar: j, res };
}

async function main() {
  console.log(`\nTableTap multi-tenant tests → ${BASE}\n`);
  await call('POST', '/api/demo/reset');
  await call('POST', '/api/demo/seed');

  // ---------------------------------------------------------------- 0. super admin is gone from this app
  console.log('0. No super admin surface in this app');
  const gonePage = await call('GET', '/superadmin');
  check('GET /superadmin is 404 (not a login page)', gonePage.status === 404, `status ${gonePage.status}`);
  const goneLogin = await call('GET', '/superadmin/login');
  check('GET /superadmin/login is 404', goneLogin.status === 404, `status ${goneLogin.status}`);
  const goneList = await call('GET', '/api/superadmin/list');
  check('GET /api/superadmin/list is 404', goneList.status === 404, `status ${goneList.status}`);
  const goneLoginApi = await call('POST', '/api/superadmin/login', {
    body: { email: 'superadmin@tabletap.test', password: 'x' },
  });
  check('POST /api/superadmin/login is 404', goneLoginApi.status === 404, `status ${goneLoginApi.status}`);
  const goneSeed = await call('POST', '/api/demo/seed-superadmin');
  check('POST /api/demo/seed-superadmin is 404', goneSeed.status === 404, `status ${goneSeed.status}`);

  const staffA = await loginStaff('admin@spiceroute.test', 'Demo@1234');
  check('demo admin (Spice Route) still signs in', staffA.res.status === 200, `status ${staffA.res.status}`);

  // ---------------------------------------------------------------- create restaurant B
  console.log('1. Onboard a second restaurant (demo endpoint)');
  const slugB = `test-dhaba-${RUN}`;
  const created = await demo('create', {
    name: 'Test Dhaba',
    slug: slugB,
    phone: '+91 90000 00000',
    ownerName: 'Test Owner',
    ownerEmail: `owner-${RUN}@test.local`,
    ownerPassword: OWNER_PASSWORD,
    planMonths: 12,
  });
  check('demo endpoint creates restaurant B', created.status === 200, `status ${created.status} ${created.json.error ?? ''}`);
  const restaurantB = created.json.data?.restaurantId;
  check('create returns the restaurant id', Boolean(restaurantB));

  const list = await demo('list');
  const rowB = (list.json.data?.restaurants ?? []).find((r) => r.id === restaurantB);
  const rowA = (list.json.data?.restaurants ?? []).find((r) => r.slug === 'spice-route');
  check('list shows both restaurants', Boolean(rowB) && Boolean(rowA));
  check('B is active with a 1-year plan', rowB?.status === 'active' && Boolean(rowB?.plan_ends_at), rowB?.status);

  const staffB = await loginStaff(`owner-${RUN}@test.local`, OWNER_PASSWORD);
  check('B owner signs in', staffB.res.status === 200, `status ${staffB.res.status}`);
  const overviewB = await call('GET', '/api/admin/overview', { cookies: staffB.jar });
  check('B owner can open their admin', overviewB.status === 200, `status ${overviewB.status}`);

  // ---------------------------------------------------------------- isolation
  console.log('2. Restaurant isolation (IDOR)');
  const tablesB = await call('GET', '/api/admin/tables', { cookies: staffB.jar });
  check('B sees no tables of its own yet', tablesB.status === 200 && tablesB.json.data?.tables?.length === 0);
  const tablesA = await call('GET', '/api/admin/tables', { cookies: staffA.jar });
  check('A still sees its own 10 tables', tablesA.json.data?.tables?.length === 10, `got ${tablesA.json.data?.tables?.length}`);
  const staffListB = await call('GET', '/api/admin/staff', { cookies: staffB.jar });
  const bStaffEmails = (staffListB.json.data?.staff ?? []).map((s) => s.email);
  check(
    'B staff list has only the B owner',
    bStaffEmails.length === 1 && bStaffEmails[0] === `owner-${RUN}@test.local`,
    bStaffEmails.join(','),
  );

  const menuA = await call('GET', '/api/admin/menu', { cookies: staffA.jar });
  const itemA = (menuA.json.data?.items ?? [])[0];
  check('A has a menu item to tamper with', Boolean(itemA?.id));
  if (itemA) {
    const tamper = await call('POST', '/api/admin/menu-item-delete', {
      body: { id: itemA.id },
      cookies: staffB.jar,
    });
    check(
      "B cannot delete A's menu item (tampered id)",
      tamper.status === 200 && tamper.json.data?.deleted === false,
      `status ${tamper.status} deleted=${tamper.json.data?.deleted}`,
    );
    const menuAAfter = await call('GET', '/api/admin/menu', { cookies: staffA.jar });
    const stillThere = (menuAAfter.json.data?.items ?? []).some((i) => i.id === itemA.id);
    check("A's menu item is still there", stillThere);
  }

  // B needs a table so the guest flow can be tested.
  const tableB = await call('POST', '/api/admin/table', {
    body: { number: 1, label: 'Table 1', seats: 4 },
    cookies: staffB.jar,
  });
  check('B owner creates a table', tableB.status === 200, `status ${tableB.status}`);
  const tablesB2 = await call('GET', '/api/admin/tables', { cookies: staffB.jar });
  const codeB = tablesB2.json.data?.tables?.[0]?.table_code;
  check('B table has a public code', Boolean(codeB));

  if (codeB) {
    const guestB = await call('GET', `/t/${codeB}`);
    check('guest page loads for active B', guestB.status === 200 && !guestB.text.includes('Subscription'));
    const homeB = await call('GET', `/api/public/home?t=${codeB}`);
    check('guest home API works for active B', homeB.status === 200, `status ${homeB.status}`);
  }

  // ---------------------------------------------------------------- cancel
  console.log('3. Cancel blocks everything, immediately');
  const cancelNoConfirm = await demo('set-status', {
    restaurantId: restaurantB,
    status: 'cancelled',
  });
  check('cancel without confirm is refused', cancelNoConfirm.status === 400, `status ${cancelNoConfirm.status}`);
  const cancelled = await demo('set-status', {
    restaurantId: restaurantB,
    status: 'cancelled',
    confirm: true,
    reason: 'non-payment (test)',
  });
  check('demo endpoint cancels B', cancelled.status === 200, `status ${cancelled.status} ${cancelled.json.error ?? ''}`);

  const loginBlocked = await loginStaff(`owner-${RUN}@test.local`, OWNER_PASSWORD);
  check(
    'B owner login is blocked after cancel',
    loginBlocked.res.status === 403 && loginBlocked.res.json.code === 'SUBSCRIPTION_INACTIVE',
    `status ${loginBlocked.res.status} code=${loginBlocked.res.json.code}`,
  );
  const adminBlocked = await call('GET', '/api/admin/overview', { cookies: staffB.jar });
  check('B old admin session is dead after cancel', adminBlocked.status === 401, `status ${adminBlocked.status}`);
  if (codeB) {
    const guestBlocked = await call('GET', `/t/${codeB}`);
    check(
      'guest page shows the inactive screen after cancel',
      guestBlocked.status === 200 && guestBlocked.text.includes('Subscription cancelled'),
    );
    const homeBlocked = await call('GET', `/api/public/home?t=${codeB}`);
    check(
      'guest home API is 403 after cancel',
      homeBlocked.status === 403 && homeBlocked.json.code === 'SUBSCRIPTION_INACTIVE',
      `status ${homeBlocked.status}`,
    );
    const menuBlocked = await call('GET', `/api/public/menu?t=${codeB}`);
    check(
      'guest menu API is 403 after cancel',
      menuBlocked.status === 403 && menuBlocked.json.code === 'SUBSCRIPTION_INACTIVE',
      `status ${menuBlocked.status}`,
    );
  }
  const listAfterCancel = await demo('list');
  const rowBCancelled = (listAfterCancel.json.data?.restaurants ?? []).find((r) => r.id === restaurantB);
  check('list shows B as cancelled', rowBCancelled?.status === 'cancelled', rowBCancelled?.status);

  // A is untouched by B's cancellation.
  const stillA = await loginStaff('admin@spiceroute.test', 'Demo@1234');
  check('Spice Route still signs in after B is cancelled', stillA.res.status === 200, `status ${stillA.res.status}`);

  // ---------------------------------------------------------------- reactivate
  console.log('4. Reactivate restores everything');
  const reactivated = await demo('set-status', {
    restaurantId: restaurantB,
    status: 'active',
    extendMonths: 12,
  });
  check('demo endpoint reactivates B', reactivated.status === 200, `status ${reactivated.status} ${reactivated.json.error ?? ''}`);
  const loginBack = await loginStaff(`owner-${RUN}@test.local`, OWNER_PASSWORD);
  check('B owner signs in again after reactivation', loginBack.res.status === 200, `status ${loginBack.res.status}`);
  if (codeB) {
    const guestBack = await call('GET', `/t/${codeB}`);
    check('guest page works again after reactivation', guestBack.status === 200 && !guestBack.text.includes('Subscription cancelled'));
  }

  // ---------------------------------------------------------------- expired plan
  console.log('5. Expired plan blocks like a cancel');
  const yesterday = new Date(Date.now() - 86400_000).toISOString();
  const expired = await demo('extend', {
    restaurantId: restaurantB,
    planEndsAt: yesterday,
  });
  check('demo endpoint can set a past end date (expiry)', expired.status === 200, `status ${expired.status}`);
  const loginExpired = await loginStaff(`owner-${RUN}@test.local`, OWNER_PASSWORD);
  check(
    'B owner login is blocked when the plan is expired',
    loginExpired.res.status === 403 && loginExpired.res.json.code === 'SUBSCRIPTION_INACTIVE',
    `status ${loginExpired.res.status}`,
  );
  if (codeB) {
    const guestExpired = await call('GET', `/t/${codeB}`);
    check(
      'guest page shows the expired screen',
      guestExpired.status === 200 && guestExpired.text.includes('Subscription expired'),
    );
  }
  const nextYear = new Date(Date.now() + 365 * 86400_000).toISOString();
  const renewed = await demo('extend', {
    restaurantId: restaurantB,
    planEndsAt: nextYear,
  });
  check('extending the plan restores B', renewed.status === 200, `status ${renewed.status}`);
  const loginRenewed = await loginStaff(`owner-${RUN}@test.local`, OWNER_PASSWORD);
  check('B owner signs in after renewal', loginRenewed.res.status === 200, `status ${loginRenewed.res.status}`);

  // ---------------------------------------------------------------- final regression
  console.log('6. Spice Route untouched at the end');
  const finalA = await loginStaff('admin@spiceroute.test', 'Demo@1234');
  const finalOverview = await call('GET', '/api/admin/overview', { cookies: finalA.jar });
  check('Spice Route admin overview still loads', finalOverview.status === 200, `status ${finalOverview.status}`);

  console.log('\n────────────────────────────────────────────────────');
  console.log(`  ${pass} passed · ${fail} failed`);
  if (fail) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  • ${f}`);
  }
  console.log('');
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error('Multi-tenant test crashed:', err);
  process.exit(1);
});
