-- Deals: Clothing becomes Shopping, with home, electronics and outdoor gear too.
-- Run AFTER deals_local_migration.sql and BEFORE deploying. Safe to run again.
--
--   local_deal_prefs.shop_categories   what someone wants sales for (all four to start)
--   local_deals.category               which of them a sale belongs to
--   more stores and brands can be picked (30 each, up from 15)

begin;

alter table public.local_deal_prefs add column if not exists shop_categories text[] not null default '{clothing,home,electronics,outdoor}';
alter table public.local_deal_prefs drop constraint if exists local_deal_prefs_shop_categories_check;
alter table public.local_deal_prefs add constraint local_deal_prefs_shop_categories_check check (shop_categories <@ '{clothing,home,electronics,outdoor}'::text[]);

alter table public.local_deal_prefs drop constraint if exists local_deal_prefs_clothing_stores_check;
alter table public.local_deal_prefs add constraint local_deal_prefs_clothing_stores_check check (cardinality(clothing_stores) <= 30);
alter table public.local_deal_prefs drop constraint if exists local_deal_prefs_clothing_brands_check;
alter table public.local_deal_prefs add constraint local_deal_prefs_clothing_brands_check check (cardinality(clothing_brands) <= 30);

alter table public.local_deals add column if not exists category text;
alter table public.local_deals drop constraint if exists local_deals_category_check;
alter table public.local_deals add constraint local_deals_category_check check (category is null or category in ('clothing', 'home', 'electronics', 'outdoor'));
update public.local_deals set category = 'clothing' where kind = 'clothing' and category is null;

commit;

-- Check: should list two rows, category and shop_categories.
select table_name, column_name from information_schema.columns
where table_schema = 'public' and column_name in ('category', 'shop_categories') and table_name in ('local_deals', 'local_deal_prefs') order by 2;
