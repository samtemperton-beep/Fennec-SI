-- Competitions, round 3: add by link, wider search with odds, a shared pool,
-- shops you already use, re-entry reminders, wins, freebies (birthday rewards,
-- samples, testing panels, free events).
-- Run once in the Supabase SQL Editor, after the earlier competition migrations. Safe to re-run.

-- 1. More about each competition. ─────────────────────────────────────────────
do $$
declare c text;
begin
  -- Allow status 'won' (the original check was unnamed, so find it).
  for c in select conname from pg_constraint
    where conrelid = 'public.competitions'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%status%'
  loop execute format('alter table public.competitions drop constraint %I', c); end loop;
end $$;
alter table public.competitions add constraint competitions_status_check
  check (status in ('new', 'saved', 'entered', 'skipped', 'won'));

alter table public.competitions add column if not exists entry_frequency text check (entry_frequency is null or entry_frequency in ('once', 'daily', 'weekly'));
alter table public.competitions add column if not exists last_entered_on date;
alter table public.competitions add column if not exists entries_count integer not null default 0 check (entries_count >= 0);
alter table public.competitions add column if not exists odds text check (odds is null or odds in ('good', 'fair', 'long'));
alter table public.competitions add column if not exists prize_count integer check (prize_count is null or prize_count >= 1);
alter table public.competitions add column if not exists source text not null default 'search' check (source in ('search', 'link', 'pool'));
alter table public.competitions add column if not exists shop_match text check (shop_match is null or length(shop_match) <= 120);
alter table public.competitions add column if not exists shop_count integer check (shop_count is null or shop_count >= 0);
alter table public.competitions add column if not exists won_prize text check (won_prize is null or length(won_prize) <= 240);
alter table public.competitions add column if not exists won_value numeric(12,2) check (won_value is null or won_value >= 0);
alter table public.competitions add column if not exists won_on date;

alter table public.competition_prefs add column if not exists purchase_if_shop boolean not null default true;
alter table public.competition_prefs add column if not exists freebies_searched_at timestamptz;

-- 2. The shared pool: competitions found for anyone, without anything about
-- who found them. Only the server reads and writes it.
create table if not exists public.competition_pool (
  id                uuid primary key default gen_random_uuid(),
  url               text not null unique check (length(url) <= 600 and url ~ '^https?://'),
  title             text not null check (length(title) <= 160),
  host              text check (host is null or length(host) <= 80),
  prize             text check (prize is null or length(prize) <= 240),
  prize_value       numeric(12,2) check (prize_value is null or prize_value >= 0),
  closes_on         date,
  entry_method      text check (entry_method is null or entry_method in ('form', 'social', 'purchase', 'skill', 'other')),
  purchase_required boolean,
  entry_frequency   text check (entry_frequency is null or entry_frequency in ('once', 'daily', 'weekly')),
  odds              text check (odds is null or odds in ('good', 'fair', 'long')),
  prize_count       integer check (prize_count is null or prize_count >= 1),
  region            text check (region is null or length(region) <= 60),
  tags              text[] not null default '{}' check (cardinality(tags) <= 12),
  base_score        smallint check (base_score is null or base_score between 1 and 10),
  added_at          timestamptz not null default now(),
  last_seen_at      timestamptz not null default now()
);
create index if not exists competition_pool_open_idx on public.competition_pool(closes_on);
alter table public.competition_pool enable row level security;
revoke all on public.competition_pool from anon, authenticated;

-- 3. Freebies: birthday rewards, free samples, product-testing panels, free events.
create table if not exists public.competition_freebies (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind         text not null check (kind in ('birthday', 'sample', 'panel', 'event', 'other')),
  title        text not null check (length(title) <= 160),
  host         text check (host is null or length(host) <= 80),
  url          text not null check (length(url) <= 600 and url ~ '^https?://'),
  details      text check (details is null or length(details) <= 300),
  how          text check (how is null or length(how) <= 300),
  valid_until  date,
  status       text not null default 'new' check (status in ('new', 'saved', 'joined', 'done', 'skipped')),
  found_at     timestamptz not null default now(),
  unique (user_id, url)
);
create index if not exists competition_freebies_user_idx on public.competition_freebies(user_id, kind);
alter table public.competition_freebies enable row level security;
revoke all on public.competition_freebies from anon;
grant select, insert, update, delete on public.competition_freebies to authenticated;
drop policy if exists "People manage their own" on public.competition_freebies;
create policy "People manage their own" on public.competition_freebies for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "require 2fa when enrolled" on public.competition_freebies;
create policy "require 2fa when enrolled" on public.competition_freebies as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
