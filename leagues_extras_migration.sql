-- Leagues: draft mode, chat and wish lists. Run AFTER leagues_migration.sql and
-- BEFORE deploying (the server asks for the new columns).
--
--   leagues.draft                  the order people pick in, once a draft starts
--   league_members.wishlist        shares Fennec picks from if a turn runs out
--   league_members.chat_read_at    for the unread count
--   league_draft_picks             one row per turn; no share twice in a league
--   league_messages                the chat, kept with the league
--
-- Only the server reads and writes these, so there are no policies for
-- signed-in users. Safe to run more than once.

begin;

alter table public.leagues add column if not exists draft jsonb;
alter table public.league_members add column if not exists wishlist jsonb not null default '[]'::jsonb;
alter table public.league_members add column if not exists chat_read_at timestamptz;

create table if not exists public.league_draft_picks (
  league_id    uuid not null references public.leagues(id) on delete cascade,
  n            int not null check (n >= 0),
  user_id      uuid not null references auth.users(id) on delete cascade,
  symbol       text not null,
  auto         boolean not null default false,
  picked_at    timestamptz not null default now(),
  primary key (league_id, n),
  unique (league_id, symbol)
);

create table if not exists public.league_messages (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references public.leagues(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  body         text not null check (char_length(body) between 1 and 500),
  created_at   timestamptz not null default now()
);
create index if not exists league_messages_league_idx on public.league_messages (league_id, created_at desc);

alter table public.league_draft_picks enable row level security;
alter table public.league_messages enable row level security;
revoke all on public.league_draft_picks, public.league_messages from anon, authenticated;
grant all on public.league_draft_picks, public.league_messages to service_role;

commit;

-- Check: should list five league tables, each with rowsecurity = true.
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'league%' order by 1;
