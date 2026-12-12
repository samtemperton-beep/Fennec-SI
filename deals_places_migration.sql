-- Deals: fuel stations and supermarkets from OpenStreetMap, and fuel prices people report.
--  - osm_places: every NZ fuel station and supermarket from the free OpenStreetMap NZ
--    download (Geofabrik, ODbL), loaded every few months by backend/scripts/import-osm-places.js.
--  - area_places (from deals_prices_migration.sql) now just remembers where a town or suburb
--    is (looked up once through OpenStreetMap's Nominatim), so nearby places can be found.
--  - fuel_reports: a price someone saw at a station, shown to Fennec users nearby for 3 days.
--    Others see the station, price and time, never who reported it.
-- Run once in the Supabase SQL Editor, after deals_prices_migration.sql. Safe to re-run.

create table if not exists public.osm_places (
  id          text primary key,                       -- n123 / w456 (OpenStreetMap node or way)
  kind        text not null check (kind in ('fuel', 'supermarket')),
  name        text,
  brand       text,
  street      text,
  suburb      text,
  city        text,
  lat         double precision not null,
  lon         double precision not null,
  updated_at  timestamptz not null default now()
);
create index if not exists osm_places_kind_lat_lon on public.osm_places (kind, lat, lon);
alter table public.osm_places enable row level security;
revoke all on public.osm_places from anon, authenticated;

create table if not exists public.fuel_reports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  place_id     text references public.osm_places(id) on delete set null,
  station      text not null check (length(station) between 2 and 80),
  fuel_type    text not null check (fuel_type in ('91', '95', '98', 'diesel')),
  price        numeric(5,3) not null check (price between 1 and 6),
  lat          double precision not null,
  lon          double precision not null,
  reported_at  timestamptz not null default now()
);
create index if not exists fuel_reports_recent on public.fuel_reports (reported_at desc);
create index if not exists fuel_reports_user on public.fuel_reports (user_id, reported_at desc);
alter table public.fuel_reports enable row level security;
-- The server reads and writes reports (so nobody can see who reported what).
revoke all on public.fuel_reports from anon, authenticated;
