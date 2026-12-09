import 'server-only';
import { db } from '@/server/db';

/**
 * Subscription gating — the single source of truth for "is this restaurant
 * allowed to operate right now".
 *
 * A restaurant is ACTIVE only when:
 *   subscription_status = 'active'
 *   AND is_active (the pre-existing kill-switch)
 *   AND (plan_ends_at IS NULL OR plan_ends_at > now())
 *
 * 'expired' is DERIVED from plan_ends_at, never stored, so the status can
 * never drift out of sync with the dates. Cancelling / suspending takes
 * effect immediately because every gate re-reads the row from the database
 * (staff sessions re-validate on every request, guest sessions resolve the
 * table on every load).
 */

export type SubscriptionStatus = 'active' | 'suspended' | 'cancelled' | 'expired';

export type RestaurantSubscription = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  subscription_status: 'active' | 'suspended' | 'cancelled';
  plan_started_at: string | null;
  plan_ends_at: string | null;
  suspended_reason: string | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
};

/** SQL predicate for "this restaurant may operate" (mirrors isSubscriptionActive). */
export const SUBSCRIPTION_ACTIVE_SQL = `subscription_status = 'active' and is_active and (plan_ends_at is null or plan_ends_at > now())`;

export function effectiveStatus(row: Pick<RestaurantSubscription, 'is_active' | 'subscription_status' | 'plan_ends_at'>): SubscriptionStatus {
  if (!row.is_active) return 'suspended';
  if (row.subscription_status === 'cancelled') return 'cancelled';
  if (row.subscription_status === 'suspended') return 'suspended';
  if (row.plan_ends_at && new Date(row.plan_ends_at).getTime() <= Date.now()) return 'expired';
  return 'active';
}

export function isSubscriptionActive(row: Pick<RestaurantSubscription, 'is_active' | 'subscription_status' | 'plan_ends_at'>): boolean {
  return effectiveStatus(row) === 'active';
}

export async function getRestaurantSubscription(restaurantId: string): Promise<RestaurantSubscription | null> {
  return db.one<RestaurantSubscription>(
    `select id, name, slug, is_active, subscription_status, plan_started_at,
            plan_ends_at, suspended_reason, cancelled_at, cancelled_reason
       from restaurants where id = $1`,
    [restaurantId],
  );
}

export class SubscriptionError extends Error {
  status = 403;
  code = 'SUBSCRIPTION_INACTIVE' as const;
  restaurantName: string | null;
  effectiveStatus: SubscriptionStatus;
  constructor(restaurantName: string | null, status: SubscriptionStatus) {
    super(
      status === 'expired'
        ? `The subscription for ${restaurantName ?? 'this restaurant'} has expired. Please contact TableTap to renew.`
        : status === 'cancelled'
          ? `The subscription for ${restaurantName ?? 'this restaurant'} has been cancelled. Please contact TableTap.`
          : `The subscription for ${restaurantName ?? 'this restaurant'} is inactive. Please contact TableTap.`,
    );
    this.restaurantName = restaurantName;
    this.effectiveStatus = status;
  }
}

/** Throws SubscriptionError unless the restaurant may operate right now. */
export async function requireActiveSubscription(restaurantId: string): Promise<RestaurantSubscription> {
  const row = await getRestaurantSubscription(restaurantId);
  if (!row) throw new SubscriptionError(null, 'cancelled');
  if (!isSubscriptionActive(row)) throw new SubscriptionError(row.name, effectiveStatus(row));
  return row;
}
