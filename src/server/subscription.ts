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
 *   AND approval_status = 'approved'
 *
 * 'expired' is DERIVED from plan_ends_at, never stored, so the status can
 * never drift out of sync with the dates. Cancelling / suspending takes
 * effect immediately because every gate re-reads the row from the database
 * (staff sessions re-validate on every request, guest sessions resolve the
 * table on every load).
 *
 * Approval is the same gate: a restaurant that signed itself up is
 * 'pending' until the super admin approves it, and a rejected signup is
 * deleted outright — so 'rejected' never reaches a live gate, but the
 * type keeps it honest.
 */

export type SubscriptionStatus = 'active' | 'suspended' | 'cancelled' | 'expired' | 'pending';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type RestaurantSubscription = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  subscription_status: 'active' | 'suspended' | 'cancelled';
  approval_status: ApprovalStatus;
  plan_started_at: string | null;
  plan_ends_at: string | null;
  suspended_reason: string | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
};

/** SQL predicate for "this restaurant may operate" (mirrors isSubscriptionActive). */
export const SUBSCRIPTION_ACTIVE_SQL = `subscription_status = 'active' and is_active and (plan_ends_at is null or plan_ends_at > now()) and approval_status = 'approved'`;

type GateRow = Pick<
  RestaurantSubscription,
  'is_active' | 'subscription_status' | 'plan_ends_at' | 'approval_status'
>;

export function effectiveStatus(row: GateRow): SubscriptionStatus {
  if (row.approval_status === 'pending') return 'pending';
  if (!row.is_active) return 'suspended';
  if (row.subscription_status === 'cancelled') return 'cancelled';
  if (row.subscription_status === 'suspended') return 'suspended';
  if (row.plan_ends_at && new Date(row.plan_ends_at).getTime() <= Date.now()) return 'expired';
  return 'active';
}

export function isSubscriptionActive(row: GateRow): boolean {
  return effectiveStatus(row) === 'active';
}

export async function getRestaurantSubscription(restaurantId: string): Promise<RestaurantSubscription | null> {
  return db.one<RestaurantSubscription>(
    `select id, name, slug, is_active, subscription_status, approval_status,
            plan_started_at, plan_ends_at, suspended_reason, cancelled_at, cancelled_reason
       from restaurants where id = $1`,
    [restaurantId],
  );
}

export class SubscriptionError extends Error {
  status = 403;
  code: 'SUBSCRIPTION_INACTIVE' | 'PENDING_APPROVAL';
  restaurantName: string | null;
  effectiveStatus: SubscriptionStatus;
  constructor(restaurantName: string | null, status: SubscriptionStatus) {
    super(
      status === 'pending'
        ? `The signup request for ${restaurantName ?? 'this restaurant'} is waiting for approval. Please check back soon.`
        : status === 'expired'
          ? `The subscription for ${restaurantName ?? 'this restaurant'} has expired. Please contact TableTap to renew.`
          : status === 'cancelled'
            ? `The subscription for ${restaurantName ?? 'this restaurant'} has been cancelled. Please contact TableTap.`
            : `The subscription for ${restaurantName ?? 'this restaurant'} is inactive. Please contact TableTap.`,
    );
    this.code = status === 'pending' ? 'PENDING_APPROVAL' : 'SUBSCRIPTION_INACTIVE';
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
