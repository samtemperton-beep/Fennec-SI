import type { SupabaseClient } from '@supabase/supabase-js';
import { loadListings, marketOf } from './leaguePrices';
import { toSymbol } from './mirrorPortfolios';
import { nzDate } from './snapshots';
import { type LeagueRules } from './leagueRules';
import { advanceDraft, type DraftNews } from './leagueDraft';
import { scoreLeague, lockTime, endTime, swapPeriod, addDays, dayDiff, type Pick, type Prices, type Swap, type Table } from './leagueEngine';

// Leagues: reading them, checking teams, finishing them and telling people
// what's happened. The rules of the game are in leagueEngine.ts.

export interface LeagueRow {
  id: string; owner_id: string | null; name: string; rules: LeagueRules; starts_on: string; ends_on: string;
  invite_code: string; draft: { started_at: string; order: string[]; done?: boolean } | null; results: Table | null; finished_at: string | null; created_at: string;
}
export interface MemberRow { league_id: string; user_id: string; picks: Pick[]; picked_at: string | null; last_rank: number | null; left_at: string | null; joined_at: string; wishlist: string[]; chat_read_at: string | null }
export interface SwapRow extends Swap { league_id: string; user_id: string; period: number; n: number }

export const MAX_MEMBERS = 20;
export const MAX_LEAGUES = 10;
export const LEAGUE_COLS = 'id, owner_id, name, rules, starts_on, ends_on, invite_code, draft, results, finished_at, created_at';

/**
 * open      picking teams, or waiting for a draft to begin, before the start
 * drafting  taking turns to pick
 * ready     the draft is done and the start date is still to come
 * waiting   the start date passed without two teams, so it needs a new one
 * live      running
 * finishing the end has passed and the final prices are still coming in
 * finished  results are final
 */
export type LeagueState = 'open' | 'drafting' | 'ready' | 'waiting' | 'live' | 'finishing' | 'finished';
export const playing = (members: MemberRow[]) => members.filter(m => !m.left_at && m.picks.length > 0);
export function stateOf(l: LeagueRow, members: MemberRow[], now = Date.now()): LeagueState {
  if (l.results) return 'finished';
  if (now < lockTime(l.starts_on)) return !l.draft ? 'open' : l.draft.done ? 'ready' : 'drafting';
  // Someone leaving part-way doesn't put a running league back to picking teams.
  if (members.filter(m => m.picks.length > 0).length < 2) return 'waiting';
  return now >= endTime(l.ends_on) ? 'finishing' : 'live';
}

export const notStarted = (s: LeagueState) => s === 'open' || s === 'waiting' || s === 'drafting' || s === 'ready';

export async function membersOf(sb: SupabaseClient, ids: string[]): Promise<MemberRow[]> {
  if (!ids.length) return [];
  const { data, error } = await sb.from('league_members').select('league_id, user_id, picks, picked_at, last_rank, left_at, joined_at, wishlist, chat_read_at').in('league_id', ids).order('joined_at');
  if (error) throw error;
  return (data ?? []) as MemberRow[];
}
export async function swapsOf(sb: SupabaseClient, leagueId: string): Promise<SwapRow[]> {
  const { data, error } = await sb.from('league_swaps').select('league_id, user_id, sold, bought, period, n, made_at').eq('league_id', leagueId).order('made_at');
  if (error) throw error;
  return (data ?? []) as SwapRow[];
}

/** One share against a league's rules; the reason it can't be picked, or null. */
export function notAllowed(symbol: string, rules: LeagueRules, prices: Prices): string | null {
  const listing = prices.get(symbol);
  const lately = listing?.sessions[listing.sessions.length - 1];
  if (!rules.markets.includes(marketOf(symbol))) return `${symbol} isn't on a market this league uses (${rules.markets.join(', ')}).`;
  if (!listing || !listing.tradable || !lately || Date.now() - lately.closesAt > 14 * 86_400_000) return `Fennec can't find current prices for ${symbol}, so it can't be picked.`;
  if (!rules.funds && listing.fund) return `${symbol} is a fund, and this league is companies only.`;
  return null;
}

/** A team from what the browser sends, checked against the rules. */
export async function checkTeam(raw: unknown, rules: LeagueRules, load = loadListings): Promise<{ picks?: Pick[]; error?: string }> {
  if (!Array.isArray(raw) || raw.length > 20) return { error: 'Pick your team first.' };
  const picks: Pick[] = [];
  for (const r of raw) {
    const symbol = toSymbol(r?.symbol);
    const weight = Math.round((Number(r?.weight) || 0) * 10) / 10;
    if (!symbol) return { error: `${String(r?.symbol ?? 'That share').slice(0, 20)} isn't a US, NZX or ASX listing.` };
    if (picks.some(p => p.symbol === symbol)) return { error: `${symbol} is in your team twice.` };
    if (weight < 1) return { error: `Give ${symbol} at least 1%.` };
    if (weight > rules.max_weight) return { error: `${symbol} has ${weight}%. The most in one pick is ${rules.max_weight}%.` };
    picks.push({ symbol, weight });
  }
  if (picks.length < rules.min_picks || picks.length > rules.max_picks) return { error: rules.min_picks === rules.max_picks ? `This league needs exactly ${rules.min_picks} pick${rules.min_picks === 1 ? '' : 's'}.` : `This league needs ${rules.min_picks} to ${rules.max_picks} picks.` };
  const total = Math.round(picks.reduce((a, p) => a + p.weight, 0) * 10) / 10;
  if (Math.abs(total - 100) > 0.5) return { error: `Your team adds up to ${total}%. It needs to be 100%.` };
  const prices = await load(picks.map(p => p.symbol));
  for (const p of picks) { const bad = notAllowed(p.symbol, rules, prices); if (bad) return { error: bad }; }
  return { picks };
}

/** Works out a swap: the checks and its place in this four weeks' allowance. */
export async function checkSwap(l: LeagueRow, me: MemberRow, mine: SwapRow[], rawSold: unknown, rawBought: unknown, load = loadListings): Promise<{ sold?: string; bought?: string; period?: number; n?: number; error?: string }> {
  if (!l.rules.swaps) return { error: "This league doesn't allow swaps." };
  const sold = toSymbol(rawSold), bought = toSymbol(rawBought);
  if (!sold || !bought) return { error: 'Choose a pick to swap out and a share to swap in.' };
  const period = swapPeriod(l.starts_on, nzDate());
  const used = mine.filter(s => s.period === period).length;
  if (used >= l.rules.swaps) return { error: `You've used ${l.rules.swaps === 1 ? 'your swap' : `all ${l.rules.swaps} swaps`} for these four weeks.` };
  const have = teamSymbols(me.picks, mine);
  if (!have.includes(sold)) return { error: `${sold} isn't in your team.` };
  if (have.includes(bought)) return { error: `${bought} is already in your team.` };
  const bad = notAllowed(bought, l.rules, await load([bought]));
  if (bad) return { error: bad };
  return { sold, bought, period, n: used + 1 };
}
/** A team's symbols once every swap has gone through. */
export function teamSymbols(picks: Pick[], swaps: Swap[]): string[] {
  const out = picks.map(p => p.symbol);
  for (const s of swaps) { const i = out.indexOf(s.sold); if (i >= 0) out[i] = s.bought; }
  return out;
}

/** The table for a league that's started. Saves the final one when it's over and every last close is in. */
export async function tableFor(sb: SupabaseClient, l: LeagueRow, members: MemberRow[], swaps: SwapRow[], load = loadListings, now = Date.now()): Promise<{ table: Table; final: boolean; unpriced: string[] }> {
  if (l.results) return { table: l.results, final: true, unpriced: [] };
  const entries = playing(members).map(m => ({ user_id: m.user_id, picks: m.picks, swaps: swaps.filter(s => s.user_id === m.user_id) }));
  const symbols = [...new Set(entries.flatMap(e => [...e.picks.map(p => p.symbol), ...e.swaps.map(s => s.bought)]))];
  const prices = await load(symbols);
  const unpriced = symbols.filter(s => !prices.has(s));
  const table = scoreLeague(l, entries, prices, now);
  const end = endTime(l.ends_on);
  // Normally every last close has to be in. After three days, go with what there is:
  // a share that's been delisted won't get any more prices.
  const final = now >= end && (now >= end + 3 * 86_400_000 || symbols.every(s => (prices.get(s)?.fetchedAt ?? 0) >= end));
  if (final) {
    const { error } = await sb.from('leagues').update({ results: table, finished_at: new Date().toISOString() }).eq('id', l.id).is('results', null);
    if (error) throw error;
  }
  return { table, final, unpriced };
}

// ── Alerts ───────────────────────────────────────────────────────────────────

type Notify = (userId: string, n: { type: string; title: string; body: string; link: string; key: string }) => Promise<boolean>;
export const placeName = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const pct = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}%`;
const money = (n: number) => n.toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: n % 1 ? 2 : 0 });
const list = (names: string[]) => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export async function namesOf(sb: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await sb.from('profiles').select('id, username').in('id', ids);
  return new Map((data ?? []).map((p: any) => [p.id as string, (p.username as string) || 'Fennec member']));
}

/**
 * Each morning, for every league still going: a reminder to pick a team, the
 * start, someone passing you, the manager of the week and the final result.
 * `wants` says whether a person has league notifications on.
 */
export async function checkLeagues(sb: SupabaseClient, today: string, wants: (id: string) => boolean, notify: Notify, load = loadListings, now = Date.now()): Promise<number> {
  const { data, error } = await sb.from('leagues').select(LEAGUE_COLS).is('results', null);
  if (error || !data?.length) return 0; // also before leagues_migration.sql
  let made = 0;
  for (const row of data as LeagueRow[]) {
    let l = row;
    try {
      let everyone = await membersOf(sb, [l.id]);
      ({ league: l, members: everyone } = await advanceDraft(sb, l, everyone, draftNews(l, everyone, wants, async (id, n) => { if (await notify(id, n)) made++; }), load, now));
      const members = everyone.filter(m => !m.left_at);
      const link = `/app/leagues/${l.id}`;
      const tell = async (id: string, key: string, type: string, title: string, body: string) => {
        if (wants(id) && await notify(id, { type, title, body, link, key: `league-${key}-${l.id}` })) made++;
      };
      const state = stateOf(l, everyone, now);

      if (state === 'open') {
        if (l.rules.draft) {
          if (l.owner_id && l.starts_on <= addDays(today, 2) && members.some(m => m.user_id === l.owner_id)) await tell(l.owner_id, `draft-soon-${l.starts_on}`, 'league_pick', `Start the draft for “${l.name}”`, `The league begins on ${niceDate(l.starts_on)}. Any turns still to come by then are picked by Fennec.`);
        } else if (l.starts_on === addDays(today, 1)) for (const m of members.filter(m => !m.picks.length))
          await tell(m.user_id, `pick-${l.starts_on}`, 'league_pick', `Pick your team for “${l.name}”`, 'The league starts tomorrow and teams lock at midnight tonight. Without a team you miss out.');
        continue;
      }
      if (state === 'drafting' || state === 'ready') continue;
      if (state === 'waiting') {
        if (l.owner_id && members.some(m => m.user_id === l.owner_id)) await tell(l.owner_id, `waiting-${l.starts_on}`, 'league_pick', `“${l.name}” couldn't start`, 'It needs at least two people with a team. Set a new start date and give your friends a nudge.');
        continue;
      }

      const { table, final } = await tableFor(sb, l, members, await swapsOf(sb, l.id), load, now);
      const names = await namesOf(sb, members.map(m => m.user_id));
      const name = (id: string) => names.get(id) ?? 'Former member';
      const inTable = playing(members);

      if (final) {
        const winners = table.standings.filter(s => s.rank === 1).map(s => s.user_id);
        for (const s of table.standings) {
          const won = s.rank === 1;
          const prize = s.payout > 0 ? ` You won ${money(s.payout)} of the pretend pot.` : '';
          await tell(s.user_id, 'final', 'league_final',
            won ? (winners.length > 1 ? `You finished equal first in “${l.name}”` : `You won “${l.name}”!`) : `“${l.name}” has finished: you came ${placeName(s.rank)}`,
            `Your team finished on ${pct(s.gain_pct)}.${won ? '' : ` ${list(winners.map(name))} won with ${pct(table.standings[0].gain_pct)}.`}${prize}`);
        }
        continue;
      }
      if (state === 'finishing') continue; // the last closes aren't in yet

      if (l.starts_on === today) for (const m of inTable)
        await tell(m.user_id, 'start', 'league_start', `“${l.name}” has started`, `${inTable.length} teams are locked in and everyone's picks are showing. It runs to ${niceDate(l.ends_on)}.`);

      // Who passed whom, on finished days so a wobble during the day doesn't count.
      // Once a week each at most: in a close race the lead can change every day.
      const wk = Math.floor(dayDiff(l.starts_on, today) / 7);
      for (const s of table.settled) {
        const me = inTable.find(m => m.user_id === s.user_id);
        if (!me) continue;
        if (me.last_rank != null && s.rank > me.last_rank) {
          const passed = table.settled.filter(o => o.rank < s.rank && (inTable.find(m => m.user_id === o.user_id)?.last_rank ?? 0) >= me.last_rank!);
          if (passed.length) await tell(s.user_id, `passed-${wk}`, 'league_passed', `${list(passed.map(o => name(o.user_id)))} passed you in “${l.name}”`, `You're now ${placeName(s.rank)} of ${table.settled.length}.`);
        } else if (me.last_rank != null && s.rank === 1 && me.last_rank > 1) {
          await tell(s.user_id, `lead-${wk}`, 'league_passed', `You're leading “${l.name}”`, `You've moved up from ${placeName(me.last_rank)}.`);
        }
        if (me.last_rank !== s.rank) await sb.from('league_members').update({ last_rank: s.rank }).eq('league_id', l.id).eq('user_id', s.user_id);
      }

      // The week that finished yesterday.
      const week = table.weeks.find(w => w.to === addDays(today, -1));
      if (week) for (const s of table.settled) {
        const won = week.winners.includes(s.user_id);
        const others = week.winners.filter(w => w !== s.user_id).map(name);
        await tell(s.user_id, `week-${week.week}`, 'league_week',
          won ? `You're manager of the week in “${l.name}”` : `Week ${week.week} of “${l.name}”: ${list(others)} did best`,
          `${won && others.length ? `Shared with ${list(others)}. ` : ''}The best team ${week.gain_pct < 0 ? 'lost least with' : 'made'} ${pct(week.gain_pct)} this week. You're ${placeName(s.rank)} of ${table.settled.length}.`);
      }
    } catch (e: any) { console.error(`[leagues] check ${row.id.slice(0, 8)} failed: ${e?.message ?? e}`); }
  }
  return made;
}
export const niceDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Tells people what's happened in a draft. Quick drafts are watched live, so only their start is announced. */
export function draftNews(l: LeagueRow, members: MemberRow[], wants: (id: string) => boolean, send: (userId: string, n: { type: string; title: string; body: string; link: string; key: string }) => Promise<void>): DraftNews {
  const quick = (l.rules.turn_minutes ?? 480) < 60;
  // Keyed by when the draft began, so nothing is said twice.
  const tell = async (id: string, key: string, type: string, title: string, body: string) => { if (wants(id)) await send(id, { type, title, body, link: `/app/leagues/${l.id}`, key: `league-draft-${key}-${l.id}` }); };
  const time = (l.rules.turn_minutes ?? 480) >= 1440 ? 'a day' : (l.rules.turn_minutes ?? 480) >= 120 ? `${(l.rules.turn_minutes ?? 480) / 60} hours` : l.rules.turn_minutes === 60 ? 'an hour' : `${l.rules.turn_minutes} minutes`;
  return async e => {
    if (e.kind === 'done') { for (const m of members.filter(m => !m.left_at)) await tell(m.user_id, 'done', 'league_draft', `The draft for “${l.name}” is done`, `Every team is set. The league starts on ${niceDate(l.starts_on)}.`); return; }
    if (e.kind === 'turn') { if (!quick || e.n === 0) await tell(e.user_id, `turn-${e.n}`, 'league_draft', `Your turn to pick in “${l.name}”`, `You have ${time}. After that, Fennec picks for you from your wish list.`); return; }
    if (!quick) await tell(e.user_id, `auto-${e.n}`, 'league_draft', `Fennec picked ${e.symbol} for you in “${l.name}”`, "Your time ran out. Add shares to your wish list so it picks ones you'd like.");
  };
}

/** Drafts with slow turns move on even when nobody's looking: called every 15 minutes. */
export async function tickDrafts(sb: SupabaseClient, wants: (id: string) => boolean, notify: Notify): Promise<number> {
  const { data, error } = await sb.from('leagues').select(LEAGUE_COLS).is('results', null).not('draft', 'is', null);
  if (error) return 0; // before leagues_extras_migration.sql
  let made = 0;
  for (const l of ((data ?? []) as LeagueRow[]).filter(l => !l.draft?.done)) {
    try { const members = await membersOf(sb, [l.id]); await advanceDraft(sb, l, members, draftNews(l, members, wants, async (id, n) => { if (await notify(id, n)) made++; })); }
    catch (e: any) { console.error(`[leagues] draft ${l.id.slice(0, 8)} failed: ${e?.message ?? e}`); }
  }
  return made;
}
