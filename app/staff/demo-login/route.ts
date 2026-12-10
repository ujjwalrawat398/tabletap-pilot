import 'server-only';
import { NextResponse } from 'next/server';
import { db } from '@/server/db';
import { sha256 } from '@/lib/crypto';
import { auditLog, setStaffCookie, type StaffUser } from '@/server/auth';
import { getRestaurantSubscription, isSubscriptionActive } from '@/server/subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Demo restaurant slug — a demo-login token must never open any other restaurant. */
const DEMO_RESTAURANT_SLUG = 'spice-route';

const LOGIN_URL = '/staff/login?error=demo';
const DEMO_HOME = '/admin/overview';

function fail(req: Request) {
  return NextResponse.redirect(new URL(LOGIN_URL, req.url));
}

/**
 * GET /staff/demo-login?token=… — consume a one-time demo sign-in token.
 *
 * Minted by the Super Admin app (POST /api/superadmin/demo-login) for the
 * demo restaurant only. The token is single-use (claimed atomically, so a
 * race cannot spend it twice) and lives 60 seconds. On success the demo
 * admin is signed in EXACTLY like a normal staff login — same cookie,
 * same 12-hour expiry, same role/restaurant scoping, same subscription
 * gate. On any failure the guest is sent to the staff login page with a
 * generic message; nothing about the token is revealed. The raw token is
 * never logged.
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get('token');
  if (!token || token.length > 128) return fail(req);

  // Atomic claim: only an unused, unexpired token returns a row.
  const consumed = await db.one<{ id: string; restaurant_id: string; staff_email: string }>(
    `update demo_login_tokens set used_at = now()
      where token_hash = $1 and used_at is null and expires_at > now()
      returning id, restaurant_id, staff_email`,
    [sha256(token)],
  );
  if (!consumed) return fail(req);

  // The token must only ever open the DEMO restaurant — re-check the slug
  // from the database, never trust anything the token row claims alone.
  const restaurant = await db.one<{ slug: string }>(
    `select slug from restaurants where id = $1`,
    [consumed.restaurant_id],
  );
  if (!restaurant || restaurant.slug !== DEMO_RESTAURANT_SLUG) return fail(req);

  const profile = await db.one<any>(
    `select p.*, r.name as restaurant_name, r.accent_color, r.currency
       from staff_profiles p join restaurants r on r.id = p.restaurant_id
      where p.restaurant_id = $1 and lower(p.email) = lower($2) and p.is_active`,
    [consumed.restaurant_id, consumed.staff_email],
  );
  if (!profile || profile.role !== 'admin') return fail(req);

  // Same subscription gate as a normal staff login.
  const subscription = await getRestaurantSubscription(profile.restaurant_id);
  if (!subscription || !isSubscriptionActive(subscription)) return fail(req);

  const user: StaffUser = {
    id: profile.id,
    user_id: profile.user_id,
    restaurant_id: profile.restaurant_id,
    email: profile.email,
    full_name: profile.full_name,
    role: profile.role,
    restaurant_name: profile.restaurant_name,
    accent_color: profile.accent_color,
    currency: profile.currency,
  };

  await setStaffCookie(user);
  await auditLog({
    restaurantId: user.restaurant_id,
    actorId: user.user_id,
    actorEmail: user.email,
    action: 'staff.demo-login',
    entity: 'staff_profiles',
    entityId: user.id,
    meta: { tokenId: consumed.id },
  });
  return NextResponse.redirect(new URL(DEMO_HOME, req.url));
}
