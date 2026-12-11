-- Competitions: choose the entry email address (Gmail +comps by default, or
-- another address such as a separate Gmail or an email alias), and record
-- which address each competition was entered with, so its mail can be
-- matched even when an alias service rewrites the sender.
-- Run once in the Supabase SQL Editor, after competition_entry_migration.sql. Safe to re-run.

alter table public.competition_prefs add column if not exists entry_address text
  check (entry_address is null or (length(entry_address) <= 200 and entry_address ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

alter table public.competitions add column if not exists entry_email text
  check (entry_email is null or (length(entry_email) <= 200 and entry_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

alter table public.competition_senders add column if not exists to_address text
  check (to_address is null or length(to_address) <= 200);
