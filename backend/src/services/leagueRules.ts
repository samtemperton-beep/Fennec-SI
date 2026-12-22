import { type Market } from './leaguePrices';

// The rules a league is played by: ready-made ones and custom ones.

export interface LeagueRules {
  preset: string;
  budget: number;            // pretend dollars each person starts with
  weeks: number;
  min_picks: number; max_picks: number;
  max_weight: number;        // most of the budget in one pick, percent
  markets: Market[];
  funds: boolean;            // index funds and ETFs allowed
  swaps: number;             // per four weeks; 0 = none
  entry: number;             // pretend dollars each person puts in the pot
  payout: number[];          // percent of the pot to 1st, 2nd, ...
}

export const SWAP_WEEKS = 4;
const ALL: Market[] = ['NZX', 'ASX', 'US'];
const base = { budget: 10_000, entry: 100, payout: [100], funds: true, markets: ALL };

export const PRESETS: { id: string; name: string; desc: string; rules: LeagueRules }[] = [
  { id: 'classic', name: 'Classic', desc: 'A quarter of a year, a balanced team and a couple of swaps a month.',
    rules: { ...base, preset: 'classic', weeks: 13, min_picks: 5, max_picks: 10, max_weight: 30, swaps: 2, payout: [60, 30, 10] } },
  { id: 'sprint', name: 'Sprint', desc: 'Two weeks, a few bold picks, no changes.',
    rules: { ...base, preset: 'sprint', weeks: 2, min_picks: 3, max_picks: 5, max_weight: 50, swaps: 0 } },
  { id: 'kiwi', name: 'Kiwi only', desc: 'Five NZX companies, no funds, one swap a month.',
    rules: { ...base, preset: 'kiwi', weeks: 13, min_picks: 5, max_picks: 5, max_weight: 30, swaps: 1, markets: ['NZX'], funds: false } },
  { id: 'forget', name: 'Set and forget', desc: 'Pick once and hold for a whole year.',
    rules: { ...base, preset: 'forget', weeks: 52, min_picks: 5, max_picks: 10, max_weight: 30, swaps: 0, payout: [60, 30, 10] } },
];

const int = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** Rules from what the browser sends: a ready-made set, or custom ones checked one by one. */
export function cleanRules(raw: any): { rules?: LeagueRules; error?: string } {
  const preset = PRESETS.find(p => p.id === raw?.preset);
  const budget = int(raw?.budget ?? preset?.rules.budget, 1000, 1_000_000);
  if (budget == null) return { error: 'The pretend budget needs to be between $1,000 and $1,000,000.' };
  const entry = int(raw?.entry ?? preset?.rules.entry, 0, 10_000);
  if (entry == null) return { error: 'The pretend entry needs to be between $0 and $10,000.' };
  const payout = (Array.isArray(raw?.payout) ? raw.payout : preset?.rules.payout ?? []).map((p: unknown) => int(p, 1, 100));
  if (!payout.length || payout.length > 10 || payout.some((p: number | null) => p == null) || payout.reduce((a: number, p: number) => a + p, 0) !== 100) return { error: 'The payouts need to be whole percentages that add up to 100%.' };
  if (payout.some((p: number, i: number) => i > 0 && p > payout[i - 1])) return { error: "A lower place can't be paid more than the place above it." };
  if (preset) return { rules: { ...preset.rules, budget, entry, payout } };

  const weeks = int(raw?.weeks, 1, 52), min_picks = int(raw?.min_picks, 1, 20), max_picks = int(raw?.max_picks, 1, 20);
  const max_weight = int(raw?.max_weight, 5, 100), swaps = int(raw?.swaps, 0, 20);
  if (weeks == null) return { error: 'A league can run for 1 to 52 weeks.' };
  if (min_picks == null || max_picks == null || min_picks > max_picks) return { error: 'Set between 1 and 20 picks, with the fewest no higher than the most.' };
  if (max_weight == null) return { error: 'The most in one pick needs to be between 5% and 100%.' };
  if (min_picks * max_weight < 100) return { error: `${min_picks} pick${min_picks === 1 ? '' : 's'} at ${max_weight}% each can't add up to 100%. Raise one of them.` };
  if (swaps == null) return { error: 'Set between 0 and 20 swaps.' };
  const markets = ALL.filter(m => Array.isArray(raw?.markets) && raw.markets.includes(m));
  if (!markets.length) return { error: 'Choose at least one market.' };
  return { rules: { preset: 'custom', budget, weeks, min_picks, max_picks, max_weight, markets, funds: raw?.funds !== false, swaps, entry, payout } };
}
