import { instant, type Listing, type Session } from './leaguePrices';
import { SWAP_WEEKS, type LeagueRules } from './leagueRules';

// Scores a league. Everything is worked out from the picks, the swaps and the
// daily closing prices each time, so a share split (which changes past prices)
// can't throw off a score. Rules of the game:
//
//   - Teams lock at midnight (NZ) as the start date begins. Picks are bought at
//     the close of the next trading day after that.
//   - A swap moves all of one pick's value into another, at the close of the
//     next trading day that opens after it's made.
//   - Shares are scored on price in their own currency: no dividends, fees, tax
//     or exchange-rate moves.
//   - The end is midnight (NZ) as the end date finishes, on the last closes.

const NZ = 'Pacific/Auckland';
const DAY = 86_400_000;
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export const lockTime = (startsOn: string) => instant(startsOn, '00:00', NZ);
export const endTime = (endsOn: string) => instant(addDays(endsOn, 1), '00:00', NZ);
/** Ends after whole weeks: a 2-week league from a Monday finishes on a Sunday. */
export const endDate = (startsOn: string, weeks: number) => addDays(startsOn, weeks * 7 - 1);
export const swapPeriod = (startsOn: string, today: string) => Math.max(0, Math.floor(dayDiff(startsOn, today) / (SWAP_WEEKS * 7)));

export interface Pick { symbol: string; weight: number }
export interface Swap { sold: string; bought: string; made_at: string }
export type Prices = Map<string, Listing>;

interface Leg { symbol: string; dollars: number; buy: Session | null; sell: Session | null; next: Leg | null }

/** The first finished trading day that opened after `after` (and closed no earlier than `notBefore`). */
function nextClose(prices: Prices, symbol: string, after: number, notBefore = 0): Session | null {
  return prices.get(symbol)?.sessions.find(s => s.done && s.opensAt > after && s.closesAt >= notBefore) ?? null;
}

export class Team {
  private slots: Leg[] = [];
  constructor(private prices: Prices, budget: number, lockedAt: number, picks: Pick[], swaps: Swap[]) {
    const total = picks.reduce((a, p) => a + p.weight, 0) || 1;
    for (const p of picks) this.slots.push({ symbol: p.symbol, dollars: budget * p.weight / total, buy: nextClose(prices, p.symbol, lockedAt), sell: null, next: null });
    for (const s of [...swaps].sort((a, b) => Date.parse(a.made_at) - Date.parse(b.made_at))) {
      const leg = this.slots.map(last).find(l => l.symbol === s.sold);
      if (!leg) continue;
      const at = Date.parse(s.made_at);
      leg.sell = leg.buy && nextClose(prices, leg.symbol, at, leg.buy.closesAt);
      const dollars = leg.sell && leg.buy ? leg.dollars * leg.sell.close / leg.buy.close : 0;
      leg.next = { symbol: s.bought, dollars, buy: leg.sell && nextClose(prices, s.bought, at, leg.sell.closesAt), sell: null, next: null };
    }
  }

  /** What the team is worth at a moment, on finished closes; or with `live`, on the latest prices. */
  value(at: number, live = false): number {
    return round2(this.slots.reduce((a, s) => a + this.legValue(s, at, live), 0));
  }

  private legValue(leg: Leg, at: number, live: boolean): number {
    if (!leg.buy || leg.buy.closesAt > at) return leg.dollars; // still waiting as cash
    if (leg.sell && leg.sell.closesAt <= at) return this.legValue(leg.next!, at, live);
    return leg.dollars * this.priceAt(leg, at, live) / leg.buy.close;
  }
  private priceAt(leg: Leg, at: number, live: boolean): number {
    // The last trading day by then, found by halving (days are oldest first, and only the latest can be unfinished).
    const sessions = this.prices.get(leg.symbol)?.sessions ?? [];
    let lo = 0, hi = sessions.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, s = sessions[mid];
      if (live ? s.opensAt <= at : s.done && s.closesAt <= at) lo = mid + 1; else hi = mid;
    }
    return lo ? sessions[lo - 1].close : leg.buy!.close;
  }

  /** The picks now, including swaps that haven't gone through yet. */
  positions(at: number, live = true) {
    const total = this.value(at, live) || 1;
    return this.slots.map(slot => {
      let leg = slot;
      while (leg.next && leg.sell && leg.sell.closesAt <= at) leg = leg.next;
      const value = round2(this.legValue(leg, at, live));
      const bought = !!leg.buy && leg.buy.closesAt <= at;
      return {
        symbol: leg.symbol, name: this.prices.get(leg.symbol)?.name ?? leg.symbol, value,
        weight: Math.round(value / total * 1000) / 10,
        gain_pct: bought ? round2((value / leg.dollars - 1) * 100) : null,
        waiting: !bought,
        swapping_to: leg.next && last(leg).symbol !== leg.symbol ? last(leg).symbol : null,
      };
    });
  }
  /** Every symbol the team ends up with once pending swaps go through. */
  symbols(): string[] { return this.slots.map(s => last(s).symbol); }
}
const last = (l: Leg): Leg => { let x = l; while (x.next) x = x.next; return x; };

// ── The table ────────────────────────────────────────────────────────────────

export interface Entry { user_id: string; picks: Pick[]; swaps: Swap[] }
export interface Standing {
  user_id: string; value: number; gain_pct: number; rank: number; payout: number; weeks_won: number;
  positions: ReturnType<Team['positions']>;
}
export interface Week { week: number; from: string; to: string; winners: string[]; gain_pct: number }
export interface Table {
  as_of: string; standings: Standing[]; weeks: Week[]; pot: number;
  series: { user_id: string; points: { date: string; value: number }[] }[];
  /** Rank at the end of the last whole day, for "passed you" alerts. */
  settled: { user_id: string; rank: number; value: number }[];
}

/** Ranks with ties sharing a place: 1, 2, 2, 4. */
function rank<T extends { value: number }>(rows: T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  return sorted.map(r => ({ ...r, rank: 1 + sorted.findIndex(x => x.value === r.value) }));
}

/** The pot by place. With fewer people than places, the paid places share it all; ties share their places' money. */
export function payouts(ranks: number[], pot: number, split: number[]): number[] {
  const n = ranks.length;
  const used = split.slice(0, n);
  const sum = used.reduce((a, b) => a + b, 0) || 1;
  const cents = Math.round(pot * 100);
  const byPlace = Array.from({ length: n }, (_, i) => (used[i] ?? 0) / sum * cents);
  const out = ranks.map(r => {
    const tied = ranks.filter(x => x === r).length;
    return Math.floor(byPlace.slice(r - 1, r - 1 + tied).reduce((a, b) => a + b, 0) / tied + 1e-6);
  });
  const spare = cents - out.reduce((a, b) => a + b, 0);
  const first = ranks.indexOf(1);
  if (first >= 0) out[first] += spare; // the odd cent
  return out.map(c => c / 100);
}

export function scoreLeague(l: { starts_on: string; ends_on: string; rules: LeagueRules }, entries: Entry[], prices: Prices, now = Date.now()): Table {
  const { budget, entry, payout } = l.rules;
  const end = endTime(l.ends_on);
  const over = now >= end;
  const at = over ? end : now;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: NZ }).format(new Date(now));
  const lastDay = over ? l.ends_on : today;
  const teams = entries.map(e => ({ user_id: e.user_id, team: new Team(prices, budget, lockTime(l.starts_on), e.picks, e.swaps) }));

  // A point for the end of each whole day, and one for right now while it's running.
  const days: string[] = [];
  for (let d = l.starts_on; d <= lastDay; d = addDays(d, 1)) days.push(d);
  const series = teams.map(t => ({
    user_id: t.user_id,
    points: days.map(d => ({ date: d, value: !over && d === today ? t.team.value(now, true) : t.team.value(endTime(d)) })),
  }));
  const valueOn = (i: number, day: number) => (day < 0 ? budget : series[i].points[day].value);

  // Manager of the week: the best gain over each finished week of the game.
  const weeks: Week[] = [];
  const wholeDays = over ? days.length : days.length - 1;
  for (let w = 0; (w + 1) * 7 <= wholeDays && teams.length > 1; w++) {
    const gains = teams.map((_, i) => round2((valueOn(i, w * 7 + 6) / valueOn(i, w * 7 - 1) - 1) * 100));
    const best = Math.max(...gains);
    const winners = teams.filter((_, i) => gains[i] === best).map(t => t.user_id);
    if (winners.length < teams.length) weeks.push({ week: w + 1, from: days[w * 7], to: days[w * 7 + 6], winners, gain_pct: best });
  }

  const pot = round2(entry * teams.length);
  const ranked = rank(teams.map(t => ({ ...t, value: t.team.value(at, !over) })));
  const pay = payouts(ranked.map(r => r.rank), pot, payout);
  return {
    as_of: new Date(at).toISOString(), pot, weeks, series,
    standings: ranked.map((r, i) => ({
      user_id: r.user_id, value: r.value, gain_pct: round2((r.value / budget - 1) * 100), rank: r.rank, payout: pay[i],
      weeks_won: weeks.filter(w => w.winners.includes(r.user_id)).length, positions: r.team.positions(at, !over),
    })),
    settled: wholeDays > 0 ? rank(series.map(s => ({ user_id: s.user_id, value: s.points[wholeDays - 1].value }))).map(({ user_id, rank, value }) => ({ user_id, rank, value })) : [],
  };
}
