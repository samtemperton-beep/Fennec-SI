-- Deals, Phase 3: a monthly savings review, and savings Fennec spots itself
-- from changes in spending (always marked as estimates).
-- Run once in the Supabase SQL Editor, after deals_local_migration.sql. Safe to re-run.

create table if not exists public.savings_reviews (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  month       text not null check (month ~ '^\d{4}-\d{2}$'),
  review      jsonb not null,   -- {headline, summary, tries: [{title, detail}], numbers: {...}}
  created_at  timestamptz not null default now(),
  unique (user_id, month)
);
alter table public.savings_reviews enable row level security;
revoke all on public.savings_reviews from anon, authenticated;
grant select, delete on public.savings_reviews to authenticated;
drop policy if exists "People see their own" on public.savings_reviews;
create policy "People see their own" on public.savings_reviews for select to authenticated using (auth.uid() = user_id);
drop policy if exists "People remove their own" on public.savings_reviews;
create policy "People remove their own" on public.savings_reviews for delete to authenticated using (auth.uid() = user_id);
drop policy if exists "require 2fa when enrolled" on public.savings_reviews;
create policy "require 2fa when enrolled" on public.savings_reviews as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Where a saving came from: typed in, a deal marked used, or spotted by Fennec.
alter table public.savings_log add column if not exists source text not null default 'manual' check (source in ('manual', 'deal', 'auto'));
-- One spotted saving per kind and month, so running the check again never counts twice.
alter table public.savings_log add column if not exists auto_key text check (auto_key is null or length(auto_key) <= 60);
create unique index if not exists savings_log_auto_key on public.savings_log(user_id, auto_key) where auto_key is not null;
