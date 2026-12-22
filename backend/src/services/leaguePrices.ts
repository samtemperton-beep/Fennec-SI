import axios from 'axios';
import { nzFundMatches } from './nzFunds';
import { getCached, setCached } from './cache';

// Daily closing prices for Leagues, with the moment each trading day opened and
// closed. The game needs those: a swap goes through at the close of the next
// trading day that opens after it's made, so nobody can use a price or news
// that's already out. (Mirrors' price loader works in whole UTC days, which
// puts an NZX close on the day before.)

export interface Session { day: string; opensAt: number; closesAt: number; close: number; done: boolean }
export interface Listing { symbol: string; name: string; market: Market; fund: boolean; tradable: boolean; sessions: Session[]; fetchedAt: number }
export type Market = 'NZX' | 'ASX' | 'US';

export const marketOf = (symbol: string): Market => (/\.NZ$/i.test(symbol) ? 'NZX' : /\.AX$/i.test(symbol) ? 'ASX' : 'US');

const HOURS: Record<Market, { tz: string; open: string; close: string }> = {
  NZX: { tz: 'Pacific/Auckland', open: '10:00', close: '17:00' },
  ASX: { tz: 'Australia/Sydney', open: '10:00', close: '16:15' },
  US:  { tz: 'America/New_York', open: '09:30', close: '16:00' },
};
/** Prices can be 20 minutes behind, so a day's close is only trusted a little later. */
const SETTLE_MS = 30 * 60_000;
const FRESH_MS = 15 * 60_000;
const RANGE = '2y'; // daily prices, and longer than any league

const dayFormat = new Map<string, Intl.DateTimeFormat>();
const partsFormat = new Map<string, Intl.DateTimeFormat>();
export function localDay(ms: number, tz: string): string {
  if (!dayFormat.has(tz)) dayFormat.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz }));
  return dayFormat.get(tz)!.format(new Date(ms));
}
// Working out a time zone is slow and the answer never changes, so each is kept (a few thousand at most).
const instants = new Map<string, number>();
/** The moment it's `time` on `day` in a time zone, allowing for daylight saving. */
export function instant(day: string, time: string, tz: string): number {
  const key = `${day}|${time}|${tz}`;
  let at = instants.get(key);
  if (at == null) { at = workOutInstant(day, time, tz); if (instants.size > 20_000) instants.clear(); instants.set(key, at); }
  return at;
}
function workOutInstant(day: string, time: string, tz: string): number {
  if (!partsFormat.has(tz)) partsFormat.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  const want = Date.parse(`${day}T${time}:00Z`);
  let guess = want;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(partsFormat.get(tz)!.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    guess += want - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  return guess;
}

/** Yahoo's daily rows into trading days, oldest first. The latest can still be trading (`done` false). */
export function toSessions(market: Market, timestamps: number[], closes: (number | null)[], fetchedAt: number): Session[] {
  const h = HOURS[market];
  const byDay = new Map<string, Session>();
  timestamps.forEach((t, i) => {
    const close = Number(closes[i]);
    if (closes[i] == null || !(close > 0)) return;
    const day = localDay(t * 1000, h.tz);
    const closesAt = instant(day, h.close, h.tz);
    byDay.set(day, { day, opensAt: instant(day, h.open, h.tz), closesAt, close, done: closesAt + SETTLE_MS <= fetchedAt });
  });
  return [...byDay.values()].sort((a, b) => a.opensAt - b.opensAt);
}

const cache = new Map<string, Listing>();

// Finished closes are also kept in the database for the length of a league. If
// a company is bought out or renamed the feed drops it, and a pick has to stay
// at its last price rather than go back to what was paid for it.
const savedKey = (symbol: string) => `league-prices:${symbol}`;
const savedDay = new Map<string, string>();
async function save(l: Listing) {
  const done = l.sessions.filter(s => s.done).slice(-400);
  const latest = done[done.length - 1]?.day;
  if (!latest || !l.tradable || savedDay.get(l.symbol) === latest) return;
  savedDay.set(l.symbol, latest);
  try { await setCached(savedKey(l.symbol), { ...l, sessions: done }, 24 * 400); }
  catch (e: any) { savedDay.delete(l.symbol); console.warn(`[leagues] couldn't keep prices for ${l.symbol}:`, e?.message ?? e); }
}

async function fetchListing(symbol: string): Promise<Listing | null> {
  const { data } = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${RANGE}`, { timeout: 15_000, headers: { 'User-Agent': 'Mozilla/5.0' } });
  const r = data?.chart?.result?.[0];
  if (!r) return null;
  const market = marketOf(symbol);
  const name = String(r.meta?.longName ?? r.meta?.shortName ?? symbol).slice(0, 80);
  const type = String(r.meta?.instrumentType ?? '');
  const fetchedAt = Date.now();
  return {
    symbol, market, name, fetchedAt,
    // NZX funds come through as ordinary shares, so go by our own list and their names too.
    fund: type === 'ETF' || type === 'MUTUALFUND' || /\bETF\b/i.test(`${r.meta?.shortName ?? ''} ${name}`)
      || nzFundMatches(symbol.replace(/\.NZ$/, '')).some(f => f.ticker === symbol),
    // Shares and exchange-traded funds in the market's own time zone: not crypto, currencies or an index.
    tradable: (type === 'EQUITY' || type === 'ETF') && r.meta?.exchangeTimezoneName === HOURS[market].tz,
    sessions: toSessions(market, r.timestamp ?? [], r.indicators?.quote?.[0]?.close ?? [], fetchedAt),
  };
}

/** Listings by symbol. If a refresh fails the last good one is kept; ones never found are left out. */
export async function loadListings(symbols: string[]): Promise<Map<string, Listing>> {
  const out = new Map<string, Listing>();
  const todo = [...new Set(symbols)];
  const work = async () => {
    for (let s = todo.shift(); s; s = todo.shift()) {
      let hit = cache.get(s);
      if (!hit || Date.now() - hit.fetchedAt > FRESH_MS) {
        try { const got = await fetchListing(s); if (got?.sessions.length) { cache.set(s, got); hit = got; await save(got); } }
        catch (e: any) { if (e?.response?.status !== 404) console.warn(`[leagues] no prices for ${s}:`, e?.message ?? e); }
      }
      if (!hit) {
        const kept = await getCached(savedKey(s)).catch(() => null) as Listing | null;
        if (kept?.sessions?.length) { cache.set(s, kept); hit = kept; }
      }
      if (hit) out.set(s, hit);
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  return out;
}
