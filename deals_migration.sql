-- Finance → Big buys and Competitions.
--
-- Big buys: something expensive someone is saving for (a spa pool, a car).
-- Fennec searches New Zealand retailers for it each week, keeps the prices it
-- finds so the trend shows, and says whether now is a good time to buy or a
-- sale is coming. It can be linked to a savings goal.
--
-- Competitions: the things someone likes, and the competitions Fennec found
-- for them each week, scored for whether they're worth entering. Saved ones
-- get a reminder before they close.
--
-- Nothing personal is sent to the search: only the item, the person's likes
-- and their region.
-- Run once in the Supabase SQL Editor, AFTER notifications_migration.sql and
-- finance_migration.sql. Safe to run again.

begin;

-- 1. Big buys ──────────────────────────────────────────────────────────────
create table if not exists public.deal_watches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  details text check (details is null or length(details) <= 400),
  condition text not null default 'either' check (condition in ('new', 'used', 'either')),
  region text check (region is null or length(region) <= 60),
  target_price numeric(12,2) check (target_price is null or target_price >= 0),
  goal_id uuid references public.fin_goals(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'paused', 'bought')),
  best_price numeric(12,2),
  best_offer jsonb,
  timing jsonb,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists deal_watches_user_idx on public.deal_watches(user_id);

-- Every offer found on every check, for the price history.
create table if not exists public.deal_prices (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.deal_watches(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  checked_at timestamptz not null default now(),
  retailer text not null check (length(retailer) <= 80),
  title text check (title is null or length(title) <= 160),
  price numeric(12,2) not null check (price >= 0),
  was_price numeric(12,2) check (was_price is null or was_price >= 0),
  condition text check (condition is null or condition in ('new', 'used')),
  url text check (url is null or (length(url) <= 600 and url ~ '^https?://')),
  note text check (note is null or length(note) <= 200)
);
create index if not exists deal_prices_watch_idx on public.deal_prices(watch_id, checked_at desc);

-- 2. Competitions ──────────────────────────────────────────────────────────
create table if not exists public.competition_prefs (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  likes text[] not null default '{}' check (cardinality(likes) <= 20),
  avoid text[] not null default '{}' check (cardinality(avoid) <= 20),
  region text check (region is null or length(region) <= 60),
  min_prize numeric(12,2) not null default 0 check (min_prize >= 0),
  allow_purchase boolean not null default false,
  allow_social boolean not null default true,
  active boolean not null default true,
  last_searched_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.competitions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (length(title) <= 160),
  host text check (host is null or length(host) <= 80),
  prize text check (prize is null or length(prize) <= 240),
  prize_value numeric(12,2) check (prize_value is null or prize_value >= 0),
  closes_on date,
  url text not null check (length(url) <= 600 and url ~ '^https?://'),
  entry_method text check (entry_method is null or entry_method in ('form', 'social', 'purchase', 'skill', 'other')),
  purchase_required boolean,
  worth_score smallint check (worth_score is null or worth_score between 1 and 10),
  why text check (why is null or length(why) <= 300),
  status text not null default 'new' check (status in ('new', 'saved', 'entered', 'skipped')),
  found_at timestamptz not null default now(),
  unique (user_id, url)
);
create index if not exists competitions_user_idx on public.competitions(user_id, closes_on);

-- 3. Row level security: each person sees and changes only their own. ─────
do $$
declare t text;
begin
  foreach t in array array['deal_watches', 'deal_prices', 'competition_prefs', 'competitions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "People manage their own" on public.%I', t);
    execute format('create policy "People manage their own" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('drop policy if exists "require 2fa when enrolled" on public.%I', t);
    execute format('create policy "require 2fa when enrolled" on public.%I as restrictive for all to authenticated using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()))', t);
  end loop;
end $$;

-- A big buy can only be linked to a goal the person can see (their own or one
-- shared by a partner), and a price only to their own big buy. The goal check
-- runs as the person, so the goals' own row level security decides.
create or replace function public.deal_watches_goal_check()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.goal_id is not null and not exists (select 1 from public.fin_goals g where g.id = new.goal_id) then
    raise exception 'That goal isn''t yours';
  end if;
  return new;
end;
$$;
revoke all on function public.deal_watches_goal_check() from public, anon;
drop trigger if exists deal_watches_goal_check on public.deal_watches;
create trigger deal_watches_goal_check
  before insert or update of goal_id on public.deal_watches
  for each row when (auth.uid() is not null) execute function public.deal_watches_goal_check();

create or replace function public.deal_prices_owner_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.deal_watches w where w.id = new.watch_id and w.user_id = new.user_id) then
    raise exception 'That big buy isn''t yours';
  end if;
  return new;
end;
$$;
revoke all on function public.deal_prices_owner_check() from public, anon, authenticated;
drop trigger if exists deal_prices_owner_check on public.deal_prices;
create trigger deal_prices_owner_check
  before insert or update on public.deal_prices
  for each row execute function public.deal_prices_owner_check();

drop trigger if exists deal_watches_set_updated_at on public.deal_watches;
create trigger deal_watches_set_updated_at
  before update on public.deal_watches for each row execute function set_updated_at();

-- 4. Notification switches. ─────────────────────────────────────────────────
alter table public.notification_prefs add column if not exists deal_alerts boolean not null default true;
alter table public.notification_prefs add column if not exists competition_alerts boolean not null default true;

commit;

-- Check: should list the four tables.
select table_name from information_schema.tables
where table_schema = 'public' and table_name in ('deal_watches', 'deal_prices', 'competition_prefs', 'competitions');
