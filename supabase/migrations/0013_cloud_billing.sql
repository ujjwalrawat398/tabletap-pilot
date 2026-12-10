-- =====================================================================
-- 0013 — Cloud Billing v1 (GST bill + payment settlement + print)
--
-- A bill is a settled order: the waiter/admin marks a ready/served order
-- paid (Cash / UPI / Card) and the order gets a unique sequential invoice
-- number for its restaurant (PREFIX-0001). The number comes from a
-- per-restaurant counter bumped atomically inside the same transaction as
-- the settle, so two staff settling at the same instant can never get the
-- same number (or a visible gap from a lost update).
--
-- GSTIN + invoice prefix live on the restaurant. When a GSTIN is set, the
-- stored tax amount is shown split as CGST + SGST on the invoice; without
-- a GSTIN the tax stays one "Tax" line, exactly like today.
-- =====================================================================

alter table restaurants
  add column if not exists gstin text,
  add column if not exists invoice_prefix text,
  add column if not exists next_invoice_no integer not null default 1;

-- GSTIN format: 2-digit state code + 5-letter PAN + 4 digits + 1 letter +
-- 1 alphanumeric entity code + 'Z' + 1 check character (15 chars total).
alter table restaurants
  drop constraint if exists restaurants_gstin_format,
  add constraint restaurants_gstin_format
    check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');

alter table restaurants
  drop constraint if exists restaurants_invoice_prefix_format,
  add constraint restaurants_invoice_prefix_format
    check (invoice_prefix is null or invoice_prefix ~ '^[A-Z0-9-]{1,12}$');

-- Existing restaurants get the default prefix from their slug (uppercased).
update restaurants set invoice_prefix = upper(slug) where invoice_prefix is null;

alter table orders
  add column if not exists invoice_no text,
  add column if not exists payment_mode text
    check (payment_mode is null or payment_mode in ('cash', 'upi', 'card')),
  add column if not exists settled_at timestamptz,
  -- Real counter rule: a settled bill is never edited. A wrong bill is
  -- VOIDED with a reason — its invoice number stays on the record forever
  -- (never reused, never deleted), so the series has no gaps and no
  -- missing numbers. Voided bills are excluded from sales totals.
  add column if not exists voided_at timestamptz,
  add column if not exists void_reason text;

-- An invoice number is unique per restaurant; unsettled orders share NULL.
create unique index if not exists orders_invoice_no_unique_idx
  on orders (restaurant_id, invoice_no) where invoice_no is not null;

create index if not exists orders_settled_idx
  on orders (restaurant_id, settled_at desc) where settled_at is not null;
