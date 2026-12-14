import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { ask, DealSearchError } from './dealFinder';
import { classify, type SpendKind } from './dealSpend';
import { notify, prefsFor, nzNow } from './notify';
import { getPlatformSettings } from '../middleware/auth';
import { canUse } from './plans';
import { runMirrors, type MirrorRow } from './mirrors';

// Deals, Phase 3 (deals_review_migration.sql):
//  - Savings Fennec spots itself: when someone moves a good share of their
//    grocery or fuel spending to a cheaper chain, an estimated saving for that
//    month (the money moved times a typical price gap), marked as spotted and
//    estimated. Once per kind and month.
//  - A monthly savings review on the 1st: last month against the three before,
//    savings logged, points expiring, and a few things to try, written by the AI
//    from totals by store only (never transaction descriptions).

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

const KINDS: SpendKind[] = ['grocery', 'fuel', 'clothing'];
const LABEL: Record<SpendKind, string> = { grocery: 'groceries', fuel: 'fuel', clothing: 'clothing' };
// Chains that are usually cheaper, and the typical gap used for the estimate.
// Groceries: independent comparisons put Pak'nSave about 5-6% under Woolworths
// and New World. Fuel: independents and supermarket stations usually run a few
// cents a litre under the big brands, about 3%.
const CHEAPER: Partial<Record<SpendKind, { stores: string[]; gap: number; why: string }>> = {
  grocery: { stores: ["Pak'nSave"], gap: 0.05, why: "Pak'nSave is about 5% cheaper on the same items in independent comparisons" },
  fuel: { stores: ['Gull', 'Waitomo', 'NPD', 'Costco Fuel', "Pak'nSave Fuel", 'Allied', 'Challenge', 'Tasman Fuels'], gap: 0.03, why: 'independent and supermarket stations usually run a few cents a litre cheaper' },
};

const money = (n: number) => `$${Math.round(n).toLocaleString('en-NZ')}`;
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-NZ', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function shiftMonth(m: string, n: number) { const d = new Date(`${m}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); }
const lastDay = (m: string) => { const d = new Date(`${shiftMonth(m, 1)}-01T12:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
export const previousMonth = () => shiftMonth(nzNow().date.slice(0, 7), -1);

type Month = Record<SpendKind, { total: number; stores: Map<string, number> }>;

/** Grocery, fuel and clothing spending by store for the month and the three before it. */
async function monthsOfSpend(userId: string, month: string): Promise<Map<string, Month>> {
  const from = `${shiftMonth(month, -3)}-01`, to = lastDay(month);
  const out = new Map<string, Month>();
  for (let page = 0; page < 20; page++) {
    const { data, error } = await supabase.from('fin_transactions')
      .select('date, description, amount, category:fin_categories!category_id(name), account:fin_accounts!inner(is_business)')
      .eq('user_id', userId).eq('account.is_business', false).gte('date', from).lte('date', to).lt('amount', 0)
      .order('date').range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const t of (data ?? []) as any[]) {
      const c = classify(t.description, t.category?.name ?? null);
      if (!c) continue;
      const m = String(t.date).slice(0, 7);
      if (!out.has(m)) out.set(m, { grocery: { total: 0, stores: new Map() }, fuel: { total: 0, stores: new Map() }, clothing: { total: 0, stores: new Map() } });
      const k = out.get(m)![c.kind];
      const amt = -Number(t.amount);
      k.total += amt;
      k.stores.set(c.store, (k.stores.get(c.store) ?? 0) + amt);
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

function baseline(months: Map<string, Month>, month: string, kind: SpendKind) {
  const prior = [1, 2, 3].map(n => months.get(shiftMonth(month, -n))).filter((m): m is Month => !!m && m[kind].total > 0);
  if (!prior.length) return null;
  const total = prior.reduce((t, m) => t + m[kind].total, 0) / prior.length;
  const stores = new Map<string, number>();
  for (const m of prior) for (const [s, v] of m[kind].stores) stores.set(s, (stores.get(s) ?? 0) + v / prior.length);
  return { total, stores, months: prior.length };
}

/** Estimated savings from moving spending to cheaper chains in `month`. Returns what was added. */
export async function spotSavings(userId: string, month: string, months?: Map<string, Month>) {
  const data = months ?? await monthsOfSpend(userId, month);
  const now = data.get(month);
  const added: { kind: SpendKind; amount: number; note: string }[] = [];
  if (!now) return added;
  for (const kind of ['grocery', 'fuel'] as SpendKind[]) {
    const rule = CHEAPER[kind]!;
    const base = baseline(data, month, kind);
    const total = now[kind].total;
    if (!base || total < 100) continue;
    const cheap = (m: Map<string, number>) => rule.stores.reduce((t, s) => t + (m.get(s) ?? 0), 0);
    const shareNow = cheap(now[kind].stores) / total;
    const shareBefore = base.total ? cheap(base.stores) / base.total : 0;
    if (shareNow - shareBefore < 0.15) continue;
    const moved = (shareNow - shareBefore) * total;
    const amount = Math.round(moved * rule.gap * 100) / 100;
    if (moved < 50 || amount < 2) continue;
    const key = `${kind}-switch:${month}`;
    const { data: exists, error } = await supabase.from('savings_log').select('id').eq('user_id', userId).eq('auto_key', key).maybeSingle();
    if (error) throw new DealSearchError('Run deals_review_migration.sql first.');
    if (exists) continue;
    const where = rule.stores.filter(s => (now[kind].stores.get(s) ?? 0) > 0).join(' and ');
    const note = `Moved about ${money(moved)} of ${LABEL[kind]} to ${where} in ${monthName(month)} (spotted by Fennec; ${rule.why})`.slice(0, 200);
    const { error: e } = await supabase.from('savings_log').insert({
      user_id: userId, kind, amount, note, saved_on: lastDay(month), estimated: true, source: 'auto', auto_key: key,
    });
    if (!e) added.push({ kind, amount, note });
  }
  return added;
}

/** How each of the person's mirrors would have done against them in `month` alone (from the 12-month replay). */
export async function mirrorsForMonth(userId: string, month: string) {
  const { data, error } = await supabase.from('mirrors').select('id, name, levers, started_on, start_holdings, created_at').eq('user_id', userId).order('created_at');
  if (error || !data?.length) return [];
  const { results } = await runMirrors(supabase, userId, data as MirrorRow[]);
  const end = lastDay(month), before = lastDay(shiftMonth(month, -1));
  return results.flatMap(r => {
    const at = (d: string) => r.replay.points.find(p => p.date === d);
    const a = at(before), b = at(end);
    if (!a || !b) return [];
    return [{ name: r.name, gain: Math.round(b.delta - a.delta), year: Math.round(b.delta) }];
  }).sort((x, y) => y.gain - x.gain);
}

export interface SavingsReview {
  headline: string; summary: string; tries: { title: string; detail: string }[]
  numbers: { month: string; kinds: { kind: SpendKind; total: number; usual: number | null; top: { store: string; total: number }[] }[]; saved: number; spotted: number }
  // Each mirror's gain on the person in this month, and its lead over the year to the month's end.
  mirrors?: { name: string; gain: number; year: number }[]
}

/** Writes (or rewrites) the review of `month` and saves it. */
export async function writeReview(userId: string, month: string): Promise<SavingsReview> {
  const data = await monthsOfSpend(userId, month);
  const spotted = await spotSavings(userId, month, data);
  const now = data.get(month);
  if (!now) throw new DealSearchError(`No grocery, fuel or clothing spending found for ${monthName(month)}.`);

  const kinds = KINDS.map(kind => {
    const base = baseline(data, month, kind);
    return {
      kind, total: Math.round(now[kind].total), usual: base ? Math.round(base.total) : null,
      top: [...now[kind].stores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([store, total]) => ({ store, total: Math.round(total) })),
    };
  });
  const [{ data: saved }, { data: cards }, { data: prefs }] = await Promise.all([
    supabase.from('savings_log').select('kind, amount, source').eq('user_id', userId).gte('saved_on', `${month}-01`).lte('saved_on', lastDay(month)),
    supabase.from('loyalty_cards').select('program, points, points_label, expires_on').eq('user_id', userId).gte('expires_on', nzNow().date).lte('expires_on', `${shiftMonth(month, 3)}-01`),
    supabase.from('local_deal_prefs').select('grocery_compare, fuel_summary, clothing_upcoming').eq('user_id', userId).maybeSingle(),
  ]);
  const mirrors = await mirrorsForMonth(userId, month).catch(e => { console.error(`[deals] review mirrors ${userId.slice(0, 8)}: ${e?.message ?? e}`); return []; });
  const savedTotal = (saved ?? []).reduce((t, s) => t + Number(s.amount), 0);
  const spottedTotal = (saved ?? []).filter(s => s.source === 'auto').reduce((t, s) => t + Number(s.amount), 0);

  const facts = {
    month: monthName(month),
    spending: kinds.map(k => ({ what: LABEL[k.kind], this_month: k.total, usual_month: k.usual, main_stores: k.top })),
    savings_logged_this_month: Math.round(savedTotal), of_which_spotted_by_fennec: Math.round(spottedTotal), spotted_now: spotted.map(s => s.note),
    loyalty_points_expiring: (cards ?? []).map(c => ({ programme: c.program, points: c.points, label: c.points_label, expires: c.expires_on })),
    cheapest_store_for_their_grocery_list: (prefs?.grocery_compare as any)?.compare?.slice?.(0, 3) ?? null,
    fuel: (prefs?.fuel_summary as any) ? { typical_price_nearby: (prefs!.fuel_summary as any).area_average, discounts: (prefs!.fuel_summary as any).discounts?.slice?.(0, 3) } : null,
    mirrors: mirrors.length ? mirrors.map(m => ({ name: m.name, gain_on_you_this_month: m.gain, lead_over_last_12_months: m.year })) : null,
    clothing_sales_coming: (prefs?.clothing_upcoming as any)?.slice?.(0, 2) ?? null,
  };
  const prompt = `You write a short monthly savings review for someone in New Zealand using a budgeting app. Here are the facts for ${facts.month} (NZD; "usual_month" is the average of up to three months before; spending is by store, worked out from their bank transactions):

${JSON.stringify(facts)}

Write in plain, friendly New Zealand English, like a sensible friend. Use only these numbers; don't invent prices or stores. "mirrors" (if any) are copies of them the person set up in the app with different spending, saving or investing choices, replayed on their real transactions: gain_on_you_this_month is how much better (or, if negative, worse) off that copy would have been from this month alone. If there are mirrors, add one sentence to the summary naming the one that would have done best this month and by about how much. Any money you mention as a possible saving is an estimate: say "about". Don't give investment or financial-product advice. If spending went up, say so kindly without lecturing.

Reply with JSON only, no other text:
{"headline": up to 12 words, "summary": two or three sentences on how the month went for groceries, fuel and clothing against usual, and savings made, "tries": [{"title": a short action, "detail": one or two sentences, specific to their stores and numbers}]}
Up to three tries, most valuable first (e.g. a cheaper store for their list, a fuel discount that fits where they fill up, points about to expire, waiting for a sale).`;
  const raw = await ask(prompt);
  let r: any;
  try { r = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { throw new DealSearchError("Couldn't write the review just now. Please try again."); }
  const s = (x: any, n: number) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
  const review: SavingsReview = {
    headline: s(r?.headline, 120) || `Your ${facts.month} savings review`,
    summary: s(r?.summary, 700),
    tries: (Array.isArray(r?.tries) ? r.tries : []).map((t: any) => ({ title: s(t?.title, 100), detail: s(t?.detail, 400) })).filter((t: any) => t.title).slice(0, 3),
    numbers: { month, kinds, saved: Math.round(savedTotal * 100) / 100, spotted: Math.round(spottedTotal * 100) / 100 },
    ...(mirrors.length ? { mirrors } : {}),
  };
  const { error } = await supabase.from('savings_reviews').upsert({ user_id: userId, month, review, created_at: new Date().toISOString() }, { onConflict: 'user_id,month' });
  if (error) throw new DealSearchError(/savings_reviews/.test(error.message) ? 'Run deals_review_migration.sql first.' : error.message);
  return review;
}

let ticking = false;

/** In the first three days of a month (from 7am), last month's review for people using Deals. */
export async function savingsReviewTick(perRun = 10) {
  const { date, hour } = nzNow();
  if (Number(date.slice(8, 10)) > 3 || hour < 7 || ticking) return;
  ticking = true;
  try {
    const month = previousMonth();
    const [settings, { data: profiles }, { data: people, error }, { data: done }] = await Promise.all([
      getPlatformSettings(),
      supabase.from('profiles').select('id, subscription_tier'),
      supabase.from('local_deal_prefs').select('user_id'),
      supabase.from('savings_reviews').select('user_id').eq('month', month),
    ]);
    if (error || !done) return; // before the migrations
    const premium = new Set((profiles ?? []).filter(p => p.subscription_tier === 'premium').map(p => p.id as string));
    const have = new Set(done.map(d => d.user_id as string));
    let ran = 0;
    for (const p of people ?? []) {
      if (ran >= perRun) break;
      if (have.has(p.user_id) || !canUse(settings, 'local_deals', premium.has(p.user_id))) continue;
      ran++;
      try {
        const r = await writeReview(p.user_id, month);
        if ((await prefsFor(p.user_id)).deal_alerts) {
          await notify(p.user_id, { type: 'savings_review', key: `review:${month}`, link: '/app/deals', title: r.headline, body: r.summary.slice(0, 240) });
        }
      } catch (e: any) {
        if (!(e instanceof DealSearchError)) console.error(`[deals] review ${p.user_id.slice(0, 8)} failed: ${e?.message ?? e}`);
        // No spending to review: mark it done so it isn't retried every hour.
        else await supabase.from('savings_reviews').upsert({ user_id: p.user_id, month, review: { empty: true, reason: e.message } }, { onConflict: 'user_id,month' });
      }
    }
    if (ran) console.log(`[deals] ${ran} savings review(s) for ${month}`);
  } finally { ticking = false; }
}
