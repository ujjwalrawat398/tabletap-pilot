import 'server-only';
import { db } from '@/server/db';
import { createStaffAccount, AuthError } from '@/server/auth';
import type { signupSchema } from '@/lib/validation';
import type { z } from 'zod';

/**
 * Public self-service signup (POST /api/public/signup).
 *
 * Creates the restaurant with approval_status='pending' plus its owner
 * admin login. The restaurant cannot operate — guest APIs, staff login
 * and the guest landing page all stay blocked — until the super admin
 * approves it (see src/server/subscription.ts).
 *
 * No information leakage: a duplicate slug and a duplicate owner email
 * return the SAME generic 409 message, so a stranger cannot probe
 * whether an email is already registered.
 */
export async function createSignupRequest(input: z.infer<typeof signupSchema>) {
  const slug = input.slug.trim().toLowerCase();
  const email = input.ownerEmail.trim().toLowerCase();

  // One generic message for both collisions — never say which one matched.
  const slugClash = await db.one(`select 1 from restaurants where lower(slug) = lower($1)`, [slug]);
  const emailClash = await db.one(`select 1 from staff_profiles where lower(email) = lower($1)`, [
    email,
  ]);
  if (slugClash || emailClash) {
    throw new AuthError(
      'A restaurant with this URL name or email is already registered. If this is your restaurant, contact TableTap.',
      409,
    );
  }

  // Sequential, not one transaction: createStaffAccount writes through the
  // shared `db` facade, so it could not see an uncommitted restaurant row
  // from another connection. If the owner login fails, the pending
  // restaurant row is removed again so no half-signed-up request is left.
  const restaurant = await db.one<{ id: string }>(
    `insert into restaurants (name, slug, phone, address, subscription_status,
                              approval_status, plan_started_at, plan_ends_at, is_active)
     values ($1,$2,$3,$4,'active','pending', null, null, true) returning id`,
    [input.name.trim(), slug, input.phone?.trim() || null, input.address?.trim() || null],
  );
  if (!restaurant) throw new Error('could not create signup request');

  try {
    const ownerStaffId = await createStaffAccount({
      restaurantId: restaurant.id,
      email,
      password: input.ownerPassword,
      fullName: input.ownerName.trim(),
      role: 'admin',
    });
    return { restaurantId: restaurant.id, ownerStaffId };
  } catch (err) {
    await db.query(`delete from restaurants where id = $1`, [restaurant.id]).catch(() => undefined);
    throw err;
  }
}
