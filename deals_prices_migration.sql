-- Deals: free public price data, cached by the server.
--  - MBIE weekly fuel prices (national average board price; via Figure.NZ, CC BY 3.0 NZ)
--  - Stats NZ Food Price Index weighted average prices (CC BY 4.0)
--  - A table for OpenStreetMap stations and supermarkets near an area (ODbL). Not filled yet:
--    the public Overpass server refused automated requests, so it waits for an approved source.
-- Run once in the Supabase SQL Editor. Safe to re-run.

-- National figures, the same for everyone. Anyone signed in can read them.
create table if not exists public.price_benchmarks (
  source      text primary key check (source in ('mbie_fuel', 'statsnz_food')),
  period      text not null,
  data        jsonb not null,
  source_url  text,
  fetched_at  timestamptz not null default now()
);
alter table public.price_benchmarks enable row level security;
revoke all on public.price_benchmarks from anon, authenticated;
grant select on public.price_benchmarks to authenticated;
drop policy if exists "Anyone signed in can read" on public.price_benchmarks;
create policy "Anyone signed in can read" on public.price_benchmarks for select to authenticated using (true);

-- Stations and supermarkets near a town or suburb (empty until there is an approved source).
-- Only the server reads it (people get their own area through the API).
create table if not exists public.area_places (
  area_key     text primary key check (length(area_key) <= 80),
  label        text,
  lat          double precision,
  lon          double precision,
  fuel         jsonb not null default '[]',
  supermarkets jsonb not null default '[]',
  fetched_at   timestamptz not null default now()
);
alter table public.area_places enable row level security;
revoke all on public.area_places from anon, authenticated;

-- Figure.NZ gives each monthly update of the MBIE table a new address and
-- removes old ones, so the address is a setting on the admin page.
insert into public.platform_settings (key, value, description)
values ('fuel_prices_source_url', 'https://figure.nz/table/iojOhrNyYOwt9Syp/download-source-dataset',
        'Deals: CSV of MBIE weekly fuel prices. On figure.nz, search "Energy - Weekly fuel prices", open the newest table, and paste its "download source dataset" link.')
on conflict (key) do nothing;
