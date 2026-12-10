import Link from 'next/link';
import Image from 'next/image';
import { SignupForm } from '@/components/SignupForm';

export const metadata = { title: 'Create Account — TableTap' };

export default function SignupPage() {
  return (
    <main className="dark min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" aria-label="TableTap home">
            <Image src="/logo.webp" alt="TableTap" width={150} height={32} priority />
          </Link>
          <Link
            href="/staff/login"
            className="text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            Staff sign in
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-bold sm:text-3xl">Join TableTap as a restaurant</h1>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          Fill this in and send it for approval. Once approved, you get a 12-month plan and can
          sign in right away — your guests order from their phones with no app and no login.
        </p>
        <div className="mt-6">
          <SignupForm />
        </div>
        <p className="mt-6 text-center text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link href="/staff/login" className="font-medium text-primary underline-offset-4 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
