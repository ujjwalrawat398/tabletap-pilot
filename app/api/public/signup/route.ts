import 'server-only';
import { NextResponse } from 'next/server';
import { assertSameOrigin, clientIp, handleApiError, jsonError } from '@/server/api';
import { rateLimit } from '@/server/auth';
import { SIGNUP_RATE_LIMIT } from '@/lib/constants';
import { signupSchema } from '@/lib/validation';
import { createSignupRequest } from '@/server/repos/signup';
import { parseBody } from '@/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/public/signup — public self-service signup.
 *
 * No login, no session: a successful request only creates a PENDING
 * restaurant. The owner can sign in only after the super admin approves.
 *
 * Abuse hardening: same-origin check (CSRF), zod validation, 5 valid
 * signups per hour per IP (invalid payloads do not consume the budget),
 * parameterised queries only, and one generic duplicate message so the
 * endpoint cannot be used to probe whether an email is registered.
 */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const body = await parseBody(req, signupSchema);
    const limited = await rateLimit(
      `signup:${clientIp(req)}`,
      SIGNUP_RATE_LIMIT.attempts,
      SIGNUP_RATE_LIMIT.windowSeconds,
    );
    if (!limited.ok) {
      return jsonError('Too many signup requests. Please try again in an hour.', 429);
    }
    const created = await createSignupRequest(body);
    return NextResponse.json({
      ok: true,
      data: { restaurantId: created.restaurantId, status: 'pending' as const },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
