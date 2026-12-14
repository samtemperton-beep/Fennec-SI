-- Mirrors notifications: when a mirror pulls ahead of you (or you overtake it),
-- and a Monday summary of the races.
--
--   notification_prefs.mirror_alerts   the switch in Notifications → Preferences
--   mirrors.last_race_delta            where the race stood at the last daily check
--   mirrors.last_week_delta            where it stood at the last Monday summary
--
-- Run this BEFORE deploying: saving preferences writes mirror_alerts.
-- Safe to run more than once.

begin;

alter table public.notification_prefs add column if not exists mirror_alerts boolean not null default true;
alter table public.mirrors add column if not exists last_race_delta numeric(14,2);
alter table public.mirrors add column if not exists last_week_delta numeric(14,2);

commit;
