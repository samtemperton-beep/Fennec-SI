-- Leagues (Community → Leagues): friends each pick a team of shares with the
-- same pretend budget and see whose does best. Pretend money only: nothing is
-- bought, and Fennec never takes, holds or pays out money.
--
--   leagues         one per game: its rules, dates and invite code
--   league_members  who's in it, and the team they picked
--   league_swaps    one pick swapped for another during the game
--
-- Only the server reads and writes these (it hides other people's picks until
-- the game starts), so there are no policies for signed-in users.
--
-- Run this BEFORE deploying: saving notification preferences writes league_alerts.
-- Safe to run more than once.

begin;

create table if not exists public.leagues (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid references auth.users(id) on delete set null,
  name         text not null check (char_length(name) between 1 and 40),
  rules        jsonb not null,
  starts_on    date not null,
  ends_on      date not null check (ends_on > starts_on),
  invite_code  text not null unique,
  results      jsonb,
  finished_at  timestamptz,
  created_at   timestamptz not null default now()
);

create table if not exists public.league_members (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references public.leagues(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  picks        jsonb not null default '[]'::jsonb,
  picked_at    timestamptz,
  last_rank    int,
  left_at      timestamptz,
  joined_at    timestamptz not null default now(),
  unique (league_id, user_id)
);
create index if not exists league_members_user_idx on public.league_members (user_id);

-- period and n number each person's swaps, so the limit holds even if two are sent at once.
create table if not exists public.league_swaps (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references public.leagues(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  sold         text not null,
  bought       text not null,
  period       int not null,
  n            int not null,
  made_at      timestamptz not null default now(),
  unique (league_id, user_id, period, n)
);

alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
alter table public.league_swaps enable row level security;
revoke all on public.leagues, public.league_members, public.league_swaps from anon, authenticated;
grant all on public.leagues, public.league_members, public.league_swaps to service_role;

alter table public.notification_prefs add column if not exists league_alerts boolean not null default true;

commit;

-- Check: should list the three league tables, each with rowsecurity = true.
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'league%' order by 1;
