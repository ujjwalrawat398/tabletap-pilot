-- =====================================================================
-- 0012 — one-tap demo login tokens
--
-- The Super Admin panel's Demo section gets a "Sign in demo resto"
-- button: one tap opens Spice Route's admin without typing a password.
-- The admin app mints a short-lived, single-use token; the main app
-- consumes it at GET /staff/demo-login and signs the demo admin in
-- exactly like a normal staff login.
--
-- Only the SHA-256 hash is stored — the raw token lives only in the
-- one-time URL handed to the super admin, and only for 60 seconds.
-- A token is bound to one restaurant and one staff email; the main app
-- re-checks the restaurant slug from the database before signing
-- anyone in, so a token can never open any other restaurant.
-- =====================================================================

create table if not exists demo_login_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  staff_email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists demo_login_tokens_hash_idx on demo_login_tokens (token_hash);
