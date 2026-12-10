#!/usr/bin/env node
/**
 * Adversarial attack tests — what an attacker would try.
 *
 *   node scripts/attack-test.mjs [http://127.0.0.1:3000]
 *
 * Expects a local server with DEMO_MODE=on (embedded PGlite). Covers:
 *   0. Super admin surface is gone from this app (all 404s).
 *   1. IDOR — tampered restaurant/table/order/staff ids across guest,
 *      waiter, kitchen and admin routes.
 *   2. Auth bypass — no cookie, wrong-role cookie.
 *   3. Session tampering — forged / edited cookies.
 *   4. SQL injection — payloads in login, demo subscription ops, ids, dates.
 *   5. XSS — script payloads in restaurant/menu/settings fields, then
 *      checking the rendered guest page for unescaped execution.
 *   6. CSRF — state-changing POSTs with a foreign Origin header.
 *   7. Rate limit / brute force — login + OTP verify limits.
 *   8. Direct API access — hidden/demo endpoints hit directly.
 *   9. One-tap demo login — token consumption: made-up / expired /
 *      reused / non-demo tokens are refused; a valid token signs the
 *      demo admin in exactly like a normal login.
 *
 * Every check prints PASS (blocked) or FAIL. Exit code 1 on any failure.
 * NOTE: this runs against the demo server only; demo endpoints are
 * intentionally open there (demoAllowed) and refused on real Postgres.
 * The super admin's own attack surface is covered by the separate admin
 * app's smoke test (scripts/smoke-test.mjs in tabletap-superadmin).
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3000';
const RUN = Date.now().toString(36);

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, extra = '') {
  pass++;
  console.log(`  ✓ PASS ${name}${extra ? ` — ${extra}` : ''}`);
}
function bad(name, detail) {
  fail++;
  failures.push(`${name}: ${detail}`);
  console.log(`  ✗ FAIL ${name} — ${detail}`);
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
    set: (k, v) => store.set(k, v),
  };
}

async function call(method, path, { body, cookies, headers, rawBody } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      ...(cookies ? { cookie: cookies.header() } : {}),
      origin: BASE,
      ...headers,
    },
    body: rawBody ?? (body ? JSON.stringify(body) : undefined),
  });
  cookies?.absorb(res);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function loginStaff(email, password) {
  const j = jar();
  const res = await call('POST', '/api/staff/login', { body: { email, password }, cookies: j });
  return { jar: j, res };
}

/** Test-only subscription driver (demo endpoint, refused on real Postgres). */
async function demo(op, fields = {}) {
  return call('POST', '/api/demo/subscription', { body: { op, ...fields } });
}

const SQLI = [
  `' OR '1'='1`,
  `' OR 1=1 --`,
  `'; DROP TABLE restaurants; --`,
  `1' UNION SELECT * FROM staff_profiles --`,
  `x' OR 'x'='x`,
];

async function main() {
  console.log(`\nTableTap attack tests → ${BASE}\n`);
  await call('POST', '/api/demo/reset');
  await call('POST', '/api/demo/seed');

  // ============================================================ 0. Super admin is gone
  console.log('0. Super admin surface is gone from this app');
  const g1 = await call('GET', '/superadmin');
  check('GET /superadmin is 404', g1.status === 404, `status ${g1.status}`);
  const g2 = await call('GET', '/api/superadmin/list');
  check('GET /api/superadmin/list is 404', g2.status === 404, `status ${g2.status}`);
  const g3 = await call('POST', '/api/superadmin/login', { body: { email: 'a@b.co', password: 'x' } });
  check('POST /api/superadmin/login is 404', g3.status === 404, `status ${g3.status}`);
  const g4 = await call('POST', '/api/demo/seed-superadmin');
  check('POST /api/demo/seed-superadmin is 404', g4.status === 404, `status ${g4.status}`);
  const g5 = await call('GET', '/superadmin', { cookies: (await loginStaff('admin@spiceroute.test', 'Demo@1234')).jar });
  check('staff cookie on /superadmin is still 404', g5.status === 404, `status ${g5.status}`);

  const staffA = await loginStaff('admin@spiceroute.test', 'Demo@1234');
  const staffB = await (async () => {
    const slug = `atk-dhaba-${RUN}`;
    const created = await demo('create', {
      name: 'Attack Dhaba',
      slug,
      ownerName: 'Attack Owner',
      ownerEmail: `owner-${RUN}@test.local`,
      ownerPassword: 'Test@1234',
      planMonths: 12,
    });
    if (created.status !== 200) {
      console.log('SETUP FAILED: create restaurant', created.status, created.json.error);
      process.exit(1);
    }
    return loginStaff(`owner-${RUN}@test.local`, 'Test@1234');
  })();
  const list = await demo('list');
  const restaurantB = (list.json.data?.restaurants ?? []).find((r) => r.slug === `atk-dhaba-${RUN}`)?.id;
  const restaurantA = (list.json.data?.restaurants ?? []).find((r) => r.slug === 'spice-route')?.id;

  // A-owned ids for tampering targets
  const tablesA = (await call('GET', '/api/admin/tables', { cookies: staffA.jar })).json.data?.tables ?? [];
  const staffListA = (await call('GET', '/api/admin/staff', { cookies: staffA.jar })).json.data?.staff ?? [];
  const menuA = (await call('GET', '/api/admin/menu', { cookies: staffA.jar })).json.data ?? {};
  const itemA = (menuA.items ?? [])[0];
  const catA = (menuA.categories ?? [])[0];

  // ============================================================ 1. IDOR
  console.log('1. IDOR — tampered ids across roles');
  // B admin tries A's objects
  const t1 = await call('POST', '/api/admin/table-delete', { body: { id: tablesA[0]?.id }, cookies: staffB.jar });
  check("B admin cannot delete A's table", t1.status === 200 && t1.json.data?.deleted === false, `status ${t1.status} deleted=${t1.json.data?.deleted}`);
  const t2 = await call('POST', '/api/admin/menu-item-delete', { body: { id: itemA?.id }, cookies: staffB.jar });
  check("B admin cannot delete A's menu item", t2.status === 200 && t2.json.data?.deleted === false, `status ${t2.status}`);
  const t3 = await call('POST', '/api/admin/staff-update', {
    body: { id: staffListA.find((s) => s.role === 'waiter')?.id, fullName: 'PWNED' },
    cookies: staffB.jar,
  });
  check("B admin cannot rename A's waiter (404)", t3.status === 404, `status ${t3.status}`);
  const staffListAAfter = (await call('GET', '/api/admin/staff', { cookies: staffA.jar })).json.data?.staff ?? [];
  const waiterAAfter = staffListAAfter.find((s) => s.role === 'waiter');
  check(
    "A's waiter name is unchanged after the tamper",
    waiterAAfter?.full_name === staffListA.find((s) => s.role === 'waiter')?.full_name,
    `now: ${waiterAAfter?.full_name}`,
  );
  // Honest-404 gaps: foreign ids must not return "saved/updated" either.
  const t3b = await call('POST', '/api/admin/sold-out', { body: { itemId: itemA?.id, isAvailable: false }, cookies: staffB.jar });
  check("B admin sold-out on A's item is 404", t3b.status === 404, `status ${t3b.status}`);
  const t3c = await call('POST', '/api/admin/offer', { body: { itemId: itemA?.id, offerPrice: 1, offerStart: null, offerEnd: null }, cookies: staffB.jar });
  check("B admin offer on A's item is 404", t3c.status === 404, `status ${t3c.status}`);
  const t3d = await call('POST', '/api/admin/table', { body: { id: tablesA[0]?.id, number: 99, seats: 4 }, cookies: staffB.jar });
  check("B admin table update on A's table is 404", t3d.status === 404, `status ${t3d.status}`);
  const t3e = await call('POST', '/api/admin/menu-item', {
    body: { id: itemA?.id, categoryId: catA?.id, name: 'PWNED', price: 1 },
    cookies: staffB.jar,
  });
  check("B admin menu-item save on A's item is 404", t3e.status === 404, `status ${t3e.status}`);
  const t3f = await call('POST', '/api/admin/menu-category', {
    body: { id: catA?.id, name: 'PWNED', sortOrder: 0 },
    cookies: staffB.jar,
  });
  check("B admin category save on A's category is 404", t3f.status === 404, `status ${t3f.status}`);
  const t3g = await call('POST', '/api/admin/menu-item', {
    body: { categoryId: catA?.id, name: 'Cross-cat item', price: 10 },
    cookies: staffB.jar,
  });
  check("B admin cannot create an item under A's category (404)", t3g.status === 404, `status ${t3g.status}`);
  const t4 = await call('POST', '/api/admin/staff-delete', { body: { id: staffListA[1]?.id }, cookies: staffB.jar });
  check("B admin cannot delete A's staff", t4.status === 200 && t4.json.data?.deleted === false, `status ${t4.status}`);
  const t5 = await call('GET', `/api/admin/restaurant?id=${restaurantA}`, { cookies: staffB.jar });
  check('no admin endpoint serves another restaurant by id', t5.status === 404, `status ${t5.status}`);
  // B waiter tries A's waiter actions (needs a waiter login for B)
  const waiterB = await (async () => {
    const created = await call('POST', '/api/admin/staff', {
      body: { email: `waiter-${RUN}@test.local`, password: 'Test@1234', fullName: 'B Waiter', role: 'waiter' },
      cookies: staffB.jar,
    });
    if (created.status !== 200) return null;
    return loginStaff(`waiter-${RUN}@test.local`, 'Test@1234');
  })();
  if (waiterB) {
    const t6 = await call('POST', '/api/waiter/call', {
      body: { callId: '00000000-0000-4000-8000-000000000000' },
      cookies: waiterB.jar,
    });
    check("B waiter cannot handle a foreign call id", t6.status === 404 || t6.status === 400 || t6.status === 409, `status ${t6.status}`);
    const t7 = await call('POST', '/api/waiter/close-session', {
      body: { sessionId: '00000000-0000-4000-8000-000000000001', reason: 'test' },
      cookies: waiterB.jar,
    });
    check("B waiter cannot close a foreign session", t7.status === 404 || t7.status === 400, `status ${t7.status}`);
  } else {
    bad('setup: B waiter login', 'could not create B waiter');
  }
  // Guest: someone else's table code is a capability, but a made-up code must 404
  const t8 = await call('GET', '/api/public/home?t=zzzzzzzzzzzzzzzzzzzzzzzz');
  check('made-up table code is 404', t8.status === 404, `status ${t8.status}`);
  const t9 = await call('GET', `/api/public/state?t=${tablesA[0]?.table_code ?? 'x'}`);
  check('guest state needs a session (no leak without code)', t9.status === 200 && t9.json.data?.needs_code === true, `status ${t9.status}`);
  // Demo subscription endpoint: invalid / foreign ids
  const t10 = await demo('set-status', {
    restaurantId: '00000000-0000-4000-8000-000000000099',
    status: 'cancelled',
    confirm: true,
  });
  check('set-status on unknown restaurant is 404', t10.status === 404, `status ${t10.status}`);
  const t11 = await demo('set-status', { restaurantId: restaurantA, status: 'hacked' });
  check('invalid status value is rejected (422)', t11.status === 422, `status ${t11.status}`);

  // ============================================================ 2. Auth bypass
  console.log('2. Auth bypass / privilege escalation');
  const noCookie = jar();
  for (const [label, method, path, body] of [
    ['admin overview (GET)', 'GET', '/api/admin/overview'],
    ['admin settings save (POST)', 'POST', '/api/admin/settings', { name: 'PWNED' }],
    ['admin staff list (GET)', 'GET', '/api/admin/staff'],
    ['waiter codes (GET)', 'GET', '/api/waiter/codes'],
    ['kitchen board (GET)', 'GET', '/api/kitchen/board'],
    ['staff me (GET)', 'GET', '/api/staff/me'],
  ]) {
    const r = await call(method, path, { body, cookies: noCookie });
    check(`${label} without a cookie is 401`, r.status === 401, `status ${r.status}`);
  }

  // ============================================================ 3. Session tampering
  console.log('3. Session tampering');
  const forged = jar();
  forged.set('tt_staff', 'forged.payload.here');
  const s1 = await call('GET', '/api/staff/me', { cookies: forged });
  check('forged staff cookie is rejected', s1.status === 401, `status ${s1.status}`);
  // flip one character inside a real signed cookie
  const tampered = jar();
  const realCookie = staffA.jar.get('tt_staff') ?? '';
  const flipped = realCookie.slice(0, 10) + (realCookie[10] === 'A' ? 'B' : 'A') + realCookie.slice(11);
  tampered.set('tt_staff', flipped);
  const s2 = await call('GET', '/api/staff/me', { cookies: tampered });
  check('edited staff cookie (bad signature) is rejected', s2.status === 401, `status ${s2.status}`);

  // ============================================================ 4. SQL injection
  console.log('4. SQL injection');
  for (const payload of SQLI) {
    const r = await call('POST', '/api/staff/login', { body: { email: payload, password: 'x' } });
    // zod email validation rejects these before any DB query (422) — blocked either way
    check(`login email ${JSON.stringify(payload.slice(0, 18))} → blocked, no SQL error`, (r.status === 401 || r.status === 422) && !/syntax error|pg_|sql/i.test(r.json.error ?? ''), `status ${r.status} err=${r.json.error}`);
  }
  for (const payload of SQLI.slice(0, 3)) {
    const r = await demo('create', {
      name: payload,
      slug: `sqli-${RUN}`,
      ownerName: 'Test Owner',
      ownerEmail: `s${RUN}@t.local`,
      ownerPassword: 'Test@1234',
      planMonths: 12,
    });
    // name with quotes must either be rejected (422) or stored harmlessly — never a 500 SQL error
    check(`restaurant name ${JSON.stringify(payload.slice(0, 18))} → no SQL error`, r.status !== 500 && !/syntax error/i.test(r.json.error ?? ''), `status ${r.status}`);
  }
  const injId = await demo('set-status', { restaurantId: `' OR '1'='1`, status: 'cancelled', confirm: true });
  check('SQLi in restaurant id is rejected (422)', injId.status === 422, `status ${injId.status}`);
  const injDate = await call('GET', `/api/admin/reports?from=' OR 1=1 --&to=2026-12-09`, { cookies: staffA.jar });
  check('SQLi in report dates does not leak/error', injDate.status !== 500 && !/syntax error/i.test(injDate.json.error ?? ''), `status ${injDate.status}`);

  // ============================================================ 5. XSS
  console.log('5. XSS — stored payloads in restaurant/menu/settings');
  const xss = `<script>alert('xss')</script><img src=x onerror=alert(2)><svg onload=alert(3)>`;
  const catX = await call('POST', '/api/admin/menu-category', {
    body: { name: xss.slice(0, 80), sortOrder: 99 },
    cookies: staffB.jar,
  });
  check('XSS category name accepted-but-stored (validation allows text)', catX.status === 200, `status ${catX.status}`);
  const itemX = catX.status === 200
    ? await call('POST', '/api/admin/menu-item', {
        body: { categoryId: catX.json.data?.id, name: xss.slice(0, 80), price: 10 },
        cookies: staffB.jar,
      })
    : null;
  check('XSS menu item accepted-but-stored', itemX?.status === 200, `status ${itemX?.status}`);
  // read the guest menu page HTML and confirm the payload is escaped, never raw
  const tablesB = (await call('GET', '/api/admin/tables', { cookies: staffB.jar })).json.data?.tables ?? [];
  if (!tablesB.length) {
    await call('POST', '/api/admin/table', { body: { number: 1, label: 'T1', seats: 4 }, cookies: staffB.jar });
  }
  const tablesB2 = (await call('GET', '/api/admin/tables', { cookies: staffB.jar })).json.data?.tables ?? [];
  const codeB = tablesB2[0]?.table_code;
  if (codeB) {
    const menuPage = await call('GET', `/t/${codeB}/menu`);
    const rawScript = menuPage.text.includes('<script>alert');
    const rawOnerror = menuPage.text.includes('onerror=alert(2)');
    const rawSvg = menuPage.text.includes('<svg onload=alert(3)>');
    check('guest menu HTML has no raw <script> payload', !rawScript);
    check('guest menu HTML has no raw onerror payload', !rawOnerror);
    check('guest menu HTML has no raw svg-onload payload', !rawSvg);
    const escaped = menuPage.text.includes('&lt;script&gt;') || menuPage.text.includes('alert(&#x27;xss&#x27;)') || !menuPage.text.includes("alert('xss')");
    check('payload appears only escaped (or not at all) in HTML', escaped);
  } else {
    bad('setup: B table code for XSS page check', 'no code');
  }
  // restaurant name with script payload via B admin settings → guest page
  const xssName = await call('POST', '/api/admin/settings', {
    body: { name: `<script>alert(9)</script> Cafe` },
    cookies: staffB.jar,
  });
  check('XSS restaurant name save accepted (or rejected) without error', xssName.status === 200 || xssName.status === 422, `status ${xssName.status}`);
  if (codeB && xssName.status === 200) {
    const guestPage = await call('GET', `/t/${codeB}`);
    check('guest page has no raw <script>alert(9) payload', !guestPage.text.includes('<script>alert(9)'), `status ${guestPage.status}`);
  }

  // ============================================================ 6. CSRF
  console.log('6. CSRF — foreign Origin on state-changing POSTs');
  const evil = { origin: 'https://evil.example' };
  const c2 = await call('POST', '/api/admin/settings', {
    body: { name: 'PWNED' },
    cookies: staffA.jar,
    headers: evil,
  });
  check('settings save with foreign Origin is blocked (403)', c2.status === 403, `status ${c2.status}`);
  const c3 = await call('POST', '/api/staff/login', {
    body: { email: 'admin@spiceroute.test', password: 'Demo@1234' },
    headers: evil,
  });
  check('login with foreign Origin is blocked (403)', c3.status === 403, `status ${c3.status}`);

  // ============================================================ 7. Rate limits
  console.log('7. Rate limit / brute force');
  const bruteEmail = `brute-${RUN}@test.local`;
  let lastStatus = 0;
  for (let i = 0; i < 10; i++) {
    const r = await call('POST', '/api/staff/login', { body: { email: bruteEmail, password: 'Wrong@1234' } });
    lastStatus = r.status;
  }
  check('10 wrong logins → rate limited (429)', lastStatus === 429, `last status ${lastStatus}`);

  // ============================================================ 8. Direct API access
  console.log('8. Direct API access to hidden/demo endpoints');
  const d1 = await call('GET', '/api/cron/housekeeping');
  // 503 = no secret configured at all; 403 = a secret exists (local
  // ensure-secret.mjs generates one) and none was provided. Both blocked.
  check('cron without secret is blocked (403 or 503)', d1.status === 403 || d1.status === 503, `status ${d1.status}`);
  const d2 = await call('GET', '/api/cron/housekeeping', { headers: { authorization: 'Bearer wrong' } });
  check('cron with wrong secret is 403', d2.status === 403, `status ${d2.status}`);
  const d3 = await call('GET', '/api/setup');
  check('/api/setup is demo-gated (200 only in demo mode, noted)', d3.status === 200 || d3.status === 403, `status ${d3.status}`);
  const d4 = await call('POST', '/api/demo/seed-superadmin');
  check('demo seed-superadmin is gone (404)', d4.status === 404, `status ${d4.status}`);
  const d5 = await call('GET', '/api/staff/me', { headers: { cookie: 'tt_staff=none' } });
  check('empty/garbage cookie on /me is 401', d5.status === 401, `status ${d5.status}`);

  // ============================================================ 9. One-tap demo login
  console.log('9. One-tap demo login — token consumption');
  async function mintDemoToken(restaurantId, expiresInSeconds = 60) {
    return call('POST', '/api/demo/demo-login-token', { body: { restaurantId, expiresInSeconds } });
  }
  const loc = (res) => res.headers.get('location') ?? '';
  const d9a = await call('GET', '/staff/demo-login');
  check('demo-login without a token redirects to staff login', [303, 307].includes(d9a.status) && loc(d9a).includes('/staff/login'), `status ${d9a.status} loc=${loc(d9a)}`);
  const d9b = await call('GET', `/staff/demo-login?token=${'A'.repeat(43)}`);
  check('demo-login with a made-up token redirects to staff login', [303, 307].includes(d9b.status) && loc(d9b).includes('/staff/login'), `status ${d9b.status}`);
  const d9c = await call('GET', `/staff/demo-login?token=${encodeURIComponent(`' OR '1'='1`)}`);
  check('demo-login with an SQLi token redirects (no 500)', [303, 307].includes(d9c.status), `status ${d9c.status}`);

  // valid token → signed in as the demo admin, exactly like a normal login
  const minted = await mintDemoToken(restaurantA);
  check('test endpoint mints a token for Spice Route', minted.status === 200 && Boolean(minted.json.data?.token), `status ${minted.status} ${minted.json.error ?? ''}`);
  const demoJar = jar();
  const d9d = await call('GET', `/staff/demo-login?token=${minted.json.data?.token}`, { cookies: demoJar });
  check('valid demo token redirects to the admin overview', [303, 307].includes(d9d.status) && loc(d9d).endsWith('/admin/overview'), `status ${d9d.status} loc=${loc(d9d)}`);
  check('valid demo token sets the staff cookie', Boolean(demoJar.get('tt_staff')), `cookie=${(demoJar.get('tt_staff') ?? '').slice(0, 12)}…`);
  const d9e = await call('GET', '/api/admin/overview', { cookies: demoJar });
  check(
    'demo-token session is the demo admin on Spice Route',
    d9e.status === 200 && d9e.json.data?.user?.email === 'admin@spiceroute.test' && d9e.json.data?.user?.restaurant_id === restaurantA,
    `status ${d9e.status} email=${d9e.json.data?.user?.email}`,
  );
  const d9f = await call('GET', '/admin/overview', { cookies: demoJar });
  check('demo-token session opens the overview page', d9f.status === 200, `status ${d9f.status}`);

  // reuse → rejected
  const d9g = await call('GET', `/staff/demo-login?token=${minted.json.data?.token}`, { cookies: jar() });
  check('the same token used twice is rejected', [303, 307].includes(d9g.status) && loc(d9g).includes('/staff/login'), `status ${d9g.status}`);

  // expired → rejected
  const mintedExpired = await mintDemoToken(restaurantA, -60);
  const d9h = await call('GET', `/staff/demo-login?token=${mintedExpired.json.data?.token}`, { cookies: jar() });
  check('an expired demo token is rejected', [303, 307].includes(d9h.status) && loc(d9h).includes('/staff/login'), `status ${d9h.status}`);

  // non-demo restaurant → rejected, and no session is created
  const mintedB = await mintDemoToken(restaurantB);
  check('test endpoint mints a token for restaurant B', mintedB.status === 200 && Boolean(mintedB.json.data?.token), `status ${mintedB.status}`);
  const bJar = jar();
  const d9i = await call('GET', `/staff/demo-login?token=${mintedB.json.data?.token}`, { cookies: bJar });
  check('a token for a non-demo restaurant is rejected', [303, 307].includes(d9i.status) && loc(d9i).includes('/staff/login'), `status ${d9i.status}`);
  check('rejected non-demo token sets no staff cookie', !bJar.get('tt_staff'));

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
  console.error('Attack test crashed:', err);
  process.exit(1);
});
