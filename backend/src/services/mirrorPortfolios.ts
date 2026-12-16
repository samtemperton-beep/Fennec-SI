import type { SupabaseClient } from '@supabase/supabase-js';
import { Prices, yahooSymbol, currentHoldings } from './mirrors';
import { nzDate } from './snapshots';

// Mirror portfolios (Investing → Mirror portfolios): a list of shares and
// funds with a % in each. Each one shows what $10,000 spread that way a year
// ago would be worth now, against $10,000 in the person's own shares (as they
// hold them today) or, with no shares, against keeping the cash. Buy and hold:
// no rebalancing, no fees, no dividends; foreign prices use today's exchange
// rate (the same as mirrors). A mirror can start from one (Finance → Mirrors).

export const STAKE = 10_000;
export const MAX_PORTFOLIOS = 20;
export const MAX_HOLDINGS = 10;

export interface PortfolioRow { id: string; name: string; holdings: { symbol: string; weight: number }[]; created_at: string }

/** A Yahoo symbol from what the browser sends: a symbol, or a code plus market (watchlist rows). */
export function toSymbol(raw: unknown, market?: unknown): string | null {
  let s = String(raw ?? '').trim().toUpperCase();
  // US share classes are written BRK.B by brokers but BRK-B by Yahoo.
  if (/^[A-Z]{1,6}\.[A-C]$/.test(s)) s = s.replace(".", "-");
  if (!/\.[A-Z]{1,3}$/.test(s) && (market === 'NZX' || market === 'ASX')) s = yahooSymbol(s, String(market));
  // US, NZX (.NZ) and ASX (.AX) only: prices are converted to NZD from USD, AUD or NZD.
  return /^[A-Z0-9][A-Z0-9\-]{0,11}(\.(NZ|AX))?$/.test(s) ? s : null;
}

export function cleanHoldings(raw: unknown): { symbol: string; weight: number }[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: { symbol: string; weight: number }[] = [];
  for (const h of raw) {
    const symbol = toSymbol(h?.symbol);
    const weight = Math.round(Math.max(0, Math.min(100, Number(h?.weight) || 0)) * 10) / 10;
    if (!symbol || weight <= 0 || seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({ symbol, weight });
  }
  return out.slice(0, MAX_HOLDINGS);
}

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(d + 'T00:00:00Z');
const shift = (d: string, days: number) => new Date(toMs(d) + days * DAY).toISOString().slice(0, 10);
const yearAgo = (d: string) => { const x = new Date(toMs(d)); x.setUTCFullYear(x.getUTCFullYear() - 1); return x.toISOString().slice(0, 10); };
const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const nzDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });

/** Weekly dates from `from` to `to`, always ending on `to`. */
function weeks(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d < to; d = shift(d, 7)) out.push(d);
  out.push(to);
  return out;
}

export interface PortfolioResult extends PortfolioRow {
  /** Value of $10,000 at each date, and how far ahead of the comparison it is. */
  points: { date: string; value: number; delta: number }[];
  year_pct: number | null;
  /** Since the portfolio was made (null when made today), and your shares over the same days (null without shares). */
  since_pct: number | null;
  you_since_pct: number | null;
  /** $10,000 put in each on the day it was made: how far the portfolio is ahead of your shares (or of cash, without shares). */
  race_delta: number | null;
  missing: string[];
}

export async function runPortfolios(sb: SupabaseClient, userId: string, rows: PortfolioRow[]) {
  const to = nzDate();
  const from = yearAgo(to);
  const mine = await currentHoldings(sb, userId);
  const ownSymbols = mine.map(h => ({ symbol: yahooSymbol(h.code, h.market), shares: h.shares }));

  // Prices back to the oldest portfolio, for its since-made figures.
  const earliest = rows.reduce((a, r) => (nzDay(r.created_at) < a ? nzDay(r.created_at) : a), from);
  const prices = new Prices();
  await prices.load([...ownSymbols.map(h => h.symbol), ...rows.flatMap(r => r.holdings.map(h => h.symbol))], earliest);
  const dates = weeks(from, to);

  // Your shares: what you hold today, valued on each date, scaled to $10,000 at the start.
  const ownPriced = ownSymbols.filter(h => prices.nzd(h.symbol, from) && prices.nzd(h.symbol, to));
  const ownStart = ownPriced.reduce((a, h) => a + h.shares * prices.nzd(h.symbol, from)!, 0);
  const you = ownStart > 0
    ? dates.map(d => STAKE * ownPriced.reduce((a, h) => a + h.shares * (prices.nzd(h.symbol, d) ?? 0), 0) / ownStart)
    : null;

  const valueOn = (units: { symbol: string; units: number }[], d: string) => units.reduce((a, u) => a + u.units * (prices.nzd(u.symbol, d) ?? 0), 0);
  const ownOn = (d: string) => ownPriced.reduce((a, h) => a + h.shares * (prices.nzd(h.symbol, d) ?? 0), 0);

  const results: PortfolioResult[] = rows.map(r => {
    const priced = r.holdings.filter(h => prices.nzd(h.symbol, from) && prices.nzd(h.symbol, to));
    const missing = r.holdings.filter(h => !priced.includes(h)).map(h => h.symbol);
    const total = priced.reduce((a, h) => a + h.weight, 0);
    if (!total) return { ...r, points: [], year_pct: null, since_pct: null, you_since_pct: null, race_delta: null, missing };
    const units = priced.map(h => ({ symbol: h.symbol, units: (STAKE * h.weight / total) / prices.nzd(h.symbol, from)! }));
    const points = dates.map((d, i) => {
      const value = valueOn(units, d);
      return { date: d, value: round2(value), delta: round2(value - (you ? you[i] : STAKE)) };
    });
    // Since made: the same mix bought on the day it was made (prices from `earliest` cover it).
    const made = nzDay(r.created_at);
    let since_pct: number | null = null, you_since_pct: number | null = null, race_delta: number | null = null;
    if (made < to) {
      const sinceUnits = priced.map(h => ({ symbol: h.symbol, units: (STAKE * h.weight / total) / prices.nzd(h.symbol, made)! }));
      const now = valueOn(sinceUnits, to);
      since_pct = round2((now / STAKE - 1) * 100);
      const ownMade = ownOn(made);
      if (you && ownMade > 0) you_since_pct = round2((ownOn(to) / ownMade - 1) * 100);
      race_delta = round2(now - STAKE * (1 + (you_since_pct ?? 0) / 100));
    }
    return { ...r, points, missing, year_pct: round2((points[points.length - 1].value / STAKE - 1) * 100), since_pct, you_since_pct, race_delta };
  });

  return {
    portfolios: results,
    you: you ? { year_pct: round2((you[you.length - 1] / STAKE - 1) * 100), symbols: ownPriced.map(h => h.symbol) } : null,
    from, to, stake: STAKE, max: MAX_PORTFOLIOS,
  };
}
