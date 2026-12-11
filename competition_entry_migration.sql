-- Competitions: entry details for autofill, draw dates, and the promoters that
-- email the competitions address (for unsubscribing after the draw).
-- Run once in the Supabase SQL Editor, after deals_migration.sql. Safe to re-run.

-- 1. Entry details: what the "Fennec fill" bookmark puts into entry forms. ──
create table if not exists public.competition_profile (
  user_id     uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  first_name  text check (first_name is null or length(first_name) <= 60),
  last_name   text check (last_name is null or length(last_name) <= 60),
  email       text check (email is null or length(email) <= 120),
  phone       text check (phone is null or length(phone) <= 30),
  street      text check (street is null or length(street) <= 120),
  suburb      text check (suburb is null or length(suburb) <= 60),
  city        text check (city is null or length(city) <= 60),
  postcode    text check (postcode is null or length(postcode) <= 10),
  region      text check (region is null or length(region) <= 60),
  birth_date  date,
  updated_at  timestamptz not null default now()
);

-- 2. When a competition is drawn, and when it was entered. ──────────────────
alter table public.competitions add column if not exists draw_on date;
alter table public.competitions add column if not exists entered_on date;

-- 3. Who emails the competitions address. Written by the server from Gmail
-- (read-only); people can only mark a sender unsubscribed or kept, or remove it.
create table if not exists public.competition_senders (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  sender           text not null check (length(sender) <= 200),
  name             text check (name is null or length(name) <= 120),
  domain           text not null check (length(domain) <= 120),
  competition_id   uuid references public.competitions(id) on delete set null,
  subject          text check (subject is null or length(subject) <= 200),
  first_seen       date not null,
  last_seen        date not null,
  unsubscribe_url  text check (unsubscribe_url is null or (length(unsubscribe_url) <= 1000 and unsubscribe_url ~ '^https://')),
  unsubscribe_mailto text check (unsubscribe_mailto is null or (length(unsubscribe_mailto) <= 500 and unsubscribe_mailto ~* '^mailto:')),
  one_click        boolean not null default false,
  maybe_won        boolean not null default false,
  status           text not null default 'active' check (status in ('active', 'unsubscribed', 'kept')),
  unsubscribed_at  timestamptz,
  unique (user_id, sender)
);
create index if not exists competition_senders_user_idx on public.competition_senders(user_id, last_seen desc);

alter table public.competition_prefs add column if not exists mail_scanned_at timestamptz;

-- 4. Row level security. ───────────────────────────────────────────────────
alter table public.competition_profile enable row level security;
revoke all on public.competition_profile from anon;
grant select, insert, update, delete on public.competition_profile to authenticated;
drop policy if exists "People manage their own" on public.competition_profile;
create policy "People manage their own" on public.competition_profile for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "require 2fa when enrolled" on public.competition_profile;
create policy "require 2fa when enrolled" on public.competition_profile as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Senders: read, change the status, remove. Never write the unsubscribe links,
-- which the server visits.
alter table public.competition_senders enable row level security;
revoke all on public.competition_senders from anon, authenticated;
grant select, delete on public.competition_senders to authenticated;
grant update (status, unsubscribed_at) on public.competition_senders to authenticated;
drop policy if exists "People see their own" on public.competition_senders;
create policy "People see their own" on public.competition_senders for select to authenticated using (auth.uid() = user_id);
drop policy if exists "People change their own" on public.competition_senders;
create policy "People change their own" on public.competition_senders for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "People remove their own" on public.competition_senders;
create policy "People remove their own" on public.competition_senders for delete to authenticated using (auth.uid() = user_id);
drop policy if exists "require 2fa when enrolled" on public.competition_senders;
create policy "require 2fa when enrolled" on public.competition_senders as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
