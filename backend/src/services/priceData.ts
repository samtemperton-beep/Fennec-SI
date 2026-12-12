import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { getPlatformSettings } from '../middleware/auth';
import { locateSuburb } from './linz';

// Free public price data for Deals (deals_prices_migration.sql), cached so each
// source is fetched rarely:
//  - MBIE weekly fuel monitoring: the national average board price for 91, 95
//    and diesel. MBIE's own site blocks automated downloads, so this uses
//    Figure.NZ's copy (CC BY 3.0 NZ); its address is an admin setting because
//    Figure.NZ replaces it with each update. Checked every 3 days.
//  - Stats NZ Food Price Index, weighted average prices for about 150 items
//    (CC BY 4.0). Stats NZ's release files follow a predictable name, so the
//    newest month is found by trying recent months. Checked weekly.
//  - OpenStreetMap (ODbL): fuel stations and supermarkets near an area, from
//    osm_places (see placesNear).

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

const UA = 'FennecSI/1.0 (personal finance app; https://fennec-si-app.vercel.app)';
const DAY = 24 * 3600_000;
const DEFAULT_FUEL_URL = 'https://figure.nz/table/iojOhrNyYOwt9Syp/download-source-dataset';
const FUEL_NAMES: Record<string, '91' | '95' | 'diesel'> = { 'Regular Petrol': '91', 'Premium Petrol 95R': '95', Diesel: 'diesel' };

type FuelPrices = Partial<Record<'91' | '95' | 'diesel', number>>;
export interface FuelBenchmark { week_ending: string; prices: FuelPrices; previous: FuelPrices; history?: { week: string; prices: FuelPrices }[] }
/** usual: the average over the 12 months before, to spot when something is cheaper or dearer than normal. */
export interface FoodItem { name: string; price: number; year_ago: number | null; usual?: number | null; history?: number[] }
export interface FoodBenchmark { period: string; items: FoodItem[] }
export interface Place { id: string; name: string | null; brand: string | null; street: string | null; suburb: string | null; lat: number; lon: number; km?: number }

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
  if (!force && have && Date.now() - Date.parse(have.fetched_at) < 3 * DAY && have.data?.history) return have.data; // (refetch once to add the weekly history)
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
    const data: FuelBenchmark = {
      week_ending: last, prices: byDate.get(last)!, previous: byDate.get(dates[dates.length - 2] ?? '') ?? {},
      history: dates.slice(-12).map(week => ({ week, prices: byDate.get(week)! })),
    };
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
  if (!force && have && Date.now() - Date.parse(have.fetched_at) < 7 * DAY && have.data?.items?.[0]?.history) return have.data; // (refetch once to add the monthly history)
  // Releases come out mid-month for the month before, so try the last two months
  // that could be newer than what we have.
  const now = new Date();
  for (const back of [1, 2]) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 15));
    const period = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (have && have.period >= period && have.data?.items?.[0]?.history) break; // nothing newer to find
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
      // The 13 months up to the latest, oldest first (YYYY.MM periods).
      const months = Array.from({ length: 13 }, (_, i) => {
        const d = new Date(Date.UTC(Number(latest.slice(0, 4)), Number(latest.slice(5)) - 13 + i, 15));
        return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      });
      const items: FoodItem[] = [...series.entries()].filter(([, m]) => m.has(latest)).map(([name, m]) => {
        const before = months.slice(0, 12).map(p => m.get(p)).filter((v): v is number => v !== undefined);
        return {
          name, price: m.get(latest)!, year_ago: m.get(yearAgo) ?? null,
          usual: before.length >= 6 ? Math.round(before.reduce((a, b) => a + b, 0) / before.length * 100) / 100 : null,
          history: months.map(p => m.get(p) ?? null).filter((v): v is number => v !== null),
        };
      });
      const data: FoodBenchmark = { period: latest, items };
      await supabase.from('price_benchmarks').upsert({ source: 'statsnz_food', period: latest, data, source_url: url, fetched_at: new Date().toISOString() }, { onConflict: 'source' });
      return data;
    } catch (e: any) { console.error(`[prices] Stats NZ ${period} fetch failed:`, e?.message ?? e); }
  }
  if (have) await supabase.from('price_benchmarks').update({ fetched_at: new Date().toISOString() }).eq('source', 'statsnz_food');
  return have?.data ?? null;
}

// ── OpenStreetMap places near an area ───────────────────────────────────────
// Every NZ fuel station and supermarket is in osm_places, loaded every few
// months from the free OpenStreetMap NZ download (backend/scripts/
// import-osm-places.js). Where a town or suburb is gets looked up once, in LINZ's
// NZ Suburbs and Localities (CC BY 4.0), or failing that Nominatim (OpenStreetMap's
// place search: at most one request a second, results kept), and is remembered
// in area_places.

const areaKey = (a: string) => a.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
let lastNominatim = 0;

/** Where a town or suburb is, from area_places or a single LINZ (else Nominatim) lookup. */
export async function locateArea(area: string): Promise<{ label: string; lat: number; lon: number } | null> {
  const key = areaKey(area);
  if (!key) return null;
  const { data: have } = await supabase.from('area_places').select('label, lat, lon, fetched_at').eq('area_key', key).maybeSingle();
  if (have?.lat != null && have?.lon != null) return { label: have.label ?? area, lat: have.lat, lon: have.lon };
  // A place we couldn't find is tried again after a week, not on every page load.
  if (have && Date.now() - Date.parse(have.fetched_at) < 7 * DAY) return null;
  if (process.env.LINZ_API_KEY) {
    try {
      const hit = await locateSuburb(area, process.env.LINZ_API_KEY);
      if (hit) {
        await supabase.from('area_places').upsert({ area_key: key, ...hit, fetched_at: new Date().toISOString() }, { onConflict: 'area_key' });
        return hit;
      }
    } catch (e: any) { console.error('[prices] LINZ suburb lookup failed:', e?.message ?? e); }
  }
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastNominatim = Date.now();
  try {
    const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=nz&q=${encodeURIComponent(area.trim().slice(0, 80))}`;
    const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-NZ' }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [hit] = await r.json() as { lat: string; lon: string; display_name: string }[];
    const row = hit
      ? { area_key: key, label: hit.display_name.split(',').slice(0, 2).join(',').trim(), lat: Number(hit.lat), lon: Number(hit.lon), fetched_at: new Date().toISOString() }
      : { area_key: key, label: null, lat: null, lon: null, fetched_at: new Date().toISOString() };
    await supabase.from('area_places').upsert(row, { onConflict: 'area_key' });
    return hit ? { label: row.label!, lat: row.lat!, lon: row.lon! } : null;
  } catch (e: any) {
    console.error('[prices] Nominatim lookup failed:', e?.message ?? e);
    return null;
  }
}

/** Distance in km. */
export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Fuel stations or supermarkets within radius km of a point, nearest first. */
export async function placesAround(kind: 'fuel' | 'supermarket', at: { lat: number; lon: number }, radius = 8, limit = 30): Promise<Place[]> {
  const dLat = radius / 111, dLon = radius / (111 * Math.cos(at.lat * Math.PI / 180));
  const { data, error } = await supabase.from('osm_places').select('id, name, brand, street, suburb, lat, lon').eq('kind', kind)
    .gte('lat', at.lat - dLat).lte('lat', at.lat + dLat).gte('lon', at.lon - dLon).lte('lon', at.lon + dLon).limit(500);
  if (error) return []; // before deals_places_migration.sql
  return (data ?? []).map(p => ({ ...p, km: Math.round(km(at, p) * 10) / 10 }))
    .filter(p => p.km <= radius).sort((a, b) => a.km - b.km).slice(0, limit);
}

export async function placesNear(area: string): Promise<{ label: string; lat: number; lon: number; fuel: Place[]; supermarkets: Place[] } | null> {
  const at = await locateArea(area);
  if (!at) return null;
  const [fuel, supermarkets] = await Promise.all([placesAround('fuel', at), placesAround('supermarket', at)]);
  return { ...at, fuel, supermarkets };
}

/** "Gull (Hewletts Road), BP (Maunganui Road), …" for the search prompts. */
export const describePlaces = (ps: Place[], n = 12) => ps.slice(0, n).map(p => `${p.brand ?? p.name}${p.street ? ` (${p.street})` : ''}`).join(', ');
