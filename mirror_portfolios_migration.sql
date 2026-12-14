-- Mirror portfolios: lists of shares and funds, with a % of the money in each,
-- made in Investing → Mirror portfolios. Each shows how $10,000 in it would have
-- done over the last year against $10,000 in the person's own shares. A mirror
-- (Finance → Mirrors) can then start from one, to test it alongside other
-- changes. Nothing is bought.
--
--   holdings   [{ "symbol": "VOO", "weight": 50 }, ...]  Yahoo symbols
--              (FPH.NZ, CBA.AX, VOO); weights add up to 100
--
-- People read their own. Changes go through the server, which checks symbols
-- and keeps a limit on how many each person has.
--
-- Safe to run more than once.

begin;

create table if not exists public.mirror_portfolios (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  holdings    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists mirror_portfolios_user_idx on public.mirror_portfolios (user_id, created_at);

alter table public.mirror_portfolios enable row level security;
drop policy if exists "mirror_portfolios_select_own" on public.mirror_portfolios;
create policy "mirror_portfolios_select_own" on public.mirror_portfolios for select using (user_id = auth.uid());

grant select on public.mirror_portfolios to authenticated;
grant all on public.mirror_portfolios to service_role;

commit;
