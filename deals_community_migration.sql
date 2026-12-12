-- Deals → Community: deals people share with Fennec users near them, "still on?"
-- checks, credit for the savings a share helps others make, and points and badges
-- (in money_rewards, from rewards_migration.sql) for sharing.
-- Run once in the Supabase SQL Editor, after deals_places_migration.sql and
-- rewards_migration.sql. Safe to re-run.
--
-- The server reads and writes all of this, so it can hide who shared anything
-- shared anonymously, place each deal from the sharer's area, and give points.

create table if not exists public.community_deals (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  show_name        boolean not null default true,
  username         text,                                   -- copied when shared with a name
  kind             text not null check (kind in ('grocery', 'fuel', 'clothing', 'other')),
  title            text not null check (length(title) between 3 and 120),
  store            text not null check (length(store) between 2 and 60),
  price            numeric(10,2) check (price is null or (price >= 0 and price < 100000)),
  was_price        numeric(10,2) check (was_price is null or (was_price >= 0 and was_price < 100000)),
  unit             text check (unit is null or length(unit) <= 30),
  url              text check (url is null or (length(url) <= 500 and url like 'https://%')),
  note             text check (note is null or length(note) <= 300),
  area_label       text,
  lat              double precision not null,
  lon              double precision not null,
  expires_on       date not null,
  confirmed_at     timestamptz,                            -- the last "still on"
  still_on         int not null default 0,
  gone             int not null default 0,
  reports          int not null default 0,
  used_count       int not null default 0,
  helped_save      numeric(10,2) not null default 0,       -- estimated savings others logged from it
  status           text not null default 'live' check (status in ('live', 'gone', 'hidden')),
  local_deal_id    uuid,                                   -- when shared from a Fennec search result
  created_at       timestamptz not null default now()
);
create index if not exists community_deals_live on public.community_deals (status, expires_on, lat, lon);
create index if not exists community_deals_user on public.community_deals (user_id, created_at desc);
alter table public.community_deals enable row level security;
revoke all on public.community_deals from anon, authenticated;

-- One vote, use and report per person per deal.
create table if not exists public.community_deal_actions (
  deal_id     uuid not null references public.community_deals(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  action      text not null check (action in ('still_on', 'gone', 'used', 'report')),
  amount      numeric(10,2),                               -- for used: the saving they logged
  reason      text check (reason is null or length(reason) <= 200),
  created_at  timestamptz not null default now(),
  primary key (deal_id, user_id, action)
);
alter table public.community_deal_actions enable row level security;
revoke all on public.community_deal_actions from anon, authenticated;

-- Fuel prices people report can now carry their username too (off by default).
alter table public.fuel_reports add column if not exists show_name boolean not null default false;
alter table public.fuel_reports add column if not exists username text;

-- The server needs these (some projects don't grant new tables to it by default).
grant all on public.community_deals, public.community_deal_actions, public.fuel_reports, public.osm_places to service_role;
