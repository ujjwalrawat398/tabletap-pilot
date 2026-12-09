-- =====================================================================
-- 0010 — multi-restaurant subscriptions + super admin
--
-- One deploy now serves many restaurants. Each restaurant carries a
-- 1-year-style subscription (status + plan dates); the super admin
-- (TableTap owner) approves restaurants and can suspend / cancel /
-- reactivate them. When a subscription is not active, everything for
-- that restaurant stops: guest pages, staff logins and admin.
--
-- Effective access rule (enforced in src/server/subscription.ts and
-- mirrored in SQL wherever a table is resolved by public code):
--   subscription_status = 'active'
--   AND is_active
--   AND (plan_ends_at IS NULL OR plan_ends_at > now())
-- 'expired' is derived from plan_ends_at, never stored, so the status
-- can never drift out of sync with the dates.
-- =====================================================================

-- ---------- subscription columns on restaurants ----------------------
alter table restaurants
  add column if not exists subscription_status text not null default 'active'
    check (subscription_status in ('active', 'suspended', 'cancelled')),
  add column if not exists plan_started_at timestamptz,
  add column if not exists plan_ends_at timestamptz,
  add column if not exists suspended_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_reason text;

-- The pilot / first restaurant has no plan dates yet (NULL = no expiry
-- set) and stays active exactly as before.
create index if not exists restaurants_subscription_idx
  on restaurants (subscription_status, plan_ends_at);

-- ---------- super admins ---------------------------------------------
-- TableTap owner accounts. They are NOT staff: they belong to no
-- restaurant, hold no restaurant role, and their passwords live in
-- super_admin_credentials (scrypt, same format as staff_credentials).
-- They never go through Supabase Auth.
create table if not exists super_admins (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  full_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger super_admins_updated before update on super_admins
  for each row execute function set_updated_at();

create table if not exists super_admin_credentials (
  user_id uuid primary key references super_admins(id) on delete cascade,
  password_hash text not null,
  last_login_at timestamptz,
  must_reset boolean not null default false
);
