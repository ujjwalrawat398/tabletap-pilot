import { redirect } from 'next/navigation';
import { getStaffUserWithStatus } from '@/server/auth';
import { SubscriptionInactive } from '@/components/customer/SubscriptionInactive';
import { getKitchenOrders } from '@/server/repos/orders';
import { getSettings } from '@/server/repos/service';
import { KitchenBoard } from '@/components/staff/KitchenBoard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Kitchen' };

export default async function KitchenPage() {
  const status = await getStaffUserWithStatus();
  if (!status) redirect('/staff/login');
  if ('inactive' in status) {
    return <SubscriptionInactive restaurantName={status.restaurantName} forStaff />;
  }
  const user = status.user;
  if (user.role === 'waiter') redirect('/waiter');

  const [orders, settings] = await Promise.all([
    getKitchenOrders(user.restaurant_id),
    getSettings(user.restaurant_id),
  ]);

  return <KitchenBoard user={user} initial={{ orders }} sounds={settings.sounds ?? {}} />;
}
