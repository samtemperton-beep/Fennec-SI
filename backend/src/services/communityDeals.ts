import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { notify, prefsFor, nzNow } from './notify';
import { locateArea, km } from './priceData';
import { publicUrl } from './compMail';
import { BADGES } from './rewards';

// Deals → Community (deals_community_migration.sql): deals people share with
// Fennec users near them. Others can say it's still on or gone, report it, or
// press Used it, which credits the sharer with the saving it helped make.
// Sharing earns points and badges (money_rewards, the same as budget wins).
// Shares show the sharer's username unless they choose to share anonymously;
// anonymous shares never reveal who made them.

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

export class CommunityDealError extends Error {}

export const NEAR_KM = 25;
const KINDS = ['grocery', 'fuel', 'clothing', 'other'] as const;
type Kind = (typeof KINDS)[number];
const SHARES_PER_DAY = 10;
/** Points, and how many times a day each can be earned (so sharing can't be farmed). */
export const POINTS = {
  deal_share: { points: 10, perDay: 5 },
  price_report: { points: 5, perDay: 5 },
  deal_confirm: { points: 2, perDay: 10 },
  helped_save: { points: 5, perDay: 20 },
} as const;
const GONE_AT = 2;   // "gone" votes (and more than "still on") that take a deal down
const HIDE_AT = 3;   // reports that hide a deal

const today = () => nzNow().date;
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const money = (n: number) => `$${n.toFixed(2)}`;
const clip = (v: unknown, n: number) => { const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : ''; return s || null; };
const num = (v: unknown) => { if (v === null || v === undefined || v === '') return null; const n = Math.round(Number(v) * 100) / 100; return Number.isFinite(n) && n >= 0 && n < 100000 ? n : NaN; };

async function areaOf(userId: string) {
  const { data: p } = await supabase.from('local_deal_prefs').select('area').eq('user_id', userId).maybeSingle();
  return p?.area ? locateArea(p.area) : null;
}

async function usernameOf(userId: string) {
  const { data } = await supabase.from('profiles').select('username').eq('id', userId).maybeSingle();
  return (data?.username as string | null) || null;
}

// ── Points and badges ───────────────────────────────────────────────────────

/** Points for something done (once per ref, and up to a limit per 24 hours), plus any badges now earned. */
export async function award(userId: string, kind: keyof typeof POINTS, ref: string) {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString(); // a rolling day
  const { count, error: ce } = await supabase.from('money_rewards').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('kind', kind).gte('earned_at', since);
  if (ce) return; // before rewards_migration.sql
  if ((count ?? 0) >= POINTS[kind].perDay) return;
  await supabase.from('money_rewards').upsert({ user_id: userId, kind, ref, points: POINTS[kind].points }, { onConflict: 'user_id,kind,ref', ignoreDuplicates: true });
  await checkBadges(userId);
}

async function checkBadges(userId: string) {
  const [shares, reports, helped] = await Promise.all([
    supabase.from('community_deals').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('status', 'hidden'),
    supabase.from('fuel_reports').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('community_deals').select('helped_save').eq('user_id', userId),
  ]);
  const earned: string[] = [];
  if ((shares.count ?? 0) >= 1) earned.push('deal_first');
  if ((shares.count ?? 0) >= 10) earned.push('deal_10');
  if ((reports.count ?? 0) >= 10) earned.push('fuel_10');
  if ((helped.data ?? []).reduce((t, d) => t + Number(d.helped_save), 0) >= 100) earned.push('helped_100');
  if (!earned.length) return;
  const { data: added } = await supabase.from('money_rewards')
    .upsert(earned.map(id => ({ user_id: userId, kind: 'badge', ref: id, points: BADGES[id].points })), { onConflict: 'user_id,kind,ref', ignoreDuplicates: true })
    .select('ref');
  if (!added?.length || (await prefsFor(userId)).reward_alerts === false) return;
  for (const { ref } of added) {
    const b = BADGES[ref];
    await notify(userId, {
      type: 'badge_earned', key: `badge:${ref}`, link: '/app/deals/community',
      title: `New badge: ${b.icon} ${b.name}`, body: `+${b.points} points for helping Fennec users save. See your badges on Budget → Wins.`,
    });
  }
}

// ── Sharing ─────────────────────────────────────────────────────────────────

export async function shareDeal(userId: string, input: Record<string, unknown>) {
  const kind = String(input.kind ?? '') as Kind;
  if (!KINDS.includes(kind)) throw new CommunityDealError('Choose groceries, fuel, clothing or other.');
  const title = clip(input.title, 120), store = clip(input.store, 60);
  if (!title || title.length < 3) throw new CommunityDealError('Say what the deal is, like “Butter 500g”.');
  if (!store || store.length < 2) throw new CommunityDealError('Which store is it at?');
  const price = num(input.price), was = num(input.was_price);
  if (Number.isNaN(price) || Number.isNaN(was)) throw new CommunityDealError('Check the prices.');
  if (price !== null && was !== null && was <= price) throw new CommunityDealError('The usual price should be more than the deal price.');
  let url: string | null = null;
  if (clip(input.url, 500)) {
    const u = await publicUrl(String(input.url).trim());
    if (!u) throw new CommunityDealError('Links need to be a normal https web page.');
    url = u.toString().slice(0, 500);
  }
  const t = today();
  let expires = typeof input.expires_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.expires_on) ? input.expires_on : addDays(t, 7);
  if (expires < t) throw new CommunityDealError('That date has passed.');
  if (expires > addDays(t, 60)) expires = addDays(t, 60);

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count, error: ce } = await supabase.from('community_deals').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since);
  if (ce) throw new CommunityDealError(/community_deals/.test(ce.message) ? 'Run deals_community_migration.sql first.' : ce.message);
  if ((count ?? 0) >= SHARES_PER_DAY) throw new CommunityDealError('That’s plenty for today. Thanks for sharing!');

  const at = await areaOf(userId);
  if (!at) throw new CommunityDealError('Add your town or suburb on Groceries or Fuel first, so people nearby see it.');
  const showName = input.show_name !== false;
  const username = showName ? await usernameOf(userId) : null;
  if (showName && !username) throw new CommunityDealError('Choose a username in Settings, or tick “Share anonymously”.');

  const { data: row, error } = await supabase.from('community_deals').insert({
    user_id: userId, show_name: showName, username, kind, title, store, price, was_price: was,
    unit: clip(input.unit, 30), url, note: clip(input.note, 300), area_label: at.label, lat: at.lat, lon: at.lon,
    expires_on: expires, local_deal_id: typeof input.local_deal_id === 'string' && /^[0-9a-f-]{36}$/i.test(input.local_deal_id) ? input.local_deal_id : null,
  }).select('id').single();
  if (error) throw new CommunityDealError(error.message);
  await award(userId, 'deal_share', row.id).catch(() => null);
  return { id: row.id };
}

// ── Reading ─────────────────────────────────────────────────────────────────

export async function dealsNear(userId: string) {
  const at = await areaOf(userId);
  if (!at) return { area: null, deals: [], leaders: [], me: await myStats(userId) };
  const dLat = NEAR_KM / 111, dLon = NEAR_KM / (111 * Math.cos(at.lat * Math.PI / 180));
  const [{ data, error }, { data: blocks }] = await Promise.all([
    supabase.from('community_deals').select('*').eq('status', 'live').gte('expires_on', today())
      .gte('lat', at.lat - dLat).lte('lat', at.lat + dLat).gte('lon', at.lon - dLon).lte('lon', at.lon + dLon)
      .order('created_at', { ascending: false }).limit(200),
    supabase.from('user_blocks').select('blocked_id').eq('blocker_id', userId),
  ]);
  if (error) return { area: at.label, deals: [], leaders: [], me: await myStats(userId) };
  const blocked = new Set((blocks ?? []).map(b => b.blocked_id));
  const rows = (data ?? []).filter(d => !blocked.has(d.user_id)).map(d => ({ ...d, km: Math.round(km(at, d) * 10) / 10 })).filter(d => d.km <= NEAR_KM);
  const ids = rows.map(d => d.id);
  const { data: acts } = ids.length
    ? await supabase.from('community_deal_actions').select('deal_id, action').eq('user_id', userId).in('deal_id', ids)
    : { data: [] as { deal_id: string; action: string }[] };
  const mine = new Map<string, string[]>();
  for (const a of acts ?? []) mine.set(a.deal_id, [...(mine.get(a.deal_id) ?? []), a.action]);
  const fresh = (d: any) => Date.parse(d.confirmed_at ?? d.created_at);
  const deals = rows.sort((a, b) => fresh(b) - fresh(a)).map(d => ({
    id: d.id, kind: d.kind, title: d.title, store: d.store, price: d.price === null ? null : Number(d.price), was_price: d.was_price === null ? null : Number(d.was_price),
    unit: d.unit, url: d.url, note: d.note, area_label: d.area_label, km: d.km, expires_on: d.expires_on, created_at: d.created_at, confirmed_at: d.confirmed_at,
    still_on: d.still_on, gone: d.gone, used_count: d.used_count, helped_save: Number(d.helped_save),
    by: d.show_name ? d.username : null, mine: d.user_id === userId, my: mine.get(d.id) ?? [],
  }));
  return { area: at.label, deals, leaders: await leaders(at), me: await myStats(userId) };
}

/** This month's top sharers near a place: points from deals and fuel prices shared with a name. */
async function leaders(at: { lat: number; lon: number }) {
  const start = `${today().slice(0, 7)}-01T00:00:00+13:00`;
  const dLat = NEAR_KM / 111, dLon = NEAR_KM / (111 * Math.cos(at.lat * Math.PI / 180));
  const box = (q: any) => q.gte('lat', at.lat - dLat).lte('lat', at.lat + dLat).gte('lon', at.lon - dLon).lte('lon', at.lon + dLon);
  const [deals, reports] = await Promise.all([
    box(supabase.from('community_deals').select('username, used_count, lat, lon').eq('show_name', true).neq('status', 'hidden').gte('created_at', start)).limit(2000),
    box(supabase.from('fuel_reports').select('username, lat, lon').eq('show_name', true).gte('reported_at', start)).limit(2000),
  ]);
  const score = new Map<string, { shares: number; reports: number; used: number; points: number }>();
  const add = (name: string | null, f: (s: { shares: number; reports: number; used: number; points: number }) => void) => {
    if (!name) return;
    const s = score.get(name) ?? { shares: 0, reports: 0, used: 0, points: 0 };
    f(s); score.set(name, s);
  };
  for (const d of (deals.data ?? []) as any[]) if (km(at, d) <= NEAR_KM) add(d.username, s => { s.shares++; s.used += d.used_count; s.points += POINTS.deal_share.points + d.used_count * POINTS.helped_save.points; });
  for (const r of (reports.data ?? []) as any[]) if (km(at, r) <= NEAR_KM) add(r.username, s => { s.reports++; s.points += POINTS.price_report.points; });
  return [...score.entries()].map(([username, s]) => ({ username, ...s })).sort((a, b) => b.points - a.points).slice(0, 10);
}

async function myStats(userId: string) {
  const [deals, rewards] = await Promise.all([
    supabase.from('community_deals').select('helped_save, used_count').eq('user_id', userId),
    supabase.from('money_rewards').select('kind, points, ref').eq('user_id', userId).in('kind', ['deal_share', 'price_report', 'deal_confirm', 'helped_save', 'badge']),
  ]);
  const r = rewards.data ?? [];
  const dealBadges = ['deal_first', 'deal_10', 'fuel_10', 'helped_100'];
  return {
    shared: (deals.data ?? []).length,
    helped_save: Math.round((deals.data ?? []).reduce((t, d) => t + Number(d.helped_save), 0) * 100) / 100,
    used: (deals.data ?? []).reduce((t, d) => t + d.used_count, 0),
    points: r.filter(x => x.kind !== 'badge').reduce((t, x) => t + x.points, 0),
    badges: r.filter(x => x.kind === 'badge' && dealBadges.includes(x.ref)).map(x => x.ref),
  };
}

// ── Still on, gone, used it, report ─────────────────────────────────────────

async function recount(dealId: string) {
  const { data } = await supabase.from('community_deal_actions').select('action, amount').eq('deal_id', dealId);
  const n = (a: string) => (data ?? []).filter(x => x.action === a).length;
  const helped = (data ?? []).filter(x => x.action === 'used').reduce((t, x) => t + Number(x.amount ?? 0), 0);
  return { still_on: n('still_on'), gone: n('gone'), reports: n('report'), used_count: n('used'), helped_save: Math.round(helped * 100) / 100 };
}

export async function actOnDeal(userId: string, dealId: string, action: string, input: { amount?: unknown; reason?: unknown } = {}) {
  if (!['still_on', 'gone', 'used', 'report'].includes(action)) throw new CommunityDealError('Unknown action.');
  const { data: d } = await supabase.from('community_deals').select('id, user_id, title, store, status, show_name').eq('id', dealId).maybeSingle();
  if (!d || d.status === 'hidden') throw new CommunityDealError('That deal isn’t available any more.');
  if (d.user_id === userId) throw new CommunityDealError('That’s your own deal.'); // (so nobody can credit themselves)
  const amount = action === 'used' ? num(input.amount) : null;
  if (action === 'used' && (amount === null || Number.isNaN(amount) || amount > 1000)) throw new CommunityDealError('Enter roughly how much it saved you.');

  // Still on and gone replace each other.
  if (action === 'still_on' || action === 'gone') {
    await supabase.from('community_deal_actions').delete().eq('deal_id', dealId).eq('user_id', userId).eq('action', action === 'still_on' ? 'gone' : 'still_on');
  }
  const { error } = await supabase.from('community_deal_actions').upsert(
    { deal_id: dealId, user_id: userId, action, amount, reason: action === 'report' ? clip(input.reason, 200) : null, created_at: new Date().toISOString() },
    { onConflict: 'deal_id,user_id,action' });
  if (error) throw new CommunityDealError(error.message);

  const c = await recount(dealId);
  const status = c.reports >= HIDE_AT ? 'hidden' : c.gone >= GONE_AT && c.gone > c.still_on ? 'gone' : 'live';
  await supabase.from('community_deals').update({ ...c, status, ...(action === 'still_on' ? { confirmed_at: new Date().toISOString() } : {}) }).eq('id', dealId);
  if (status === 'hidden' && d.status !== 'hidden') console.warn(`[community deals] ${dealId} hidden after ${c.reports} reports`);

  if (action === 'still_on' || action === 'gone') await award(userId, 'deal_confirm', dealId).catch(() => null);
  if (action === 'used') {
    await award(d.user_id, 'helped_save', `${dealId}:${userId}`).catch(() => null);
    if ((await prefsFor(d.user_id)).deal_alerts) {
      await notify(d.user_id, {
        type: 'local_deals', key: `helped:${dealId}:${today()}`, link: '/app/deals/community',
        title: `Your deal helped someone save ${money(amount!)}`,
        body: `${d.title} at ${d.store}. It has now helped people save about ${money(c.helped_save)}. Thanks for sharing!`,
      });
    }
  }
  return { ...c, status };
}

export async function removeDeal(userId: string, dealId: string) {
  const { error } = await supabase.from('community_deals').delete().eq('id', dealId).eq('user_id', userId);
  if (error) throw new CommunityDealError(error.message);
}
