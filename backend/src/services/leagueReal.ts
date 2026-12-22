import type { SupabaseClient } from '@supabase/supabase-js';
import { loadListings, marketOf } from './leaguePrices';
import { toSymbol } from './mirrorPortfolios';
import { getRateToNzd } from './fx';

// Real shares someone has marked as belonging to a league, for their eyes only.
// Nothing here is ever sent to the other members or used in the scores.

const CURRENCY = { NZX: 'NZD', ASX: 'AUD', US: 'USD' } as const;

export interface RealHolding {
  symbol: string; ticker: string; name: string; currency: string;
  shares: number; paid: number | null; price: number;
  /** The broker's own price: its code is shared with a different investment, so it can't be matched to a pick. */
  ambiguous: boolean;
  ids: number[];
}
export interface Mark { league_id: string; symbol: string; shares: number | null; paid: number | null; marked_at: string }
export interface MarkView {
  league_id: string; symbol: string; name: string; currency: string; marked_at: string;
  /** What was typed in, or null to follow the portfolio. */
  set_shares: number | null; set_paid: number | null;
  /** What counts now: never more than is still held. Zero once sold. */
  shares: number; owned: number; paid: number | null; price: number;
  value: number; gain: number | null; gain_pct: number | null; value_nzd: number | null; gain_nzd: number | null;
  ids: number[];
}

/** Portfolio rows by market symbol. The same share added twice becomes one, at the average price paid. */
export async function realHoldings(sb: SupabaseClient, userId: string, load = loadListings): Promise<RealHolding[]> {
  const { data, error } = await sb.from('holdings').select('id, ticker, name, market, shares, buy_price, current_price, price_locked').eq('user_id', userId);
  if (error) throw error;
  const out = new Map<string, RealHolding & { cost: number | null }>();
  for (const h of (data ?? []) as any[]) {
    const symbol = toSymbol(h.ticker, h.market);
    const shares = Number(h.shares), paid = Number(h.buy_price) > 0 ? Number(h.buy_price) : null;
    if (!symbol || !(shares > 0)) continue;
    const had = out.get(symbol);
    if (had) {
      had.cost = had.cost == null || paid == null ? null : had.cost + paid * shares;
      had.shares += shares; had.paid = had.cost == null ? null : had.cost / had.shares;
      had.ambiguous = had.ambiguous || !!h.price_locked; had.ids.push(h.id);
    } else out.set(symbol, { symbol, ticker: String(h.ticker), name: h.name || symbol, currency: CURRENCY[marketOf(symbol)], shares, paid, cost: paid == null ? null : paid * shares, price: Number(h.current_price) || 0, ambiguous: !!h.price_locked, ids: [h.id] });
  }
  const rows = [...out.values()];
  const prices = await load(rows.filter(r => !r.ambiguous).map(r => r.symbol));
  return rows.map(({ cost: _cost, ...r }) => {
    const l = r.ambiguous ? undefined : prices.get(r.symbol);
    const last = l?.sessions[l.sessions.length - 1];
    return { ...r, price: last?.close ?? r.price, name: r.name === r.symbol && l ? l.name : r.name };
  }).sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export async function marksOf(sb: SupabaseClient, userId: string): Promise<Mark[]> {
  const { data, error } = await sb.from('league_real_shares').select('league_id, symbol, shares, paid, marked_at').eq('user_id', userId).order('marked_at');
  if (error) throw error;
  return (data ?? []).map((m: any) => ({ ...m, shares: m.shares == null ? null : Number(m.shares), paid: m.paid == null ? null : Number(m.paid) }));
}

/** Each mark worked out against what's held today. Gains are what changed since the shares were bought, not since the league began. */
export async function viewMarks(marks: Mark[], holdings: RealHolding[], rate = getRateToNzd): Promise<MarkView[]> {
  const held = marks.map(m => holdings.find(h => h.symbol === m.symbol));
  const currencies = [...new Set(marks.map(m => CURRENCY[marketOf(m.symbol)]))];
  const rates = new Map(await Promise.all(currencies.map(async c => [c, await rate(c)] as const)));
  return marks.map((m, i) => {
    const h = held[i], currency = CURRENCY[marketOf(m.symbol)];
    const owned = h?.shares ?? 0, shares = Math.min(m.shares ?? owned, owned);
    const paid = m.paid ?? h?.paid ?? null, price = h?.price ?? 0;
    const value = shares * price, known = paid != null && price > 0 && shares > 0;
    const gain = known ? value - shares * paid! : null;
    const nzd = rates.get(currency) ?? null;
    return {
      league_id: m.league_id, symbol: m.symbol, name: h?.name ?? m.symbol, currency, marked_at: m.marked_at, set_shares: m.shares, set_paid: m.paid,
      shares, owned, paid, price, value, gain, gain_pct: known && paid! > 0 ? (price / paid! - 1) * 100 : null,
      value_nzd: nzd == null ? null : value * nzd, gain_nzd: nzd == null || gain == null ? null : gain * nzd, ids: h?.ids ?? [],
    };
  });
}
