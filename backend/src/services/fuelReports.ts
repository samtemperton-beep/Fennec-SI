import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { notify, prefsFor, nzNow } from './notify';
import { locateArea, km, refreshFuel } from './priceData';
import { award } from './communityDeals';

// Deals → Fuel: prices people saw at a station (deals_places_migration.sql).
// Fennec users near the station see them for 3 days: the station, the price and
// when, and who only if they tick “show my username”. A price well under the national average also lets nearby
// people know (at most once a day each).

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

export type FuelType = '91' | '95' | '98' | 'diesel';
export const FUEL_TYPES: FuelType[] = ['91', '95', '98', 'diesel'];
const NEAR_KM = 10;
const SHOW_HOURS = 72;
const PER_DAY = 10;
/** A report this far under the national average tells people nearby. */
const CHEAP_BY = 0.08;
const nationalKey = (t: FuelType) => (t === '98' ? '95' : t) as '91' | '95' | 'diesel';

export class FuelReportError extends Error {}

export async function reportFuel(userId: string, input: { place_id?: unknown; station?: unknown; fuel_type?: unknown; price?: unknown; show_name?: unknown }) {
  const fuel_type = String(input.fuel_type ?? '') as FuelType;
  const price = Math.round(Number(input.price) * 1000) / 1000;
  if (!FUEL_TYPES.includes(fuel_type)) throw new FuelReportError('Choose the fuel type.');
  if (!(price >= 1 && price <= 6)) throw new FuelReportError('Enter the price per litre, like 2.89.');

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count, error: ce } = await supabase.from('fuel_reports').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('reported_at', since);
  if (ce) throw new FuelReportError(/fuel_reports/.test(ce.message) ? 'Run deals_places_migration.sql first.' : ce.message);
  if ((count ?? 0) >= PER_DAY) throw new FuelReportError('That’s plenty for today. Thanks for sharing!');

  // Where: the station picked from the list, or the person's own area.
  let station = String(input.station ?? '').trim().slice(0, 80);
  let at: { lat: number; lon: number } | null = null;
  let place_id: string | null = null;
  if (typeof input.place_id === 'string' && input.place_id) {
    const { data: pl } = await supabase.from('osm_places').select('id, name, brand, street, lat, lon').eq('id', input.place_id).eq('kind', 'fuel').maybeSingle();
    if (pl) {
      place_id = pl.id; at = { lat: pl.lat, lon: pl.lon };
      station = `${pl.brand ?? pl.name ?? 'Station'}${pl.street ? `, ${pl.street}` : ''}`.slice(0, 80);
    }
  }
  if (!at) {
    const { data: p } = await supabase.from('local_deal_prefs').select('area').eq('user_id', userId).maybeSingle();
    at = p?.area ? await locateArea(p.area) : null;
    if (!at) throw new FuelReportError('Add your town or suburb first, so people nearby can see it.');
  }
  if (station.length < 2) throw new FuelReportError('Which station? Pick one or type its name.');

  // Out-of-line prices are usually typos (or the wrong fuel).
  const mbie = await refreshFuel().catch(() => null);
  const national = mbie?.prices[nationalKey(fuel_type)];
  if (national && (price < national * 0.7 || price > national * 1.35)) {
    throw new FuelReportError(`That’s a long way from the NZ average of $${national.toFixed(2)}. Check the price and fuel type.`);
  }

  let username: string | null = null;
  if (input.show_name === true) {
    const { data: prof } = await supabase.from('profiles').select('username').eq('id', userId).maybeSingle();
    username = prof?.username || null;
    if (!username) throw new FuelReportError('Choose a username in Settings, or untick “Show my username”.');
  }
  const { data: row, error } = await supabase.from('fuel_reports')
    .insert({ user_id: userId, place_id, station, fuel_type, price, lat: at.lat, lon: at.lon, ...(username ? { show_name: true, username } : {}) }).select('id, reported_at').single();
  if (error) throw new FuelReportError(error.message);
  await award(userId, 'price_report', row.id).catch(() => null);

  if (national && price <= national - CHEAP_BY) {
    tellNearby(userId, { station, fuel_type, price, at, national }).catch(e => console.error('[fuel reports] notify failed:', e?.message ?? e));
  }
  return { id: row.id, station, price, fuel_type };
}

/** Reports from the last 3 days within 10 km, newest first, without who made them. */
export async function reportsNear(userId: string, at: { lat: number; lon: number }) {
  const dLat = NEAR_KM / 111, dLon = NEAR_KM / (111 * Math.cos(at.lat * Math.PI / 180));
  const { data, error } = await supabase.from('fuel_reports').select('*')
    .gte('reported_at', new Date(Date.now() - SHOW_HOURS * 3600_000).toISOString())
    .gte('lat', at.lat - dLat).lte('lat', at.lat + dLat).gte('lon', at.lon - dLon).lte('lon', at.lon + dLon)
    .order('reported_at', { ascending: false }).limit(100);
  if (error) return []; // before deals_places_migration.sql
  return (data ?? []).map(r => ({ id: r.id, station: r.station, fuel_type: r.fuel_type as FuelType, price: Number(r.price), reported_at: r.reported_at, km: Math.round(km(at, r) * 10) / 10, mine: r.user_id === userId, by: r.show_name ? (r.username as string | null) : null }))
    .filter(r => r.km <= NEAR_KM);
}

/** Let Fennec users near a cheap report know, once a day each. Only areas already located are used (no lookups here). */
async function tellNearby(reporter: string, r: { station: string; fuel_type: FuelType; price: number; at: { lat: number; lon: number }; national: number }) {
  const { data: prefs } = await supabase.from('local_deal_prefs').select('user_id, area, fuel_type, fuel_active').eq('fuel_active', true).neq('user_id', reporter);
  const areas = [...new Set((prefs ?? []).map(p => p.area?.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80)).filter(Boolean))] as string[];
  if (!areas.length) return;
  const { data: located } = await supabase.from('area_places').select('area_key, lat, lon').in('area_key', areas).not('lat', 'is', null);
  const where = new Map((located ?? []).map(a => [a.area_key, a]));
  const today = nzNow().date;
  for (const p of prefs ?? []) {
    if ((p.fuel_type ?? '91') !== r.fuel_type) continue;
    const a = where.get(p.area?.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80) ?? '');
    if (!a || km(a, r.at) > NEAR_KM) continue;
    if (!(await prefsFor(p.user_id)).deal_alerts) continue;
    await notify(p.user_id, {
      type: 'local_deals', key: `fuel-report:${today}`, link: '/app/deals/fuel',
      title: `Cheap ${r.fuel_type === 'diesel' ? 'diesel' : r.fuel_type} near you: $${r.price.toFixed(2)}/L`,
      body: `A Fennec user saw it at ${r.station}, ${Math.round((r.national - r.price) * 100)}c under the NZ average. Prices change, so check before you go.`,
    });
  }
}
