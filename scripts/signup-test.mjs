#!/usr/bin/env node
/**
 * Signup + approval regression tests.
 *
 *   node scripts/signup-test.mjs [http://127.0.0.1:3000]
 *
 * Expects a local server with DEMO_MODE=on (embedded PGlite). It resets
 * the demo database first, then drives the public signup flow and the
 * approve/reject decisions through the TEST-ONLY demo endpoint
 * /api/demo/subscription (the super admin lives in a SEPARATE app — the
 * approve/reject cases here mirror what it does):
 *   1. signup validation (bad email / short password / bad slug),
 *   2. happy-path signup is pending, not active,
 *   3. duplicate slug / duplicate email both get the SAME generic 409,
 *   4. pending gating: guest menu/state/home 403, staff login 403
 *      PENDING_APPROVAL, guest landing shows "Approval pending",
 *   5. approve activates login + guest flow (12-month plan),
 *   6. isolation: pending A cannot touch B, B cannot touch A's staff,
 *   7. reject removes the signup (login 401, gone from list); approve /
 *      reject of non-pending or unknown ids are refused,
 *   8. XSS payloads in names are stored harmlessly (never raw in HTML),
 *   9. signup rate limit (5/hour/IP) trips with 429,
 *  10. foreign-Origin POST is rejected (CSRF),
 *  11. homepage + staff login link to /signup; /signup page loads.
 *
 * Exit code 1 on any failure.
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3000';
const OWNER_PASSWORD = 'Owner@1234';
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

async function signup(body, extraHeaders) {
  return call('POST', '/api/public/signup', { body, headers: extraHeaders });
}

async function loginStaff(email, password) {
  const j = jar();
  const res = await call('POST', '/api/staff/login', { body: { email, password }, cookies: j });
  return { jar: j, res };
}

function signupBody(slug, email, overrides = {}) {
  return {
    name: 'Test Signup Dhaba',
    slug,
    phone: '+91 90000 00000',
    address: '1 Test Road, Agra',
    ownerName: 'Test Owner',
    ownerEmail: email,
    ownerPassword: OWNER_PASSWORD,
    ...overrides,
  };
}

async function main() {
  console.log(`\nTableTap signup + approval tests → ${BASE}\n`);
  await call('POST', '/api/demo/reset');
  await call('POST', '/api/demo/seed');

  // ---------------------------------------------------------------- 1. validation
  console.log('1. Signup validation');
  const badEmail = await signup(signupBody(`v-${RUN}`, 'not-an-email'));
  check('bad email is 422', badEmail.status === 422, `status ${badEmail.status}`);
  const shortPw = await signup(
    signupBody(`v-${RUN}`, `v-${RUN}@test.local`, { ownerPassword: 'short' }),
  );
  check('short password is 422', shortPw.status === 422, `status ${shortPw.status}`);
  const badSlug = await signup(signupBody('Bad Slug!!', `v-${RUN}@test.local`));
  check('bad slug is 422', badSlug.status === 422, `status ${badSlug.status}`);
  const noName = await signup(signupBody(`v-${RUN}`, `v-${RUN}@test.local`, { name: '' }));
  check('missing name is 422', noName.status === 422, `status ${noName.status}`);

  // ---------------------------------------------------------------- 2. happy path signup
  console.log('2. Happy-path signup is pending');
  const slugA = `signup-a-${RUN}`;
  const emailA = `signup-a-${RUN}@test.local`;
  const createdA = await signup(signupBody(slugA, emailA));
  check('signup returns 200 pending', createdA.status === 200 && createdA.json.data?.status === 'pending', `status ${createdA.status} ${createdA.json.error ?? ''}`);
  const restaurantA = createdA.json.data?.restaurantId;
  check('signup returns the restaurant id', Boolean(restaurantA));
  const listA = await demo('list');
  const rowA = (listA.json.data?.restaurants ?? []).find((r) => r.id === restaurantA);
  check('list shows the signup as pending', rowA?.approval_status === 'pending', `approval_status=${rowA?.approval_status}`);

  // ---------------------------------------------------------------- 3. duplicates
  console.log('3. Duplicate slug / email — one generic error');
  const dupSlug = await signup(signupBody(slugA, `other-${RUN}@test.local`));
  check('duplicate slug is 409', dupSlug.status === 409, `status ${dupSlug.status}`);
  const dupEmail = await signup(signupBody(`other-${RUN}`, emailA));
  check('duplicate email is 409', dupEmail.status === 409, `status ${dupEmail.status}`);
  check(
    'both duplicates return the SAME message (no leakage)',
    dupSlug.json.error === dupEmail.json.error,
    `${dupSlug.json.error} vs ${dupEmail.json.error}`,
  );

  // ---------------------------------------------------------------- 4. pending gating
  console.log('4. Pending restaurant is fully blocked');
  const tableA = await demo('table', { restaurantId: restaurantA, number: 1 });
  const codeA = tableA.json.data?.tableCode;
  check('test table created for the pending restaurant', Boolean(codeA));
  if (codeA) {
    const menuBlocked = await call('GET', `/api/public/menu?t=${codeA}`);
    check(
      'guest menu API is 403 PENDING_APPROVAL',
      menuBlocked.status === 403 && menuBlocked.json.code === 'PENDING_APPROVAL',
      `status ${menuBlocked.status} code=${menuBlocked.json.code}`,
    );
    const stateBlocked = await call('GET', `/api/public/state?t=${codeA}`);
    check('guest state API is 403', stateBlocked.status === 403, `status ${stateBlocked.status}`);
    const homeBlocked = await call('GET', `/api/public/home?t=${codeA}`);
    check('guest home API is 403', homeBlocked.status === 403, `status ${homeBlocked.status}`);
    const pageBlocked = await call('GET', `/t/${codeA}`);
    check(
      'guest landing shows the Approval pending screen',
      pageBlocked.status === 200 && pageBlocked.text.includes('Approval pending'),
      `status ${pageBlocked.status}`,
    );
  }
  const loginPending = await loginStaff(emailA, OWNER_PASSWORD);
  check(
    'pending owner login is 403 PENDING_APPROVAL',
    loginPending.res.status === 403 && loginPending.res.json.code === 'PENDING_APPROVAL',
    `status ${loginPending.res.status} code=${loginPending.res.json.code}`,
  );

  // ---------------------------------------------------------------- 5. approve
  console.log('5. Approve activates login + guest flow');
  const approved = await demo('approve', { restaurantId: restaurantA });
  check('demo endpoint approves the signup', approved.status === 200, `status ${approved.status} ${approved.json.error ?? ''}`);
  const listA2 = await demo('list');
  const rowA2 = (listA2.json.data?.restaurants ?? []).find((r) => r.id === restaurantA);
  check(
    'approved restaurant is active with a 12-month plan',
    rowA2?.approval_status === 'approved' && rowA2?.status === 'active' && Boolean(rowA2?.plan_ends_at),
    `approval=${rowA2?.approval_status} status=${rowA2?.status}`,
  );
  const loginA = await loginStaff(emailA, OWNER_PASSWORD);
  check('approved owner signs in', loginA.res.status === 200, `status ${loginA.res.status}`);
  if (codeA) {
    const menuOk = await call('GET', `/api/public/menu?t=${codeA}`);
    check('guest menu API works after approval', menuOk.status === 200, `status ${menuOk.status}`);
    const pageOk = await call('GET', `/t/${codeA}`);
    check(
      'guest landing no longer shows the pending screen',
      pageOk.status === 200 && !pageOk.text.includes('Approval pending'),
      `status ${pageOk.status}`,
    );
  }
  const approveAgain = await demo('approve', { restaurantId: restaurantA });
  check('approving an approved restaurant is 409', approveAgain.status === 409, `status ${approveAgain.status}`);
  const approveUnknown = await demo('approve', { restaurantId: '00000000-0000-4000-8000-000000000000' });
  check('approving an unknown id is 404', approveUnknown.status === 404, `status ${approveUnknown.status}`);

  // ---------------------------------------------------------------- 6. isolation
  console.log('6. Isolation — pending A cannot touch B, B cannot touch A');
  const slugB = `signup-b-${RUN}`;
  const emailB = `signup-b-${RUN}@test.local`;
  const createdB = await demo('create', {
    name: 'Test Dhaba B',
    slug: slugB,
    phone: '+91 90000 00000',
    ownerName: 'B Owner',
    ownerEmail: emailB,
    ownerPassword: OWNER_PASSWORD,
    planMonths: 12,
  });
  const restaurantB = createdB.json.data?.restaurantId;
  check('second restaurant B created (approved directly)', createdB.status === 200 && Boolean(restaurantB));
  const staffB = await loginStaff(emailB, OWNER_PASSWORD);
  check('B owner signs in', staffB.res.status === 200, `status ${staffB.res.status}`);
  if (restaurantB && restaurantA) {
    const staffAList = (await call('GET', '/api/admin/staff', { cookies: loginA.jar })).json.data?.staff ?? [];
    const ownerAId = staffAList.find((s) => s.email === emailA)?.id;
    check('A staff list has its owner', Boolean(ownerAId));
    if (ownerAId) {
      const tamper = await call('POST', '/api/admin/staff-update', {
        body: { id: ownerAId, fullName: 'PWNED' },
        cookies: staffB.jar,
      });
      check("B admin cannot rename A's owner (404)", tamper.status === 404, `status ${tamper.status}`);
    }
    const tableTamper = await call('POST', '/api/admin/table-delete', {
      body: { id: tableA.json.data?.tableId },
      cookies: staffB.jar,
    });
    check(
      "B admin cannot delete A's table",
      tableTamper.status === 200 && tableTamper.json.data?.deleted === false,
      `status ${tableTamper.status} deleted=${tableTamper.json.data?.deleted}`,
    );
  }

  // ---------------------------------------------------------------- 7. reject
  console.log('7. Reject removes the signup');
  const slugC = `signup-c-${RUN}`;
  const emailC = `signup-c-${RUN}@test.local`;
  const createdC = await signup(signupBody(slugC, emailC));
  const restaurantC = createdC.json.data?.restaurantId;
  check('second signup created for reject test', createdC.status === 200 && Boolean(restaurantC));
  if (restaurantC) {
    const rejected = await demo('reject', { restaurantId: restaurantC });
    check('demo endpoint rejects the signup', rejected.status === 200, `status ${rejected.status}`);
    const listC = await demo('list');
    const gone = !(listC.json.data?.restaurants ?? []).some((r) => r.id === restaurantC);
    check('rejected restaurant is gone from the list', gone);
    const loginC = await loginStaff(emailC, OWNER_PASSWORD);
    check('rejected owner can no longer sign in', loginC.res.status === 401, `status ${loginC.res.status}`);
    const rejectAgain = await demo('reject', { restaurantId: restaurantC });
    check('rejecting a removed signup is 404', rejectAgain.status === 404, `status ${rejectAgain.status}`);
  }
  const rejectApproved = await demo('reject', { restaurantId: restaurantA });
  check('rejecting an approved restaurant is 409', rejectApproved.status === 409, `status ${rejectApproved.status}`);

  // ---------------------------------------------------------------- 8. XSS
  console.log('8. XSS payloads in names are stored harmlessly');
  const slugX = `signup-x-${RUN}`;
  const emailX = `signup-x-${RUN}@test.local`;
  const xssName = '<script>alert("xss")</script> Cafe';
  const createdX = await signup(signupBody(slugX, emailX, { name: xssName }));
  check('signup with a script tag in the name is accepted (stored, not executed)', createdX.status === 200, `status ${createdX.status} ${createdX.json.error ?? ''}`);
  const restaurantX = createdX.json.data?.restaurantId;
  if (restaurantX) {
    await demo('approve', { restaurantId: restaurantX });
    const tableX = await demo('table', { restaurantId: restaurantX, number: 1 });
    const codeX = tableX.json.data?.tableCode;
    if (codeX) {
      const pageX = await call('GET', `/t/${codeX}`);
      check(
        'guest page never contains the raw script tag',
        pageX.status === 200 && !pageX.text.includes('<script>alert'),
        `status ${pageX.status}`,
      );
      const menuX = await call('GET', `/api/public/menu?t=${codeX}`);
      check('guest menu API still works for the XSS-named restaurant', menuX.status === 200, `status ${menuX.status}`);
    }
  }

  // ---------------------------------------------------------------- 9. rate limit
  console.log('9. Signup rate limit (5/hour per IP)');
  await call('POST', '/api/demo/reset');
  await call('POST', '/api/demo/seed');
  let saw429 = false;
  let okCount = 0;
  for (let i = 0; i < 6; i++) {
    const r = await signup(signupBody(`rl-${RUN}-${i}`, `rl-${RUN}-${i}@test.local`));
    if (r.status === 200) okCount++;
    if (r.status === 429) saw429 = true;
  }
  check('first 5 signups in the hour succeed', okCount === 5, `ok=${okCount}`);
  check('6th signup in the hour is 429', saw429);

  // ---------------------------------------------------------------- 10. CSRF
  console.log('10. CSRF — foreign-Origin POST is rejected');
  const csrf = await signup(signupBody(`csrf-${RUN}`, `csrf-${RUN}@test.local`), {
    origin: 'https://evil.example',
  });
  check('foreign-Origin signup is 403', csrf.status === 403, `status ${csrf.status}`);

  // ---------------------------------------------------------------- 11. links
  console.log('11. Homepage + staff login link to /signup');
  const home = await call('GET', '/');
  check(
    'homepage has a Join as a Restaurant link to /signup',
    home.status === 200 && home.text.includes('/signup') && home.text.includes('Join as a Restaurant'),
    `status ${home.status}`,
  );
  check(
    'homepage has no demo content',
    home.status === 200 &&
      !/start the demo/i.test(home.text) &&
      !/demo reset/i.test(home.text) &&
      !/seed:staff/i.test(home.text) &&
      !/how to use this build/i.test(home.text),
  );
  const loginPage = await call('GET', '/staff/login');
  check(
    'staff login page has a Create Account link',
    loginPage.status === 200 && loginPage.text.includes('/signup') && loginPage.text.includes('Create Account'),
    `status ${loginPage.status}`,
  );
  const signupPage = await call('GET', '/signup');
  check(
    '/signup page loads with the form',
    signupPage.status === 200 && signupPage.text.includes('Join TableTap') && signupPage.text.includes('Send for Approval'),
    `status ${signupPage.status}`,
  );

  console.log(`\nsignup: ${pass} passed, ${fail} failed`);
  if (fail > 0) {
    console.log('failures:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
