import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getStaffUser } from '@/server/auth';
import { STAFF_HOME } from '@/lib/constants';
import { LoginForm } from '@/components/staff/LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Staff sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await getStaffUser();
  if (user) redirect(STAFF_HOME[user.role]);
  const params = await searchParams;

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center p-6">
      <div className="mb-6">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-xl font-black text-primary-foreground">
          T
        </div>
        <h1 className="mt-3 text-xl font-semibold">Staff sign in</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Waiter, kitchen and admin access. Guests do not need an account.
        </p>
      </div>
      {params.error === 'demo' ? (
        <p role="alert" className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          That demo sign-in link didn&apos;t work. Please sign in with your email and password.
        </p>
      ) : null}
      <LoginForm />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New restaurant?{' '}
        <Link href="/signup" className="font-medium text-primary underline-offset-4 hover:underline">
          Create Account
        </Link>
      </p>
    </main>
  );
}
