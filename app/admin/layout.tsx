import { redirect } from 'next/navigation';
import { getStaffUserWithStatus } from '@/server/auth';
import { SubscriptionInactive } from '@/components/customer/SubscriptionInactive';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const status = await getStaffUserWithStatus();
  if (!status) redirect('/staff/login');
  // A signed-in admin whose restaurant was just suspended / cancelled /
  // expired sees the inactive screen instead of the panel (or a confusing
  // bounce to the login form).
  if ('inactive' in status) {
    return <SubscriptionInactive restaurantName={status.restaurantName} forStaff />;
  }
  const user = status.user;
  if (user.role !== 'admin') redirect(user.role === 'kitchen' ? '/kitchen' : '/waiter');
  return <>{children}</>;
}
