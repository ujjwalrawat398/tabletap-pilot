import type { Metadata } from 'next';
import Link from 'next/link';
import { ChefHat, Gamepad2, QrCode, Smartphone, Star, UtensilsCrossed, Wifi } from 'lucide-react';

export const metadata: Metadata = {
  title: 'TableTap — QR & NFC table ordering for restaurants',
  description:
    'Guests scan a QR or tap NFC and order from their phone — no app, no login. Staff confirm, kitchen cooks, and you serve.',
};

/** Approved Option C wordmark (white "TableTap" + orange QR, dark charcoal). */
function Wordmark({ className }: { className?: string }) {
  return (
    <img
      src="/logo.webp"
      alt="TableTap"
      className={className ?? 'h-9 w-auto rounded-md'}
      style={{ backgroundColor: '#232428' }}
    />
  );
}

const FEATURES = [
  {
    icon: Smartphone,
    title: 'No app install',
    body: 'Guests order straight from their phone browser — nothing to download, no account to create.',
  },
  {
    icon: UtensilsCrossed,
    title: 'Waiter confirm flow',
    body: 'Every order is confirmed by your waiter before it reaches the kitchen, so wrong orders never get cooked.',
  },
  {
    icon: ChefHat,
    title: 'Kitchen screen',
    body: 'Live orders with statuses and ready alerts, so the kitchen always knows what to cook next.',
  },
  {
    icon: Wifi,
    title: 'Wi-Fi QR',
    body: 'Guests join your Wi-Fi from the same screen with one tap — no password to spell out.',
  },
  {
    icon: Star,
    title: 'Feedback & ratings',
    body: 'Happy guests are routed to your Google review; unhappy ones reach you privately instead.',
  },
  {
    icon: Gamepad2,
    title: 'Quiz & games',
    body: 'Table quizzes and leaderboards keep guests engaged while they wait for their food.',
  },
];

const STEPS = [
  {
    n: '1',
    title: 'Guest scans or taps',
    body: 'A QR on the table or an NFC tap opens the menu — no app, no login.',
  },
  {
    n: '2',
    title: 'Waiter confirms',
    body: 'Your waiter checks the order and sends it to the kitchen with one tap.',
  },
  {
    n: '3',
    title: 'Kitchen cooks, you serve',
    body: 'Orders flow to the kitchen screen; guests track their order live.',
  },
];

export default function LandingPage() {
  // Forced dark: the approved logo has a dark charcoal background, so the
  // homepage is always dark regardless of the visitor's colour scheme.
  return (
    <div className="dark min-h-dvh bg-background text-foreground">
      {/* ------------------------------------------------ header */}
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-4">
        <Link href="/" aria-label="TableTap home">
          <Wordmark />
        </Link>
        <nav className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/staff/login"
            className="rounded-lg px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
          >
            Staff sign in
          </Link>
          <Link
            href="/signup"
            className="rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground sm:px-4"
          >
            Join as a Restaurant
          </Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl px-5">
        {/* ------------------------------------------------ hero */}
        <section className="py-10 text-center sm:py-16">
          <Wordmark className="mx-auto h-auto w-full max-w-md rounded-xl" />
          <h1 className="mx-auto mt-8 max-w-2xl text-4xl font-black leading-tight tracking-tight sm:text-5xl">
            Guests order from their phone. <span className="text-primary">No app. No login.</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            TableTap turns every table into an ordering point. Guests scan a QR or tap NFC, order
            in seconds — and your staff confirm, cook and serve.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/signup"
              className="w-full rounded-xl bg-primary px-6 py-3 text-base font-bold text-primary-foreground sm:w-auto"
            >
              Join as a Restaurant
            </Link>
            <Link
              href="/staff/login"
              className="w-full rounded-xl border border-border px-6 py-3 text-base font-semibold sm:w-auto"
            >
              Staff sign in
            </Link>
          </div>
        </section>

        {/* ------------------------------------------------ features */}
        <section className="py-6 sm:py-10">
          <h2 className="text-center text-2xl font-black tracking-tight">Everything your restaurant needs</h2>
          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <article key={f.title} className="rounded-2xl border border-border bg-card p-5">
                <f.icon className="h-6 w-6 text-primary" aria-hidden />
                <h3 className="mt-3 text-base font-bold">{f.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------ how it works */}
        <section className="py-6 sm:py-10">
          <h2 className="text-center text-2xl font-black tracking-tight">How it works</h2>
          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {STEPS.map((s) => (
              <article key={s.n} className="rounded-2xl border border-border bg-card p-5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-base font-black text-primary-foreground" aria-hidden>
                  {s.n}
                </span>
                <h3 className="mt-3 text-base font-bold">{s.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
              </article>
            ))}
          </div>
          <p className="mt-8 text-center text-sm text-muted-foreground">
            <QrCode className="mr-1 inline h-4 w-4 align-text-bottom text-primary" aria-hidden />
            One QR per table. Print it, stick it, start taking orders.
          </p>
        </section>

        {/* ------------------------------------------------ closing CTA */}
        <section className="py-10 text-center sm:py-14">
          <h2 className="text-2xl font-black tracking-tight">Ready to serve your tables faster?</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
            Create your restaurant account and send it for approval — we will get you ordering.
          </p>
          <Link
            href="/signup"
            className="mt-6 inline-block rounded-xl bg-primary px-6 py-3 text-base font-bold text-primary-foreground"
          >
            Join as a Restaurant
          </Link>
        </section>
      </main>

      {/* ------------------------------------------------ footer */}
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-3 px-5 py-6 text-sm text-muted-foreground sm:flex-row">
          <span>
            <strong className="text-foreground">TableTap</strong> — Built by U&amp;D Digital Studio
          </span>
          <nav className="flex items-center gap-4">
            <Link href="/signup" className="hover:text-foreground">
              Join as a Restaurant
            </Link>
            <Link href="/staff/login" className="hover:text-foreground">
              Staff sign in
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
