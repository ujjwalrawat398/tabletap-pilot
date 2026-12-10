import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/server/db';
import { demoAllowed } from '@/server/demo-gate';
import { newSessionToken, sha256 } from '@/lib/crypto';
import { uuidSchema } from '@/lib/validation';
import { handleApiError, jsonError } from '@/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * TEST-ONLY demo-login token minter for the automated suites.
 *
 * The admin app runs its OWN embedded PGlite locally, so the attack suite
 * cannot mint a token through the real admin endpoint
 * (POST /api/superadmin/demo-login) and consume it here — this endpoint
 * mints one in this app's database instead, with the same shape (SHA-256
 * hash stored, raw token returned). It deliberately takes any restaurant
 * id, so the suite can prove a token for another restaurant is refused
 * by GET /staff/demo-login.
 *
 * Same safety rule as the other demo endpoints: demoAllowed() refuses on
 * a real Postgres database and needs DEMO_MODE=on, so a live deploy can
 * never gain a test login token.
 *
 * POST /api/demo/demo-login-token { restaurantId, expiresInSeconds? }
 * — expiresInSeconds defaults to 60; negative values mint an already
 * expired token for the expiry test.
 */
const bodySchema = z.object({
  restaurantId: uuidSchema,
  expiresInSeconds: z.number().int().min(-3600).max(3600).default(60),
});

export async function POST(req: Request) {
  try {
    if (!demoAllowed()) {
      return NextResponse.json({ ok: false, error: 'Demo mode is disabled.' }, { status: 403 });
    }
    const body = bodySchema.parse(await req.json().catch(() => ({})));
    const staff = await db.one<{ email: string }>(
      `select email from staff_profiles
        where restaurant_id = $1 and role = 'admin' and is_active
        order by created_at limit 1`,
      [body.restaurantId],
    );
    if (!staff) return jsonError('No admin staff for this restaurant.', 404);
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + body.expiresInSeconds * 1000).toISOString();
    await db.query(
      `insert into demo_login_tokens (token_hash, restaurant_id, staff_email, expires_at)
       values ($1,$2,$3,$4)`,
      [sha256(token), body.restaurantId, staff.email, expiresAt],
    );
    return NextResponse.json({
      ok: true,
      data: { token, url: `/staff/demo-login?token=${token}`, expiresAt },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
