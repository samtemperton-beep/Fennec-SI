import type { SupabaseClient } from '@supabase/supabase-js';
import { loadListings, type Market } from './leaguePrices';
import { lockTime } from './leagueEngine';
import { membersOf, notAllowed, type LeagueRow, type MemberRow } from './leagues';

// Draft mode: people take turns picking, and nobody can pick a share that's
// already gone. The order is drawn when the draft starts and turns round each
// time (1 2 3, 3 2 1, ...), so picking last once means picking first next.
//
// Each turn has a time limit. When it runs out, or the league's start arrives,
// Fennec picks: the first share still free on the person's wish list, or
// failing that a well-known one. There's no clock running anywhere: whoever
// looks next, or the server's regular check, catches it up.

export interface DraftPick { n: number; user_id: string; symbol: string; auto: boolean; picked_at: string }

const list = (s: string, end = '') => s.split(' ').map(x => x + end);
/** Well-known companies to fall back on. Also the limit on how many picks a market can fill. */
export const POOL: Record<Market, string[]> = {
  NZX: list('FPH AIR MEL SPK IFT MFT CEN MCY EBO ATM FBU SUM RYM AIA CNU GNE VCT SKC POT CHI KPG PCT PFI ARG SKL FRW SCL VHP HLG WHS KMD TRA HGH SAN NZX TWR DGL FSF GTK NPH SPG VGL OCA SKT MHJ SML MOV NZK PEB', '.NZ'),
  ASX: list('CBA BHP CSL NAB WBC ANZ MQG WES GMG WOW TLS RIO FMG TCL WDS ALL COL REA QBE BXB SUN JHX STO ORG COH XRO SCG IAG RMD NST CPU ASX TWE QAN MPL SHL S32 AGL CAR WTC PME DMP JBH HVN ALD APA AMC TNE LYC PLS', '.AX'),
  US: list('AAPL MSFT GOOGL AMZN NVDA META TSLA BRK-B JPM V JNJ WMT PG MA UNH HD DIS KO PEP COST NFLX ADBE CRM INTC AMD CSCO ORCL MCD NKE SBUX BA CAT GE IBM QCOM TXN ABT MRK PFE LLY ABBV T VZ XOM CVX UPS FDX LMT GS MS BAC C AXP PYPL UBER ABNB SPOT SHOP PLTR COIN F GM DE MMM HON LOW TGT CMG YUM MAR BKNG ISRG NOW PANW SNOW EBAY ETSY RBLX TSM ASML SONY TM'),
};
export const poolSize = (markets: Market[]) => markets.reduce((a, m) => a + POOL[m].length, 0);

/** Who picks at each turn. */
export function turns(order: string[], each: number): string[] {
  return Array.from({ length: each }, (_, round) => (round % 2 ? [...order].reverse() : order)).flat();
}
export function shuffle<T>(a: T[], random = Math.random): T[] {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export async function draftPicksOf(sb: SupabaseClient, leagueId: string): Promise<DraftPick[]> {
  const { data, error } = await sb.from('league_draft_picks').select('n, user_id, symbol, auto, picked_at').eq('league_id', leagueId).order('n');
  if (error) throw error;
  return (data ?? []) as DraftPick[];
}

export interface Turn { n: number; user_id: string; deadline: number }
/** Whose go it is, skipping anyone who's no longer in the league; null when every pick's been made. */
export function currentTurn(l: LeagueRow, members: MemberRow[], picks: DraftPick[]): Turn | null {
  if (!l.draft) return null;
  const all = turns(l.draft.order, l.rules.max_picks);
  const taken = new Set(picks.map(p => p.n));
  const n = all.findIndex((id, i) => !taken.has(i) && members.some(m => m.user_id === id && !m.left_at));
  if (n < 0) return null;
  const since = Math.max(Date.parse(l.draft.started_at), ...picks.map(p => Date.parse(p.picked_at)));
  return { n, user_id: all[n], deadline: Math.min(since + (l.rules.turn_minutes ?? 480) * 60_000, lockTime(l.starts_on)) };
}

export type DraftNews = (e: { kind: 'turn'; user_id: string; n: number } | { kind: 'auto'; user_id: string; n: number; symbol: string } | { kind: 'done' }) => Promise<void>;

/** Makes any picks whose time has run out, and saves everyone's team once the draft's complete. */
export async function advanceDraft(sb: SupabaseClient, l: LeagueRow, members: MemberRow[], news: DraftNews = async () => {}, load = loadListings, now = Date.now()): Promise<{ league: LeagueRow; members: MemberRow[]; picks: DraftPick[] }> {
  if (!l.rules.draft || !l.draft) return { league: l, members, picks: [] };
  let picks = await draftPicksOf(sb, l.id);
  if (l.draft.done || l.results) return { league: l, members, picks };

  let moved = false;
  for (let guard = 0; guard < 500; guard++) {
    const turn = currentTurn(l, members, picks);
    if (!turn) break;
    if (now < turn.deadline) { if (moved) await news({ kind: 'turn', user_id: turn.user_id, n: turn.n }); return { league: l, members, picks }; }
    const symbol = await fallback(l, members.find(m => m.user_id === turn.user_id)!, picks, load);
    if (!symbol) { // nothing left to give: wait for the start, then play with what there is
      if (now < lockTime(l.starts_on)) return { league: l, members, picks };
      break;
    }
    const { error } = await sb.from('league_draft_picks').insert({ league_id: l.id, n: turn.n, user_id: turn.user_id, symbol, auto: true, picked_at: new Date(now).toISOString() });
    if (error && error.code !== '23505') throw error; // 23505: someone else got there first, so look again
    if (!error) { moved = true; await news({ kind: 'auto', user_id: turn.user_id, n: turn.n, symbol }); }
    picks = await draftPicksOf(sb, l.id);
  }

  // Everyone's picks are in: equal money in each.
  for (const m of members.filter(m => !m.left_at)) {
    const mine = picks.filter(p => p.user_id === m.user_id).map(p => p.symbol);
    if (!mine.length) continue;
    const each = Math.floor(1000 / mine.length) / 10;
    const team = mine.map((symbol, i) => ({ symbol, weight: i ? each : Math.round((100 - each * (mine.length - 1)) * 10) / 10 }));
    const { error } = await sb.from('league_members').update({ picks: team, picked_at: new Date(now).toISOString() }).eq('league_id', l.id).eq('user_id', m.user_id);
    if (error) throw error;
  }
  const draft = { ...l.draft, done: true };
  const { error } = await sb.from('leagues').update({ draft }).eq('id', l.id);
  if (error) throw error;
  await news({ kind: 'done' });
  return { league: { ...l, draft }, members: await membersOf(sb, [l.id]), picks };
}

async function fallback(l: LeagueRow, m: MemberRow, picks: DraftPick[], load: typeof loadListings): Promise<string | null> {
  const gone = new Set(picks.map(p => p.symbol));
  const wish = (m.wishlist ?? []).filter(s => !gone.has(s));
  const rest = shuffle(l.rules.markets.flatMap(x => POOL[x])).filter(s => !gone.has(s) && !wish.includes(s));
  for (const s of [...wish, ...rest.slice(0, 5)]) if (!notAllowed(s, l.rules, await load([s]))) return s;
  return rest[0] ?? null; // prices are down: these are known to be fine, and nobody should end up short
}
