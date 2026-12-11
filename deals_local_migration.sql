-- Deals: local grocery specials, fuel prices and clothing sales, a loyalty
-- wallet, and a log of savings (deals tab, Phase 1 and 2).
-- Run once in the Supabase SQL Editor. Safe to re-run.

-- 1. What to look for, per person. ───────────────────────────────────────────
create table if not exists public.local_deal_prefs (
  user_id          uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  area             text check (area is null or length(area) <= 80),
  grocery_stores   text[] not null default '{}' check (cardinality(grocery_stores) <= 8),
  staples          text[] not null default '{}' check (cardinality(staples) <= 40),
  fuel_type        text not null default '91' check (fuel_type in ('91', '95', '98', 'diesel')),
  fuel_brands      text[] not null default '{}' check (cardinality(fuel_brands) <= 10),
  clothing_stores  text[] not null default '{}' check (cardinality(clothing_stores) <= 15),
  clothing_brands  text[] not null default '{}' check (cardinality(clothing_brands) <= 15),
  clothing_for     text check (clothing_for is null or length(clothing_for) <= 80),
  grocery_active   boolean not null default true,
  fuel_active      boolean not null default true,
  clothing_active  boolean not null default true,
  last_grocery_at  timestamptz,
  last_fuel_at     timestamptz,
  last_clothing_at timestamptz,
  -- What the last search worked out besides the deals themselves.
  grocery_compare  jsonb,   -- [{store, basket_estimate, items_found, note}] and tip
  fuel_summary     jsonb,   -- {area_average, discounts: [{program, offer, where, note}], tip}
  clothing_upcoming jsonb,  -- [{name, date, note}]
  updated_at       timestamptz not null default now()
);

-- 2. Deals found. ─────────────────────────────────────────────────────────────
create table if not exists public.local_deals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind         text not null check (kind in ('grocery', 'fuel', 'clothing')),
  title        text not null check (length(title) <= 160),
  store        text check (store is null or length(store) <= 80),
  location     text check (location is null or length(location) <= 120),
  item         text check (item is null or length(item) <= 80),      -- the staple it matches
  price        numeric(12,3) check (price is null or price >= 0),    -- fuel is per litre
  was_price    numeric(12,3) check (was_price is null or was_price >= 0),
  unit         text check (unit is null or length(unit) <= 30),
  discount     text check (discount is null or length(discount) <= 80),
  valid_until  date,
  url          text check (url is null or (length(url) <= 600 and url ~ '^https?://')),
  note         text check (note is null or length(note) <= 240),
  status       text not null default 'new' check (status in ('new', 'saved', 'used', 'hidden')),
  found_at     timestamptz not null default now()
);
create index if not exists local_deals_user_idx on public.local_deals(user_id, kind, found_at desc);

-- 3. Loyalty wallet: which programmes, points and expiry. No card numbers. ────
create table if not exists public.loyalty_cards (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  program      text not null check (length(program) <= 80),
  points       numeric(14,2) check (points is null or points >= 0),
  points_label text check (points_label is null or length(points_label) <= 30),
  expires_on   date,
  note         text check (note is null or length(note) <= 200),
  created_at   timestamptz not null default now(),
  unique (user_id, program)
);

-- 4. Savings: logged by the person, or estimated from a deal they used. ──────
create table if not exists public.savings_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('grocery', 'fuel', 'clothing', 'loyalty', 'competition', 'other')),
  amount     numeric(12,2) not null check (amount > 0 and amount < 100000),
  note       text check (note is null or length(note) <= 200),
  saved_on   date not null default (now() at time zone 'Pacific/Auckland')::date,
  estimated  boolean not null default true,
  deal_id    uuid references public.local_deals(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists savings_log_user_idx on public.savings_log(user_id, saved_on desc);

-- 5. Row level security: each person sees and changes only their own. ───────
do $$
declare t text;
begin
  foreach t in array array['local_deal_prefs', 'local_deals', 'loyalty_cards', 'savings_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "People manage their own" on public.%I', t);
    execute format('create policy "People manage their own" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('drop policy if exists "require 2fa when enrolled" on public.%I', t);
    execute format('create policy "require 2fa when enrolled" on public.%I as restrictive for all to authenticated using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()))', t);
  end loop;
end $$;
