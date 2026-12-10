-- =====================================================================
-- 0011 — public signup + super admin approval
--
-- Restaurants can now sign themselves up ("Create Account") instead of
-- the super admin typing their login in for them. A signup creates the
-- restaurant with approval_status = 'pending' plus its owner admin login;
-- nothing works for that restaurant until the super admin approves it
-- (approve sets the 12-month plan). The approval gate is wired into the
-- same subscription gate as suspend / cancel / expiry, so a pending or
-- rejected restaurant is fully blocked: guest pages, guest APIs and
-- staff logins all refuse it.
--
-- Existing restaurants default to 'approved', so Spice Route and every
-- restaurant created through the super admin panel keep working exactly
-- as before.
-- =====================================================================

alter table restaurants
  add column if not exists approval_status text not null default 'approved'
    check (approval_status in ('pending', 'approved', 'rejected'));

create index if not exists restaurants_approval_idx on restaurants (approval_status);
