import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/server/db';
import { demoAllowed } from '@/server/demo-gate';
import { createStaffAccount, AuthError } from '@/server/auth';
import { effectiveStatus } from '@/server/subscription';
import { createTable } from '@/server/repos/service';
import {
  createRestaurantSchema,
  extendPlanSchema,
  setRestaurantStatusSchema,
  uuidSchema,
} from '@/lib/validation';
import { handleApiError, jsonError } from '@/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * TEST-ONLY subscription controls for the automated suites
 * (test:multitenant drives restaurant create / cancel / reactivate /
 * expire through here). The super admin lives in a SEPARATE app now, so
 * the main app has no /superadmin surface at all — but the suites still
 * need a way to flip a subscription to prove the gating works.
 *
 * Same safety rule as the other demo endpoints: demoAllowed() refuses on
 * a real Postgres database and needs DEMO_MODE=on, so a live deploy can
 * never gain or lose a restaurant through this route.
 *
 * POST /api/demo/subscription { op: 'create' | 'set-status' | 'extend' | 'list'
 *   | 'approve' | 'reject' | 'table', ... }
 *
 * approve / reject mirror what the super admin does in the SEPARATE admin
 * app, so the signup suite can prove the pending gate end to end here.
 * table creates one table for a restaurant so the suite can drive the
 * guest flow (a pending owner cannot log in to create one).
 */
const opSchema = z.object({
  op: z.enum(['create', 'set-status', 'extend', 'list', 'approve', 'reject', 'table']),
});

const approvalOpSchema = z.object({ restaurantId: uuidSchema });

const tableOpSchema = z.object({
  restaurantId: uuidSchema,
  number: z.number().int().min(1).max(999).default(1),
});

async function approveRestaurant(restaurantId: string) {
  const row = await db.one<{ id: string; approval_status: string }>(
    `select id, approval_status from restaurants where id = $1`,
    [restaurantId],
  );
  if (!row) throw new AuthError('Restaurant not found.', 404);
  if (row.approval_status !== 'pending') {
    throw new AuthError('Only a pending signup can be approved.', 409);
  }
  await db.query(
    `update restaurants
        set approval_status = 'approved', subscription_status = 'active', is_active = true,
            plan_started_at = now(),
            plan_ends_at = now() + interval '12 months',
            updated_at = now()
      where id = $1`,
    [restaurantId],
  );
  return { status: 'approved' as const };
}

async function rejectRestaurant(restaurantId: string) {
  const row = await db.one<{ id: string; approval_status: string }>(
    `select id, approval_status from restaurants where id = $1`,
    [restaurantId],
  );
  if (!row) throw new AuthError('Restaurant not found.', 404);
  if (row.approval_status !== 'pending') {
    throw new AuthError('Only a pending signup can be rejected.', 409);
  }
  // Staff rows, orders, tables and everything else cascade off the
  // restaurant row, so the rejected signup leaves nothing behind.
  await db.query(`delete from restaurants where id = $1`, [restaurantId]);
  return { status: 'rejected' as const };
}

async function createDemoTable(input: z.infer<typeof tableOpSchema>) {
  const row = await db.one<{ id: string }>(`select id from restaurants where id = $1`, [
    input.restaurantId,
  ]);
  if (!row) throw new AuthError('Restaurant not found.', 404);
  const tableId = await createTable(input.restaurantId, {
    number: input.number,
    label: `Table ${input.number}`,
    seats: 4,
    isActive: true,
  });
  const code = await db.one<{ table_code: string }>(`select table_code from tables where id = $1`, [
    tableId,
  ]);
  return { tableId, tableCode: code?.table_code ?? null };
}

async function listRestaurants() {
  const rows = await db.query<any>(
    `select r.*,
            (select count(*)::int from staff_profiles s where s.restaurant_id = r.id) as staff_count,
            (select count(*)::int from tables t where t.restaurant_id = r.id) as table_count,
            (select count(*)::int from orders o where o.restaurant_id = r.id) as order_count
       from restaurants r order by r.created_at desc`,
  );
  return rows.map((r) => ({ ...r, status: effectiveStatus(r) }));
}

async function createRestaurant(input: z.infer<typeof createRestaurantSchema>) {
  const slug = input.slug.trim().toLowerCase();
  const existing = await db.one(`select 1 from restaurants where lower(slug) = lower($1)`, [slug]);
  if (existing) throw new AuthError('A restaurant with this URL name already exists.', 409);
  const planEndsAt =
    input.planMonths > 0 ? new Date(Date.now() + input.planMonths * 30 * 86400_000).toISOString() : null;
  const restaurant = await db.one<{ id: string }>(
    `insert into restaurants (name, slug, phone, address, subscription_status,
                              plan_started_at, plan_ends_at, is_active)
     values ($1,$2,$3,$4,'active', now(), $5, true) returning id`,
    [input.name.trim(), slug, input.phone?.trim() || null, input.address?.trim() || null, planEndsAt],
  );
  if (!restaurant) throw new Error('could not create restaurant');
  try {
    const ownerStaffId = await createStaffAccount({
      restaurantId: restaurant.id,
      email: input.ownerEmail,
      password: input.ownerPassword,
      fullName: input.ownerName,
      role: 'admin',
    });
    return { restaurantId: restaurant.id, ownerStaffId, planEndsAt };
  } catch (err) {
    await db.query(`delete from restaurants where id = $1`, [restaurant.id]).catch(() => undefined);
    throw err;
  }
}

async function setStatus(input: z.infer<typeof setRestaurantStatusSchema>) {
  const row = await db.one<{
    id: string;
    subscription_status: string;
    plan_ends_at: string | null;
  }>(`select id, subscription_status, plan_ends_at from restaurants where id = $1`, [input.restaurantId]);
  if (!row) throw new AuthError('Restaurant not found.', 404);
  if (input.status === 'cancelled' && input.confirm !== true) {
    throw new AuthError('Cancelling a subscription needs confirmation.', 400);
  }
  if (input.status === 'active') {
    const expired = row.plan_ends_at && new Date(row.plan_ends_at).getTime() <= Date.now();
    const months = input.extendMonths ?? 0;
    if (months !== 0 && (months < 1 || months > 36)) {
      throw new AuthError('Extension must be between 1 and 36 months.', 400);
    }
    if (expired && months === 0) {
      throw new AuthError(
        'This plan has expired — choose how many months to extend it by when reactivating.',
        400,
      );
    }
    const newEndsAt =
      months > 0
        ? new Date(
            Math.max(new Date(row.plan_ends_at ?? 0).getTime(), Date.now()) + months * 30 * 86400_000,
          ).toISOString()
        : row.plan_ends_at;
    await db.query(
      `update restaurants
          set subscription_status = 'active', is_active = true,
              suspended_reason = null, cancelled_at = null, cancelled_reason = null,
              plan_ends_at = $2, updated_at = now()
        where id = $1`,
      [row.id, newEndsAt],
    );
    return { status: 'active' as const, planEndsAt: newEndsAt };
  }
  if (input.status === 'suspended') {
    await db.query(
      `update restaurants
          set subscription_status = 'suspended', suspended_reason = $2, updated_at = now()
        where id = $1`,
      [row.id, input.reason?.trim() || null],
    );
    return { status: 'suspended' as const, planEndsAt: row.plan_ends_at };
  }
  await db.query(
    `update restaurants
        set subscription_status = 'cancelled', cancelled_at = now(),
            cancelled_reason = $2, updated_at = now()
      where id = $1`,
    [row.id, input.reason?.trim() || null],
  );
  return { status: 'cancelled' as const, planEndsAt: row.plan_ends_at };
}

async function extendPlan(input: z.infer<typeof extendPlanSchema>) {
  const row = await db.one<{ id: string }>(`select id from restaurants where id = $1`, [input.restaurantId]);
  if (!row) throw new AuthError('Restaurant not found.', 404);
  await db.query(`update restaurants set plan_ends_at = $2, updated_at = now() where id = $1`, [
    input.restaurantId,
    input.planEndsAt,
  ]);
  return { planEndsAt: input.planEndsAt };
}

export async function POST(req: Request) {
  try {
    if (!demoAllowed()) {
      return NextResponse.json({ ok: false, error: 'Demo mode is disabled.' }, { status: 403 });
    }
    const raw = await req.json().catch(() => ({}));
    const { op } = opSchema.parse(raw);
    switch (op) {
      case 'list':
        return NextResponse.json({ ok: true, data: { restaurants: await listRestaurants() } });
      case 'create': {
        const body = createRestaurantSchema.parse(raw);
        return NextResponse.json({ ok: true, data: await createRestaurant(body) });
      }
      case 'set-status': {
        const body = setRestaurantStatusSchema.parse(raw);
        return NextResponse.json({ ok: true, data: await setStatus(body) });
      }
      case 'extend': {
        const body = extendPlanSchema.parse(raw);
        return NextResponse.json({ ok: true, data: await extendPlan(body) });
      }
      case 'approve': {
        const body = approvalOpSchema.parse(raw);
        return NextResponse.json({ ok: true, data: await approveRestaurant(body.restaurantId) });
      }
      case 'reject': {
        const body = approvalOpSchema.parse(raw);
        return NextResponse.json({ ok: true, data: await rejectRestaurant(body.restaurantId) });
      }
      case 'table': {
        const body = tableOpSchema.parse(raw);
        return NextResponse.json({ ok: true, data: await createDemoTable(body) });
      }
      default:
        return jsonError('Unknown op', 404);
    }
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(req: Request) {
  try {
    if (!demoAllowed()) {
      return NextResponse.json({ ok: false, error: 'Demo mode is disabled.' }, { status: 403 });
    }
    const url = new URL(req.url);
    const id = uuidSchema.parse(url.searchParams.get('id'));
    const rows = await listRestaurants();
    const restaurant = rows.find((r) => r.id === id);
    if (!restaurant) return jsonError('Restaurant not found.', 404);
    return NextResponse.json({ ok: true, data: { restaurant } });
  } catch (err) {
    return handleApiError(err);
  }
}
