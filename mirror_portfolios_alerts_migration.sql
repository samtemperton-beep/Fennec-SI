-- Mirror portfolio notifications: when a mirror portfolio pulls ahead of your
-- shares or falls behind them (counting from the day it was made), and a
-- Monday summary. Uses the same switch as mirrors
-- (notification_prefs.mirror_alerts, Notifications → Preferences → Mirrors).
--
--   mirror_portfolios.last_delta        where it stood at the last daily check
--   mirror_portfolios.last_week_delta   where it stood at the last Monday summary
--
-- Safe to run more than once.

begin;

alter table public.mirror_portfolios add column if not exists last_delta numeric(14,2);
alter table public.mirror_portfolios add column if not exists last_week_delta numeric(14,2);

commit;
