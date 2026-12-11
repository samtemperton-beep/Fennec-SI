-- Competitions: "Shared my phone" on an entered competition, so the after-draw
-- reminder can say to reply STOP to the promoter's texts, and when that's done.
-- Run once in the Supabase SQL Editor. Safe to re-run.

alter table public.competitions add column if not exists phone_shared boolean not null default false;
alter table public.competitions add column if not exists phone_stopped_at timestamptz;
