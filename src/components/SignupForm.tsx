'use client';

import * as React from 'react';
import Link from 'next/link';
import { api } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { AlertCircle, CheckCircle2 } from 'lucide-react';

function slugify(v: string) {
  return v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * Public restaurant signup. On success the request is PENDING — the
 * restaurant cannot sign in or serve guests until the super admin
 * approves it. Nothing here logs anyone in.
 */
export function SignupForm() {
  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [ownerName, setOwnerName] = React.useState('');
  const [ownerEmail, setOwnerEmail] = React.useState('');
  const [ownerPassword, setOwnerPassword] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/public/signup', {
        name,
        slug: slug || slugify(name),
        ownerName,
        ownerEmail,
        ownerPassword,
        phone: phone || undefined,
        address: address || undefined,
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your request');
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4 rounded-xl border border-border bg-card p-6 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-green-600" />
        <h2 className="text-xl font-bold">Request sent for approval</h2>
        <p className="text-sm text-muted-foreground">
          Thanks, {name} — your request is with the TableTap team. We will review it and get back
          to you on {ownerEmail}. You will be able to sign in once your restaurant is approved.
        </p>
        <p className="text-sm">
          <Link href="/staff/login" className="font-medium text-primary underline-offset-4 hover:underline">
            Go to staff sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <Label htmlFor="su-name">Restaurant name</Label>
        <Input
          id="su-name"
          required
          minLength={2}
          maxLength={120}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugTouched) setSlug(slugify(e.target.value));
          }}
          className="mt-1"
          placeholder="Cafe Aroma"
        />
      </div>

      <div>
        <Label htmlFor="su-slug">URL name</Label>
        <Input
          id="su-slug"
          required
          minLength={2}
          maxLength={60}
          value={slug}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(slugify(e.target.value));
          }}
          className="mt-1"
          placeholder="cafe-aroma"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Lowercase letters, numbers and hyphens only — this becomes your restaurant&apos;s short
          name in TableTap.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="su-owner">Owner name</Label>
          <Input
            id="su-owner"
            required
            minLength={2}
            maxLength={80}
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            className="mt-1"
            placeholder="Your full name"
          />
        </div>
        <div>
          <Label htmlFor="su-email">Owner email (your login)</Label>
          <Input
            id="su-email"
            type="email"
            required
            maxLength={160}
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
            className="mt-1"
            placeholder="you@restaurant.com"
          />
        </div>
      </div>

      <div>
        <Label htmlFor="su-password">Set your password (min 8 characters)</Label>
        <Input
          id="su-password"
          type="password"
          required
          minLength={8}
          maxLength={200}
          autoComplete="new-password"
          value={ownerPassword}
          onChange={(e) => setOwnerPassword(e.target.value)}
          className="mt-1"
          placeholder="Choose a strong password"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="su-phone">Phone (optional)</Label>
          <Input
            id="su-phone"
            type="tel"
            maxLength={30}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1"
            placeholder="+91 98765 43210"
          />
        </div>
        <div>
          <Label htmlFor="su-address">Address (optional)</Label>
          <Input
            id="su-address"
            maxLength={300}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="mt-1"
            placeholder="Street, area, city"
          />
        </div>
      </div>

      {error ? (
        <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={busy} className="w-full">
        {busy ? 'Sending…' : 'Send for Approval'}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        Your restaurant goes live only after approval — usually within a day. Your password is
        yours alone; TableTap never asks for it.
      </p>
    </form>
  );
}
