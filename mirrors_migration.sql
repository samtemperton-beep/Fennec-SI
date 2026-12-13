-- Mirrors: copies of your own money with different choices, to test against yourself.
--
-- A mirror has the same income and the same everyday life as you, but its own
-- choices (levers): different investments, spending some categories differently,
-- spare money going somewhere else, different KiwiSaver settings. Nothing is
-- bought or moved: Fennec works out what would have happened.
--
--   started_on       the day the live race against you began
--   start_holdings   your holdings that day (code, market, shares), so the
--                    race compares the same starting portfolio
--   levers           the mirror's choices (see backend/src/services/mirrors.ts)
--
-- People read their own mirrors. Changes go through the server, which keeps
-- the free / Premium limit on how many each person has.
--
-- Safe to run more than once.

begin;

create table if not exists public.mirrors (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 40),
  levers          jsonb not null default '{}'::jsonb,
  started_on      date not null default current_date,
  start_holdings  jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists mirrors_user_idx on public.mirrors (user_id, created_at);

alter table public.mirrors enable row level security;
drop policy if exists "mirrors_select_own" on public.mirrors;
create policy "mirrors_select_own" on public.mirrors for select using (user_id = auth.uid());

grant select on public.mirrors to authenticated;
grant all on public.mirrors to service_role;

commit;
