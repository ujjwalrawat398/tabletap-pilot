import { redirect } from 'next/navigation';
import { getStaffUserWithStatus } from '@/server/auth';
import { SubscriptionInactive } from '@/components/customer/SubscriptionInactive';
import { getOpenCalls, getSettings, getTableGrid } from '@/server/repos/service';
import { getKitchenOrders, getPendingOrders } from '@/server/repos/orders';
import { listLiveOtps } from '@/server/repos/otp';
import { WaiterBoard, type StaffOtpCard } from '@/components/staff/WaiterBoard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Waiter board' };

export default async function WaiterPage() {
  const status = await getStaffUserWithStatus();
  if (!status) redirect('/staff/login');
  if ('inactive' in status) {
    return <SubscriptionInactive restaurantName={status.restaurantName} forStaff />;
  }
  const user = status.user;
  if (user.role === 'kitchen') redirect('/kitchen');

  const [tables, pending, calls, kitchen, settings, otps] = await Promise.all([
    getTableGrid(user.restaurant_id),
    getPendingOrders(user.restaurant_id),
    getOpenCalls(user.restaurant_id),
    getKitchenOrders(user.restaurant_id),
    getSettings(user.restaurant_id),
    listLiveOtps(user.restaurant_id),
  ]);

  return (
    <WaiterBoard
      user={user}
      initial={{ tables, pending, calls, kitchen, otps: otps as unknown as StaffOtpCard[] }}
      sounds={settings.sounds ?? {}}
    />
  );
}
