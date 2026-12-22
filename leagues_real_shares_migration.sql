-- Leagues: mark real shares from your portfolio as league investments.
-- Run AFTER leagues_extras_migration.sql and BEFORE deploying.
--
--   league_real_shares   one row per share a person links to a league
--     shares   how many of them count (null = all you hold, kept up to date)
--     paid     what you paid for each (null = the price in your portfolio)
--
-- Private to the person who marked them: the other members never see these, and
-- they don't affect scores. Only the server reads and writes the table, so
-- there are no policies for signed-in users. Safe to run more than once.

begin;

create table if not exists public.league_real_shares (
  league_id    uuid not null,
  user_id      uuid not null,
  symbol       text not null,
  shares       numeric check (shares > 0),
  paid         numeric check (paid >= 0),
  marked_at    timestamptz not null default now(),
  primary key (league_id, user_id, symbol),
  -- Leaving, being removed, deleting the league or the account clears them.
  foreign key (league_id, user_id) references public.league_members (league_id, user_id) on delete cascade
);
create index if not exists league_real_shares_user_idx on public.league_real_shares (user_id);

alter table public.league_real_shares enable row level security;
revoke all on public.league_real_shares from anon, authenticated;
grant all on public.league_real_shares to service_role;

commit;

-- Check: should list six league tables, each with rowsecurity = true.
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'league%' order by 1;
