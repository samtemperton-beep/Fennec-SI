import { nzd } from '@/components/deals/shared'

// Shapes and small helpers for Leagues. Scored in backend/src/services/leagueEngine.ts.

export type Market = 'NZX' | 'ASX' | 'US'
export interface Rules {
  preset: string; budget: number; weeks: number; min_picks: number; max_picks: number; max_weight: number
  markets: Market[]; funds: boolean; swaps: number; entry: number; payout: number[]
}
export type State = 'open' | 'waiting' | 'live' | 'finishing' | 'finished'

export const CARD: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, boxShadow: 'var(--sh)' }
export const TITLE: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }
export const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`
export const tone = (n: number) => (n > 0.05 ? 'var(--green)' : n < -0.05 ? 'var(--red)' : 'var(--text2)')
export const place = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
export const longDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
/** The next Monday that's at least a couple of days off, so friends have time to join. */
export const defaultStart = (today: string) => {
  let d = addDays(today, 3)
  while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1)
  return d
}
export const lengthOf = (weeks: number) => (weeks === 52 ? '1 year' : weeks === 26 ? '6 months' : weeks === 13 ? '3 months' : `${weeks} week${weeks === 1 ? '' : 's'}`)
export const payoutText = (p: number[]) => (p.length === 1 ? 'Winner takes all' : p.map((x, i) => `${place(i + 1)} ${x}%`).join(', '))

/** The rules in plain words. */
export function rulesList(r: Rules, swapWeeks = 4): string[] {
  const markets = r.markets.length === 3 ? 'NZX, ASX and US shares' : `${r.markets.join(' and ')} shares`
  return [
    lengthOf(r.weeks),
    r.min_picks === r.max_picks ? `${r.min_picks} pick${r.min_picks === 1 ? '' : 's'}` : `${r.min_picks} to ${r.max_picks} picks`,
    r.max_weight < 100 ? `Up to ${r.max_weight}% in one pick` : 'Any amount in one pick',
    `${markets}${r.funds ? ' and funds' : ', no funds'}`,
    r.swaps ? `${r.swaps} swap${r.swaps === 1 ? '' : 's'} every ${swapWeeks} weeks` : 'No swaps',
    `${nzd(r.budget)} pretend budget`,
    r.entry ? `${nzd(r.entry)} pretend entry each. ${payoutText(r.payout)}` : 'No pot, just bragging rights',
  ]
}
export const stateText: Record<State, string> = { open: 'Picking teams', waiting: 'Needs a new start date', live: 'Running', finishing: 'Final prices coming in', finished: 'Finished' }
