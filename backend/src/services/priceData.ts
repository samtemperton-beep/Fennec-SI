import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { getPlatformSettings } from '../middleware/auth';

// Free public price data for Deals (deals_prices_migration.sql), cached so each
// source is fetched rarely:
//  - MBIE weekly fuel monitoring: the national average board price for 91, 95
//    and diesel. MBIE's own site blocks automated downloads, so this uses
//    Figure.NZ's copy (CC BY 3.0 NZ); its address is an admin setting because
//    Figure.NZ replaces it with each update. Checked every 3 days.
//  - Stats NZ Food Price Index, weighted average prices for about 150 items
//    (CC BY 4.0). Stats NZ's release files follow a predictable name, so the
//    newest month is found by trying recent months. Checked weekly.
//  - OpenStreetMap (ODbL): fuel stations and supermarkets near an area, read from
//    area_places only; nothing is fetched live (see placesNear).

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

const UA = 'FennecSI/1.0 (personal finance app; https://fennec-si-app.vercel.app)';
const DAY = 24 * 3600_000;
const DEFAULT_FUEL_URL = 'https://figure.nz/table/iojOhrNyYOwt9Syp/download-source-dataset';
const FUEL_NAMES: Record<string, '91' | '95' | 'diesel'> = { 'Regular Petrol': '91', 'Premium Petrol 95R': '95', Diesel: 'diesel' };

export interface FuelBenchmark { week_ending: string; prices: Partial<Record<'91' | '95' | 'diesel', number>>; previous: Partial<Record<'91' | '95' | 'diesel', number>> }
export interface FoodBenchmark { period: string; items: { name: string; price: number; year_ago: number | null }[] }
export interface Place { name: string; brand: string | null; street: string | null; suburb: string | null; lat: number; lon: number }

/** One CSV line into fields (handles quotes; these files have no newlines inside fields). */
function csvLine(line: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

async function stored(source: 'mbie_fuel' | 'statsnz_food') {
  const { data } = await supabase.from('price_benchmarks').select('period, data, fetched_at').eq('source', source).maybeSingle();
  return data as { period: string; data: any; fetched_at: string } | null;
}

// ── MBIE fuel ───────────────────────────────────────────────────────────────

export async function refreshFuel(force = false): Promise<FuelBenchmark | null> {
  const have = await stored('mbie_fuel');
  if (!force && have && Date.now() - Date.parse(have.fetched_at) < 3 * DAY) return have.data;
  const url = (await getPlatformSettings()).fuel_prices_source_url || DEFAULT_FUEL_URL;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
    if (!r.ok || !/csv/.test(r.headers.get('content-type') ?? '')) throw new Error(`HTTP ${r.status} ${r.headers.get('content-type')}`);
    const lines = (await r.text()).split(/\r?\n/);
    const head = csvLine(lines[0]);
    const col = (n: string) => head.indexOf(n);
    const [cDate, cFuel, cVar, cVal] = [col('Date'), col('Fuel'), col('Variable'), col('Value')];
    if ([cDate, cFuel, cVar, cVal].some(c => c < 0)) throw new Error('unexpected columns');
    const byDate = new Map<string, FuelBenchmark['prices']>();
    for (const l of lines.slice(1)) {
      if (!l.includes('Board price')) continue;
      const f = csvLine(l);
      const kind = FUEL_NAMES[f[cFuel]];
      const v = Number(f[cVal]);
      if (f[cVar] !== 'Board price' || !kind || !Number.isFinite(v)) continue;
      const p = byDate.get(f[cDate]) ?? {};
      p[kind] = Math.round(v * 10) / 1000; // cents/L → $/L, 3 decimals
      byDate.set(f[cDate], p);
    }
    const dates = [...byDate.keys()].sort();
    if (!dates.length) throw new Error('no board prices');
    const last = dates[dates.length - 1];
    const data: FuelBenchmark = { week_ending: last, prices: byDate.get(last)!, previous: byDate.get(dates[dates.length - 2] ?? '') ?? {} };
    await supabase.from('price_benchmarks').upsert({ source: 'mbie_fuel', period: last, data, source_url: url, fetched_at: new Date().toISOString() }, { onConflict: 'source' });
    return data;
  } catch (e: any) {
    console.error('[prices] MBIE fuel fetch failed (update fuel_prices_source_url on the admin page if Figure.NZ moved it):', e?.message ?? e);
    // Keep using what we had; try again tomorrow rather than every hour.
    if (have) await supabase.from('price_benchmarks').update({ fetched_at: new Date(Date.now() - 2 * DAY).toISOString() }).eq('source', 'mbie_fuel');
    return have?.data ?? null;
  }
}

// ── Stats NZ food prices ────────────────────────────────────────────────────

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const statsUrl = (y: number, m: number) => {
  const name = `${MONTHS[m]}-${y}`;
  const Cap = `${MONTHS[m][0].toUpperCase()}${MONTHS[m].slice(1)}-${y}`;
  return `https://www.stats.govt.nz/assets/Uploads/Selected-price-indexes/Selected-price-indexes-${Cap}/Download-data/selected-price-indexes-${name}.csv`;
};

export async function refreshFood(force = false): Promise<FoodBenchmark | null> {
  const have = await stored('statsnz_food');
  if (!force && have && Date.now() - Date.parse(have.fetched_at) < 7 * DAY) return have.data;
  // Releases come out mid-month for the month before, so try the last two months
  // that could be newer than what we have.
  const now = new Date();
  for (const back of [1, 2]) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 15));
    const period = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (have && have.period >= period) break; // nothing newer to find
    const url = statsUrl(d.getUTCFullYear(), d.getUTCMonth());
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90_000) });
      if (!r.ok) continue;
      const lines = (await r.text()).split(/\r?\n/).filter(l => l.includes('Selected Monthly Weighted Average Prices'));
      const series = new Map<string, Map<string, number>>(); // item -> period -> price
      for (const l of lines) {
        const f = csvLine(l); // Series_reference, Period, Data_value, STATUS, UNITS, Subject, Group, Series_title_1, ...
        const v = Number(f[2]);
        if (!f[7] || !Number.isFinite(v)) continue;
        if (!series.has(f[7])) series.set(f[7], new Map());
        series.get(f[7])!.set(f[1], v);
      }
      const latest = [...series.values()].flatMap(m => [...m.keys()]).sort().pop();
      if (!latest) continue;
      const yearAgo = `${Number(latest.slice(0, 4)) - 1}${latest.slice(4)}`;
      const items = [...series.entries()].filter(([, m]) => m.has(latest))
        .map(([name, m]) => ({ name, price: m.get(latest)!, year_ago: m.get(yearAgo) ?? null }));
      const data: FoodBenchmark = { period: latest, items };
      await supabase.from('price_benchmarks').upsert({ source: 'statsnz_food', period: latest, data, source_url: url, fetched_at: new Date().toISOString() }, { onConflict: 'source' });
      return data;
    } catch (e: any) { console.error(`[prices] Stats NZ ${period} fetch failed:`, e?.message ?? e); }
  }
  if (have) await supabase.from('price_benchmarks').update({ fetched_at: new Date().toISOString() }).eq('source', 'statsnz_food');
  return have?.data ?? null;
}

// ── OpenStreetMap places near an area ───────────────────────────────────────
// Read from area_places only. The public Overpass server refused Fennec's
// requests, so there's no live lookup; rows can be added from an approved
// source later (an OpenStreetMap extract, or a commercial Overpass service).

const areaKey = (a: string) => a.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);

export async function placesNear(area: string): Promise<{ label: string; fuel: Place[]; supermarkets: Place[] } | null> {
  const key = areaKey(area);
  if (!key) return null;
  const { data } = await supabase.from('area_places').select('label, fuel, supermarkets').eq('area_key', key).maybeSingle();
  return data ? { label: data.label, fuel: data.fuel, supermarkets: data.supermarkets } : null;
}

/** "Gull (Hewletts Road), BP (Maunganui Road), …" for the search prompts. */
export const describePlaces = (ps: Place[], n = 12) => ps.slice(0, n).map(p => `${p.brand ?? p.name}${p.street ? ` (${p.street})` : ''}`).join(', ');
