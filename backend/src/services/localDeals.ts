import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { findGroceryDeals, findFuelPrices, findShoppingDeals, findProduct, SHOP_CATEGORIES, DealSearchError, type LocalDeal, type ShopCategory } from './dealFinder';
import { notify, prefsFor, nzNow } from './notify';
import { getPlatformSettings } from '../middleware/auth';
import { canUse } from './plans';
import { refreshFuel, refreshFood, placesNear, describePlaces, type FoodBenchmark } from './priceData';
import { reportsNear } from './fuelReports';
import { dueBefore } from './saleDays';
import { matchItem, priceSignal } from './foodMatch';

// Deals → Groceries, Fuel and Shopping (deals_local_migration.sql, and
// deals_shopping_migration.sql: Shopping is stored as 'clothing', which it began as). Weekly
// searches (fuel twice a week) for the person's area, chosen stores and list;
// what's found replaces the last search's unsaved results. Plus loyalty points
// expiry reminders.

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

export type LocalKind = 'grocery' | 'fuel' | 'clothing';
export const LOCAL_KINDS: LocalKind[] = ['grocery', 'fuel', 'clothing'];
const PATH: Record<LocalKind, string> = { grocery: 'groceries', fuel: 'fuel', clothing: 'shopping' };
const DAY = 24 * 3600_000;
/** How often each is searched in the background. Fuel prices move fastest. */
const EVERY: Record<LocalKind, number> = { grocery: 7 * DAY, fuel: 3.5 * DAY, clothing: 7 * DAY };
export const LOCAL_MANUAL_GAP_MS = 6 * 3600_000;
const money = (n: number) => `$${n.toFixed(2)}`;
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export async function runLocalDeals(userId: string, kind: LocalKind) {
  const { data: p, error } = await supabase.from('local_deal_prefs').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new DealSearchError('Run deals_local_migration.sql first.');
  if (!p?.area && kind !== 'clothing') throw new DealSearchError('Add your town or suburb first.');

  let deals: LocalDeal[]; let patch: Record<string, unknown>;
  if (kind === 'grocery') {
    if (!p.grocery_stores?.length || !p.staples?.length) throw new DealSearchError('Choose your supermarkets and add a few things you usually buy.');
    const near = await placesNear(p.area).catch(() => null);
    const r = await findGroceryDeals({ area: p.area, stores: p.grocery_stores, staples: p.staples, nearby: near?.supermarkets.length ? describePlaces(near.supermarkets) : undefined });
    deals = r.deals; patch = { grocery_compare: r.summary, last_grocery_at: new Date().toISOString() };
  } else if (kind === 'fuel') {
    const [near, mbie] = await Promise.all([placesNear(p.area).catch(() => null), refreshFuel().catch(() => null)]);
    const fuelKey = (p.fuel_type === '98' ? '95' : p.fuel_type ?? '91') as '91' | '95' | 'diesel';
    const seen = near ? (await reportsNear(userId, near).catch(() => [])).filter(x => x.fuel_type === (p.fuel_type ?? '91')).slice(0, 8) : [];
    const reported = seen.map(x => `${x.station} ${x.price.toFixed(2)} (${Math.max(1, Math.round((Date.now() - Date.parse(x.reported_at)) / 3600_000))}h ago)`).join('; ');
    const r = await findFuelPrices({ area: p.area, fuel: p.fuel_type ?? '91', brands: p.fuel_brands ?? [], nearby: near?.fuel.length ? describePlaces(near.fuel) : undefined, national: mbie?.prices[fuelKey] ?? null, reported: reported || undefined });
    deals = r.deals; patch = { fuel_summary: r.summary, last_fuel_at: new Date().toISOString() };
  } else {
    if (!p?.clothing_stores?.length && !p?.clothing_brands?.length) throw new DealSearchError('Add a few stores or brands you like.');
    const categories = ((p.shop_categories ?? ['clothing']) as string[]).filter((c): c is ShopCategory => c in SHOP_CATEGORIES);
    if (!categories.length) throw new DealSearchError('Choose at least one thing to look for sales on.');
    const r = await findShoppingDeals({ area: p.area, categories, stores: p.clothing_stores ?? [], brands: p.clothing_brands ?? [], who: p.clothing_for });
    deals = r.deals; patch = { clothing_upcoming: r.summary, last_clothing_at: new Date().toISOString() };
  }

  // The last search's results go, except ones the person saved or used.
  // Shopping's product searches (they have an item) stay for a month.
  const old = supabase.from('local_deals').delete().eq('user_id', userId).eq('kind', kind).in('status', ['new', 'hidden']);
  await (kind === 'clothing' ? old.or(`item.is.null,found_at.lt.${new Date(Date.now() - 30 * DAY).toISOString()}`) : old);
  if (deals.length) {
    const { error: e } = await supabase.from('local_deals').insert(deals.map(d => ({ ...d, kind, user_id: userId })));
    if (e) throw new Error(e.message);
  }
  await supabase.from('local_deal_prefs').update(patch).eq('user_id', userId);
  return { found: deals.length, deals };
}

// Each product search is a paid web search, so there's a daily number per person,
// and one at a time. Kept in memory: a restart only makes it more generous.
export const PRODUCT_SEARCHES_A_DAY = 10;
const productRuns = new Map<string, number[]>();
const productBusy = new Set<string>();

/** Why a product search can't start now, or null if it can. */
export function productSearchBlocked(userId: string): string | null {
  if (productBusy.has(userId)) return 'A product search is already running. Give it a minute to finish.';
  const recent = (productRuns.get(userId) ?? []).filter(t => t > Date.now() - DAY);
  return recent.length >= PRODUCT_SEARCHES_A_DAY ? `That's ${PRODUCT_SEARCHES_A_DAY} product searches in 24 hours. You can search again later.` : null;
}

/** Deals → Shopping → Find a product. Kept as Shopping deals with `item` set. */
export async function runProductSearch(userId: string, q: { what: string; condition: 'new' | 'used' | 'either'; max: number | null }) {
  productBusy.add(userId);
  productRuns.set(userId, [...(productRuns.get(userId) ?? []).filter(t => t > Date.now() - DAY), Date.now()]);
  try {
    const { data: p } = await supabase.from('local_deal_prefs').select('area, clothing_stores').eq('user_id', userId).maybeSingle();
    const r = await findProduct({ ...q, area: p?.area ?? null, stores: p?.clothing_stores ?? [] });
    if (r.deals.length) {
      // The same product's last results go once the new ones are in, except saved or used ones.
      const { data: before } = await supabase.from('local_deals').select('id, item').eq('user_id', userId).eq('kind', 'clothing').not('item', 'is', null).in('status', ['new', 'hidden']);
      const { error } = await supabase.from('local_deals').insert(r.deals.map(d => ({ ...d, kind: 'clothing', user_id: userId })));
      if (error) throw new Error(error.message);
      const gone = (before ?? []).filter(d => String(d.item).toLowerCase() === q.what.toLowerCase()).map(d => d.id);
      if (gone.length) await supabase.from('local_deals').delete().eq('user_id', userId).in('id', gone);
    }
    return { item: q.what, found: r.deals.length, typical_price: r.typical_price, tip: r.tip };
  } finally { productBusy.delete(userId); }
}

function headline(kind: LocalKind, deals: LocalDeal[]): { title: string; body: string } | null {
  if (!deals.length) return null;
  if (kind === 'grocery') {
    const mine = deals.filter(d => d.item);
    if (!mine.length) return null;
    return {
      title: `${mine.length} special${mine.length === 1 ? '' : 's'} on things you buy`,
      body: mine.slice(0, 3).map(d => `${d.item ?? d.title} ${d.price !== null ? money(d.price) : ''} at ${d.store ?? 'your supermarket'}`.trim()).join('; ') + '.',
    };
  }
  if (kind === 'fuel') {
    const c = deals[0];
    return { title: `Cheapest fuel near you: $${c.price!.toFixed(3)}/L`, body: `${c.title}${c.location ? `, ${c.location}` : ''}. Prices change daily, so check before you go.` };
  }
  return { title: `${deals.length} sale${deals.length === 1 ? '' : 's'} on now`, body: deals.slice(0, 3).map(d => `${d.store ?? d.title}${d.discount ? ` ${d.discount}` : ''}`).join('; ') + '.' };
}

/** When a new month of Stats NZ prices arrives: things on someone's list that are
 * cheaper than usual (a good time to stock up). Once per person and month. */
let foodNewsFor = '';
async function foodNews(food: FoodBenchmark) {
  if (foodNewsFor === food.period) return;
  const { data: prefs, error } = await supabase.from('local_deal_prefs').select('user_id, staples, grocery_active');
  if (error) return;
  for (const p of prefs ?? []) {
    if (!p.grocery_active || !p.staples?.length) continue;
    const cheap = [...new Map((p.staples as string[]).map(s => [s, matchItem(s, food.items)] as const)
      .filter(([, i]) => i && priceSignal(i) === 'cheaper').map(([s, i]) => [i!.name, { s, i: i! }])).values()];
    if (!cheap.length || !(await prefsFor(p.user_id)).deal_alerts) continue;
    await notify(p.user_id, {
      type: 'local_deals', key: `food-usual:${food.period}`, link: '/app/deals/groceries',
      title: `Cheaper than usual: ${cheap.slice(0, 3).map(c => c.s.toLowerCase()).join(', ')}`,
      body: cheap.slice(0, 4).map(c => `${c.s} ${money(c.i.price)} (usually ${money(c.i.usual!)})`).join('; ') + `. Stats NZ’s NZ average prices for ${new Date(`${food.period.replace('.', '-')}-15T12:00:00Z`).toLocaleDateString('en-NZ', { month: 'long', timeZone: 'UTC' })}, lower than over the year before, so worth stocking up when you see them on special.`,
    });
  }
  foodNewsFor = food.period;
}

let ticking = false;

/** Called hourly from the deals job. A few searches per run so a backlog spreads out. */
export async function localDealsTick(perRun = 10) {
  if (ticking) return;
  ticking = true;
  try {
    // The national price data, refreshed every few days (quiet before the migration).
    await refreshFuel().catch(() => null);
    const food = await refreshFood().catch(() => null);
    if (food) await foodNews(food);
    const [settings, { data: profiles }, { data: prefs, error }] = await Promise.all([
      getPlatformSettings(),
      supabase.from('profiles').select('id, subscription_tier'),
      supabase.from('local_deal_prefs').select('user_id, area, grocery_active, fuel_active, clothing_active, grocery_stores, staples, clothing_stores, clothing_brands, shop_categories, last_grocery_at, last_fuel_at, last_clothing_at'),
    ]);
    if (error) return; // before deals_local_migration.sql
    const premium = new Set((profiles ?? []).filter(p => p.subscription_tier === 'premium').map(p => p.id as string));
    let ran = 0;
    for (const p of prefs ?? []) {
      if (ran >= perRun) break;
      if (!canUse(settings, 'local_deals', premium.has(p.user_id))) continue;
      for (const kind of LOCAL_KINDS) {
        if (ran >= perRun) break;
        if (!(p as any)[`${kind}_active`]) continue;
        const last = (p as any)[`last_${kind}_at`] as string | null;
        // Shopping is searched again when a big sale begins, even mid-week.
        if (last && Date.parse(last) >= (kind === 'clothing' ? dueBefore(EVERY[kind]) : Date.now() - EVERY[kind])) continue;
        const ready = kind === 'grocery' ? p.area && p.grocery_stores?.length && p.staples?.length
          : kind === 'fuel' ? p.area : (p.shop_categories?.length && (p.clothing_stores?.length || p.clothing_brands?.length));
        if (!ready) continue;
        ran++;
        try {
          const r = await runLocalDeals(p.user_id, kind);
          const h = headline(kind, r.deals);
          if (h && (await prefsFor(p.user_id)).deal_alerts) {
            await notify(p.user_id, { type: 'local_deals', key: `local:${kind}:${nzNow().date}`, link: `/app/deals/${PATH[kind]}`, ...h });
          }
        } catch (e: any) { console.error(`[deals] local ${kind} ${p.user_id.slice(0, 8)} failed: ${e?.message ?? e}`); }
      }
    }

    // Loyalty points about to expire (two weeks out), once per card and date.
    const today = nzNow().date;
    const { data: cards } = await supabase.from('loyalty_cards').select('id, user_id, program, points, points_label, expires_on')
      .gte('expires_on', today).lte('expires_on', addDays(today, 14));
    for (const c of cards ?? []) {
      if (!(await prefsFor(c.user_id)).deal_alerts) continue;
      await notify(c.user_id, {
        type: 'loyalty_expiry', key: `loyalty:${c.id}:${c.expires_on}`, link: '/app/deals/loyalty',
        title: `${c.program} ${c.points ? `${Number(c.points).toLocaleString('en-NZ')} ${c.points_label ?? 'points'} ` : ''}expire soon`,
        body: `They expire on ${new Date(`${c.expires_on}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' })}. Use them before then.`,
      });
    }
    if (ran) console.log(`[deals] ${ran} local deal search(es)`);
  } catch (e: any) {
    console.error('[deals] local run failed:', e?.message ?? e);
  } finally { ticking = false; }
}
