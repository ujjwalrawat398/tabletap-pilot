/**
 * Shown instead of the menu / code screen / admin when a restaurant's
 * TableTap subscription is suspended, cancelled or expired — or when its
 * signup is still waiting for approval. No ordering, no login, no data
 * is exposed past this screen.
 */
import { Pause } from 'lucide-react';

export function SubscriptionInactive({
  restaurantName,
  reason,
  forStaff = false,
}: {
  restaurantName?: string | null;
  reason?: 'suspended' | 'cancelled' | 'expired' | 'pending';
  forStaff?: boolean;
}) {
  const title =
    reason === 'pending'
      ? 'Approval pending'
      : reason === 'expired'
        ? 'Subscription expired'
        : reason === 'cancelled'
          ? 'Subscription cancelled'
          : 'Temporarily unavailable';
  const body =
    reason === 'pending'
      ? forStaff
        ? 'This restaurant’s TableTap signup is waiting for approval, so staff sign-in is blocked until it is approved.'
        : 'This restaurant’s TableTap request is waiting for approval. Please check back soon.'
      : forStaff
        ? 'This restaurant’s TableTap subscription is inactive, so staff sign-in is blocked. Please contact TableTap to renew or reactivate it.'
        : 'This restaurant is not taking orders on TableTap right now. Please ask a member of staff for help.';
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-5 py-10 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden>
        <Pause className="h-6 w-6" />
      </div>
      <h1 className="mt-4 text-xl font-black">{title}</h1>
      {restaurantName ? (
        <p className="mt-1 text-sm font-semibold text-muted-foreground">{restaurantName}</p>
      ) : null}
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
      {reason === 'expired' && !forStaff ? (
        <p className="mt-1 text-xs text-muted-foreground">
          The restaurant’s TableTap plan has ended — orders will reopen once it is renewed.
        </p>
      ) : null}
    </main>
  );
}
