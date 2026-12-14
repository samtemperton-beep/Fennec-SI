import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchChart } from './yahoo';
import { getRateToNzd } from './fx';
import { nzDate } from './snapshots';
import { getNetWorthHistory } from './networth';

// Mirrors: you, with different choices. A mirror earns what you earn and lives
// your life (the same transactions), except for its levers:
//
//   investments  start from a different portfolio (same dollar value as yours)
//   spending     spend more or less in some categories
//   spare        move money each month (plus whatever the spending changes
//                free up) into savings, a term deposit, the mortgage or shares
//   kiwisaver    a different fund, contribution rate or voluntary top-up
//
// Nothing is bought or moved. The engine works out how far ahead or behind you
// the mirror would be (the "delta"), period by period:
//
//   replay  the last 12 months, with your real transactions and real prices
//   race    since the day the mirror started, kept up to date
//
// Your own line is your recorded net worth (net-worth snapshots); a mirror is
// you plus its delta. Prices are Yahoo closes; foreign holdings use today's
// exchange rate throughout. KiwiSaver funds have no daily prices here, so fund
// changes use the guide returns on the KiwiSaver page (an estimate, and labelled).

export interface MirrorLevers {
  /** `portfolio`: the name of the mirror portfolio it was copied from (a label only). */
  investments?: { replace: boolean; holdings: { symbol: string; weight: number }[]; portfolio?: string };
  spending?: { category_id: string; name: string; change_pct: number }[];
  spare?: { to: 'cash' | 'savings' | 'term_deposit' | 'mortgage' | 'invest'; monthly: number; rate?: number; symbol?: string };
  kiwisaver?: { fund?: string; employee_rate?: number; voluntary_monthly?: number };
}

export interface MirrorRow {
  id: string; name: string; levers: MirrorLevers; started_on: string;
  start_holdings: { code: string; market: string; shares: number }[]; created_at: string;
}

export interface MirrorPoint {
  date: string;
  you: number | null; // your recorded net worth that day, if there is one
  delta: number;      // mirror minus you
  parts: { spending: number; spare: number; investments: number; kiwisaver: number };
}

export interface MirrorRun { from: string; to: string; points: MirrorPoint[]; delta: number }

export interface MirrorResult extends MirrorRow { replay: MirrorRun; race: MirrorRun; notes: string[] }

export class MirrorError extends Error {}

/** Guide returns per KiwiSaver fund type, the same as the KiwiSaver page (after fees and tax). */
export const FUND_RETURNS: Record<string, { label: string; ret: number }> = {
  conservative: { label: 'Conservative', ret: 3.5 },
  balanced:     { label: 'Balanced',     ret: 5.5 },
  growth:       { label: 'Growth',       ret: 7.0 },
  aggressive:   { label: 'Aggressive',   ret: 8.5 },
};
const MTC_MAX = 260.72, MTC_RATE = 0.25, MTC_INCOME_CAP = 180_000;
const DEFAULT_RWT = 0.30;
const NON_SPEND_TYPES = new Set(['LOAN', 'KIWISAVER', 'INVESTMENT', 'WALLET']);
const MATCH_WINDOW_DAYS = 3;

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(d + 'T00:00:00Z');
const shift = (d: string, days: number) => new Date(toMs(d) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => (toMs(b) - toMs(a)) / DAY;
const monthsAgo = (d: string, n: number) => { const x = new Date(toMs(d)); x.setUTCMonth(x.getUTCMonth() - n); return x.toISOString().slice(0, 10); };

export const yahooSymbol = (code: string, market: string) =>
  `${code.toUpperCase()}${market === 'NZX' ? '.NZ' : market === 'ASX' ? '.AX' : ''}`;
const currencyOf = (symbol: string) => (/\.NZ$/i.test(symbol) ? 'NZD' : /\.AX$/i.test(symbol) ? 'AUD' : 'USD');

// ── Clean levers from the browser ────────────────────────────────────────────
export function cleanLevers(raw: any): MirrorLevers {
  const out: MirrorLevers = {};
  const inv = raw?.investments;
  if (inv && Array.isArray(inv.holdings)) {
    const holdings = inv.holdings
      .map((h: any) => ({ symbol: String(h?.symbol ?? '').trim().toUpperCase().slice(0, 16), weight: Math.max(0, Math.min(100, num(h?.weight))) }))
      .filter((h: any) => /^[A-Z0-9][A-Z0-9.\-^=]{0,15}$/.test(h.symbol) && h.weight > 0)
      .slice(0, 10);
    if (holdings.length) {
      out.investments = { replace: inv.replace !== false, holdings };
      const label = String(inv.portfolio ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (label) out.investments.portfolio = label;
    }
  }
  if (Array.isArray(raw?.spending)) {
    const spending = raw.spending
      .map((s: any) => ({ category_id: String(s?.category_id ?? ''), name: String(s?.name ?? '').slice(0, 60), change_pct: Math.round(Math.max(-100, Math.min(200, num(s?.change_pct)))) }))
      .filter((s: any) => /^[0-9a-f-]{36}$/i.test(s.category_id) && s.change_pct !== 0)
      .slice(0, 30);
    if (spending.length) out.spending = spending;
  }
  const sp = raw?.spare;
  if (sp && ['cash', 'savings', 'term_deposit', 'mortgage', 'invest'].includes(sp.to)) {
    const spare: MirrorLevers['spare'] = { to: sp.to, monthly: Math.max(0, Math.min(100_000, round2(num(sp.monthly)))) };
    if (sp.to !== 'cash' && sp.to !== 'invest') spare.rate = Math.max(0, Math.min(25, num(sp.rate)));
    if (sp.to === 'invest' && sp.symbol) spare.symbol = String(sp.symbol).trim().toUpperCase().slice(0, 16);
    out.spare = spare;
  }
  const ks = raw?.kiwisaver;
  if (ks) {
    const k: NonNullable<MirrorLevers['kiwisaver']> = {};
    if (ks.fund && FUND_RETURNS[ks.fund]) k.fund = ks.fund;
    if (ks.employee_rate != null && ks.employee_rate !== '') k.employee_rate = Math.max(0, Math.min(30, num(ks.employee_rate)));
    if (ks.voluntary_monthly != null && ks.voluntary_monthly !== '') k.voluntary_monthly = Math.max(0, Math.min(50_000, num(ks.voluntary_monthly)));
    if (Object.keys(k).length) out.kiwisaver = k;
  }
  return out;
}

// ── Prices ───────────────────────────────────────────────────────────────────
type Series = { t: number; c: number }[];
const chartCache = new Map<string, { at: number; series: Series }>();

async function priceSeries(symbol: string, from: string): Promise<Series> {
  const range = daysBetween(from, nzDate()) > 360 ? '5y' : '1y';
  const key = `${symbol}|${range}`;
  const hit = chartCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.series;
  let series: Series = [];
  try { series = (await fetchChart(symbol, range)).map((p: any) => ({ t: p.t, c: Number(p.c) })).filter(p => p.c > 0); }
  catch (e: any) { console.warn(`[mirrors] no prices for ${symbol}:`, e?.message ?? e); }
  if (series.length) chartCache.set(key, { at: Date.now(), series });
  return series;
}

/** The last close on or before the end of `date`; the first close if the date is earlier than the series. */
function priceOn(series: Series, date: string): number | null {
  if (!series.length) return null;
  const end = toMs(date) + DAY;
  let found: number | null = null;
  for (const p of series) { if (p.t < end) found = p.c; else break; }
  return found ?? series[0].c;
}

export class Prices {
  private series = new Map<string, Series>();
  private fx = new Map<string, number | null>();
  missing = new Set<string>();
  async load(symbols: string[], from: string) {
    const todo = [...new Set(symbols)].filter(s => !this.series.has(s));
    await Promise.all(todo.map(async s => {
      const [series, rate] = await Promise.all([priceSeries(s, from), this.fx.has(currencyOf(s)) ? Promise.resolve(this.fx.get(currencyOf(s))!) : getRateToNzd(currencyOf(s))]);
      this.series.set(s, series);
      this.fx.set(currencyOf(s), rate);
      if (!series.length || rate == null) this.missing.add(s);
    }));
  }
  /** NZD price of one share on a date, or null. */
  nzd(symbol: string, date: string): number | null {
    const p = priceOn(this.series.get(symbol) ?? [], date);
    const fx = this.fx.get(currencyOf(symbol));
    return p != null && fx != null ? p * fx : null;
  }
}

// ── Your data ────────────────────────────────────────────────────────────────
export interface Facts {
  /** Household spending per category, by day: date → category_id → dollars (refunds negative). */
  spendByDay: Map<string, Map<string, number>>;
  categories: { id: string; name: string; kind: string }[];
  holdings: { code: string; market: string; shares: number }[];
  ks: any | null;
  loan: any | null;
  history: { date: string; total: number }[];
}

async function allRows(q: () => any, page = 1000): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < 50; i++) {
    const { data, error } = await q().range(i * page, i * page + page - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < page) break;
  }
  return out;
}

/** Household spending (same rules as the dashboard's cash flow: own-account transfers, business and loan/KiwiSaver/investment activity left out). */
async function loadFacts(sb: SupabaseClient, userId: string, from: string): Promise<Facts> {
  const to = nzDate();
  const [accountsRes, catsRes, holdingsRes, ksRes, loanRes, history] = await Promise.all([
    sb.from('fin_accounts').select('id, type, is_business, is_rental').eq('user_id', userId),
    sb.from('fin_categories').select('id, name, kind, scope').eq('user_id', userId),
    sb.from('holdings').select('ticker, market, shares').eq('user_id', userId),
    sb.from('fin_kiwisaver').select('fund_type, current_balance, annual_salary, employee_rate, voluntary_monthly, expected_return, date_of_birth').eq('user_id', userId).maybeSingle(),
    sb.from('home_loan').select('balance, interest_rate').eq('user_id', userId).maybeSingle(),
    getNetWorthHistory(sb, userId),
  ]);
  const txs = await allRows(() => sb.from('fin_transactions').select('id, account_id, date, amount, category_id')
    .eq('user_id', userId).gte('date', shift(from, -MATCH_WINDOW_DAYS)).lte('date', shift(to, MATCH_WINDOW_DAYS)).order('date'));

  const accounts = new Map((accountsRes.data ?? []).map((a: any) => [a.id, a]));
  const cats: any[] = catsRes.data ?? [];
  const catById = new Map(cats.map(c => [c.id, c]));
  const household = (id: string) => { const a: any = accounts.get(id); return !!a && !a.is_business && !a.is_rental && !NON_SPEND_TYPES.has(a.type); };

  type Tx = { id: string; account_id: string; date: string; amount: number; category_id: string | null; paired?: boolean };
  const all: Tx[] = txs.map(t => ({ ...t, amount: num(t.amount) }));
  const credits = new Map<number, Tx[]>();
  for (const t of all) if (t.amount > 0) { const k = Math.round(t.amount * 100); credits.set(k, [...(credits.get(k) ?? []), t]); }
  for (const d of all.filter(t => t.amount < 0)) {
    const match = credits.get(Math.round(-d.amount * 100))
      ?.filter(c => !c.paired && c.account_id !== d.account_id && Math.abs(daysBetween(c.date, d.date)) <= MATCH_WINDOW_DAYS)
      .sort((a, b) => Math.abs(daysBetween(a.date, d.date)) - Math.abs(daysBetween(b.date, d.date)))[0];
    if (match) { match.paired = true; d.paired = true; }
  }

  const spendByDay = new Map<string, Map<string, number>>();
  for (const t of all) {
    if (t.paired || !t.category_id || t.date < from || t.date > to || !household(t.account_id)) continue;
    const c = catById.get(t.category_id);
    if (!c || c.scope !== 'household' || c.kind === 'income') continue;
    // Debits are spending; credits in a spending category are refunds.
    const day = spendByDay.get(t.date) ?? new Map<string, number>();
    day.set(t.category_id, (day.get(t.category_id) ?? 0) - t.amount);
    spendByDay.set(t.date, day);
  }

  return {
    spendByDay,
    categories: cats.filter(c => c.scope === 'household' && c.kind !== 'income' && !/withholding tax/i.test(c.name)).map(c => ({ id: c.id, name: c.name, kind: c.kind })),
    holdings: (holdingsRes.data ?? []).map((h: any) => ({ code: String(h.ticker), market: String(h.market || 'US'), shares: num(h.shares) })).filter(h => h.shares > 0),
    ks: ksRes.data ?? null,
    loan: loanRes.data ?? null,
    history: history.map(h => ({ date: h.date, total: h.total })),
  };
}

// ── The engine ───────────────────────────────────────────────────────────────
function checkpoints(from: string, to: string): string[] {
  const out = [from];
  const d = new Date(toMs(from));
  for (;;) {
    d.setUTCMonth(d.getUTCMonth() + 1, 1); // first of next month
    const end = new Date(d.getTime() - DAY).toISOString().slice(0, 10); // month end
    if (end >= to) break;
    if (end > from) out.push(end);
  }
  if (to > from) out.push(to);
  return out;
}

function youOn(history: Facts['history'], date: string, from: string): number | null {
  let last: { date: string; total: number } | null = null;
  for (const h of history) { if (h.date <= date) last = h; else break; }
  // Only trust a snapshot from within a week of the period being shown.
  return last && last.date >= shift(from, -7) ? last.total : null;
}

export function simulate(m: MirrorRow, facts: Facts, prices: Prices, from: string, to: string, startHoldings: Facts['holdings'], notes: Set<string>): MirrorRun {
  const L = m.levers ?? {};
  const pts = checkpoints(from, to);
  const pctBy = new Map((L.spending ?? []).map(s => [s.category_id, s.change_pct / 100]));
  const valueOf = (units: Map<string, number>, date: string) => {
    let v = 0;
    for (const [s, u] of units) { const p = prices.nzd(s, date); if (p != null) v += u * p; }
    return v;
  };

  // Investments: the mirror starts with the same dollars as your holdings, spread its own way.
  const realUnits = new Map<string, number>();
  const mirrorUnits = new Map<string, number>();
  const inv = L.investments?.replace ? L.investments : undefined;
  if (inv) {
    for (const h of startHoldings) { const s = yahooSymbol(h.code, h.market); realUnits.set(s, (realUnits.get(s) ?? 0) + h.shares); }
    const v0 = valueOf(realUnits, from);
    if (v0 <= 0) notes.add('You have no holdings to swap, so the investment choice only applies to money the mirror invests each month.');
    const priced = inv.holdings.filter(h => prices.nzd(h.symbol, from));
    const total = priced.reduce((a, h) => a + h.weight, 0);
    for (const h of priced) mirrorUnits.set(h.symbol, (mirrorUnits.get(h.symbol) ?? 0) + (v0 * h.weight / total) / prices.nzd(h.symbol, from)!);
  }

  // Where spare money goes, and what that earns.
  const spare = L.spare ?? { to: 'cash' as const, monthly: 0 };
  const buyList = spare.to !== 'invest' ? [] : spare.symbol ? [{ symbol: spare.symbol, weight: 1 }] : (L.investments?.holdings ?? []);
  if (spare.to === 'invest' && !buyList.length) notes.add('Pick a share or fund for the mirror to invest in; until then its spare money stays as cash.');
  const active = spare.to !== 'cash' && !(spare.to === 'invest' && !buyList.length);
  const spareRate = spare.to === 'savings' || spare.to === 'term_deposit' ? (num(spare.rate) / 100) * (1 - DEFAULT_RWT)
    : spare.to === 'mortgage' ? num(spare.rate) / 100 : 0;
  const buyUnits = new Map<string, number>();

  // KiwiSaver. Contributions you both make cancel out; only the differences count.
  const ks = facts.ks;
  const K = ks ? L.kiwisaver : undefined;
  if (L.kiwisaver && !ks) notes.add('Add your KiwiSaver on the KiwiSaver page for the KiwiSaver choices to count.');
  const salary = num(ks?.annual_salary);
  if (K?.employee_rate != null && !(salary > 0)) notes.add('Add your salary on the KiwiSaver page for a different contribution rate to count.');
  if (K?.fund) notes.add('KiwiSaver fund changes are an estimate from guide returns, not real fund prices, and start from today\u2019s balance.');
  const oldRate = num(ks?.employee_rate ?? 3), oldVol = num(ks?.voluntary_monthly);
  const oldMonthly = (salary * oldRate / 100) / 12 + oldVol;
  const newMonthly = (salary * (K?.employee_rate ?? oldRate) / 100) / 12 + (K?.voluntary_monthly ?? oldVol);
  const mtc = (monthly: number) => (salary > MTC_INCOME_CAP ? 0 : Math.min(MTC_MAX, MTC_RATE * monthly * 12) / 12);
  const oldRet = (num(ks?.expected_return) || FUND_RETURNS[ks?.fund_type]?.ret || 5.5) / 100;
  const newRet = K?.fund ? FUND_RETURNS[K.fund].ret / 100 : oldRet;
  const ksBalance = num(ks?.current_balance);

  let cash = 0;        // money the mirror has that you don't (or lacks, if negative), not earning anything
  let spareValue = 0;  // savings / term deposit / mortgage paid down, with what it earned or saved
  let ksExtra = 0;     // extra KiwiSaver money, with its growth
  const points: MirrorPoint[] = [];

  for (let i = 0; i < pts.length; i++) {
    const date = pts[i];
    if (i > 0) {
      const prev = pts[i - 1];
      const years = daysBetween(prev, date) / 365;
      const months = years * 12;
      let saved = 0; // less spent than you (negative: more)
      if (pctBy.size) for (const [day, cats] of facts.spendByDay) {
        if (day <= prev || day > date) continue;
        for (const [cat, amt] of cats) { const pct = pctBy.get(cat); if (pct) saved -= amt * pct; }
      }
      // Extra KiwiSaver contributions come out of take-home pay; the govt contribution may change too.
      const extra = K ? (newMonthly - oldMonthly) * months : 0;
      const govt = K ? (mtc(newMonthly) - mtc(oldMonthly)) * months : 0;
      ksExtra = ksExtra * Math.pow(1 + newRet, years) + extra + govt;
      cash += saved - extra;
      // Spare money: the monthly amount plus whatever the spending changes freed up.
      spareValue *= Math.pow(1 + spareRate, years);
      if (active) {
        const move = spare.monthly * months + Math.max(0, saved);
        cash -= move;
        if (spare.to === 'invest') {
          const tw = buyList.reduce((a, b) => a + b.weight, 0) || 1;
          for (const b of buyList) {
            const p = prices.nzd(b.symbol, date);
            if (p) buyUnits.set(b.symbol, (buyUnits.get(b.symbol) ?? 0) + (move * b.weight / tw) / p);
            else cash += move * b.weight / tw;
          }
        } else spareValue += move;
      }
    }
    const T = daysBetween(from, date) / 365;
    const parts = {
      spending: round2(cash),
      spare: round2(spare.to === 'invest' ? valueOf(buyUnits, date) : spareValue),
      investments: round2(inv ? valueOf(mirrorUnits, date) - valueOf(realUnits, date) : 0),
      kiwisaver: round2(K ? ksBalance * (Math.pow(1 + newRet, T) - Math.pow(1 + oldRet, T)) + ksExtra : 0),
    };
    const delta = round2(parts.spending + parts.spare + parts.investments + parts.kiwisaver);
    points.push({ date, you: youOn(facts.history, date, from), delta, parts });
  }
  return { from, to, points, delta: points[points.length - 1]?.delta ?? 0 };
}

// ── Public API ───────────────────────────────────────────────────────────────
export async function runMirrors(sb: SupabaseClient, userId: string, mirrors: MirrorRow[]): Promise<{ results: MirrorResult[]; setup: any }> {
  const today = nzDate();
  const replayFrom = monthsAgo(today, 12);
  const earliest = mirrors.reduce((a, m) => (m.started_on < a ? m.started_on : a), replayFrom);
  const facts = await loadFacts(sb, userId, earliest);

  const symbols = new Set<string>();
  for (const h of facts.holdings) symbols.add(yahooSymbol(h.code, h.market));
  for (const m of mirrors) {
    for (const h of m.start_holdings ?? []) symbols.add(yahooSymbol(h.code, h.market));
    for (const h of m.levers?.investments?.holdings ?? []) symbols.add(h.symbol);
    if (m.levers?.spare?.symbol) symbols.add(m.levers.spare.symbol);
  }
  const prices = new Prices();
  await prices.load([...symbols], earliest);

  const results = mirrors.map(m => {
    const notes = new Set<string>();
    const replay = simulate(m, facts, prices, replayFrom, today, facts.holdings, notes);
    const race = simulate(m, facts, prices, m.started_on, today, m.start_holdings?.length ? m.start_holdings : facts.holdings, notes);
    for (const s of prices.missing) {
      const used = m.levers?.investments?.holdings?.some(h => h.symbol === s) || m.levers?.spare?.symbol === s;
      if (used) notes.add(`No prices were found for ${s}, so it was left out.`);
    }
    return { ...m, replay, race, notes: [...notes] };
  });

  // What the editor needs: typical monthly spend per category over the replay year.
  const months = Math.max(1, daysBetween(replayFrom, today) / 30.44);
  const spend = new Map<string, number>();
  for (const [day, cats] of facts.spendByDay) if (day > replayFrom) for (const [c, a] of cats) spend.set(c, (spend.get(c) ?? 0) + a);
  const setup = {
    categories: facts.categories
      .map(c => ({ id: c.id, name: c.name, monthly: round2((spend.get(c.id) ?? 0) / months) }))
      .filter(c => c.monthly > 0)
      .sort((a, b) => b.monthly - a.monthly),
    holdings: facts.holdings.map(h => ({ symbol: yahooSymbol(h.code, h.market), shares: h.shares })),
    kiwisaver: facts.ks ? { fund: facts.ks.fund_type ?? null, employee_rate: num(facts.ks.employee_rate ?? 3), voluntary_monthly: num(facts.ks.voluntary_monthly), has_salary: num(facts.ks.annual_salary) > 0 } : null,
    mortgage_rate: facts.loan?.interest_rate != null ? num(facts.loan.interest_rate) : null,
    you_now: facts.history.length ? facts.history[facts.history.length - 1] : null,
  };
  return { results, setup };
}

export async function currentHoldings(sb: SupabaseClient, userId: string) {
  const { data } = await sb.from('holdings').select('ticker, market, shares').eq('user_id', userId);
  return (data ?? []).map((h: any) => ({ code: String(h.ticker), market: String(h.market || 'US'), shares: num(h.shares) })).filter(h => h.shares > 0);
}
