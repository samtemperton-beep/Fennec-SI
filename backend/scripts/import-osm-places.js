// Loads every NZ fuel station and supermarket from the free OpenStreetMap NZ
// download into osm_places (deals_places_migration.sql), for Deals → Fuel and
// Groceries. Run every few months; OpenStreetMap changes slowly.
//
//   1. Download new-zealand-latest.osm.pbf (about 400 MB) from
//      https://download.geofabrik.de/australia-oceania/new-zealand.html
//   2. cd backend && npm install --no-save osm-pbf-parser
//   3. node scripts/import-osm-places.js path/to/new-zealand-latest.osm.pbf          (a dry run: counts and a sample)
//      node scripts/import-osm-places.js path/to/new-zealand-latest.osm.pbf --upload (writes to Supabase; needs the
//        service_role key as SUPABASE_SERVICE_KEY in backend/.env)
//      node scripts/import-osm-places.js path/to/new-zealand-latest.osm.pbf --sql refresh.sql  (one SQL file to paste
//        into Supabase → SQL Editor: adds and updates every place, and removes ones gone from OpenStreetMap)
//      node scripts/import-osm-places.js path/to/new-zealand-latest.osm.pbf --csv places.csv  (or a CSV to import
//        in Supabase → Table Editor → osm_places → Insert → Import data from CSV)
//
// Data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright).
// Fennec shows that credit wherever it lists these places.

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const parseOSM = require('osm-pbf-parser');

const file = process.argv[2];
const upload = process.argv.includes('--upload');
const csvOut = process.argv[process.argv.indexOf('--csv') + 1];
if (!file || !fs.existsSync(file)) { console.error('Usage: node scripts/import-osm-places.js <new-zealand-latest.osm.pbf> [--upload]'); process.exit(1); }

const kindOf = t => {
  if (!t || t.disused || t['disused:amenity'] || t['disused:shop']) return null;
  if (t.amenity === 'fuel') return 'fuel';
  if (t.shop === 'supermarket') return 'supermarket';
  return null;
};
const clip = (s, n = 80) => (s ? String(s).trim().slice(0, n) : null);
const row = (id, kind, t, lat, lon) => ({
  id, kind, name: clip(t.name), brand: clip(t.brand || t.operator), street: clip(t['addr:street']),
  suburb: clip(t['addr:suburb']), city: clip(t['addr:city'] || t['addr:town']), lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6,
});

async function* items(stopAtWays = false) {
  // osm-pbf-parser uses an old stream library, so hand its output to a modern stream to iterate.
  const stream = fs.createReadStream(file).pipe(parseOSM()).pipe(new (require('stream').PassThrough)({ objectMode: true }));
  for await (const batch of stream) {
    for (const it of batch) {
      if (stopAtWays && it.type !== 'node') { stream.destroy(); return; }
      yield it;
    }
  }
}

(async () => {
  const t0 = Date.now();
  const places = [];
  const ways = []; // tagged ways (station forecourts, supermarket buildings) and their nodes
  const need = new Set();
  console.log('Pass 1: tagged nodes and ways…');
  for await (const it of items()) {
    const kind = kindOf(it.tags);
    if (!kind) continue;
    if (it.type === 'node') places.push(row(`n${it.id}`, kind, it.tags, it.lat, it.lon));
    else if (it.type === 'way' && it.refs?.length) { ways.push({ id: it.id, kind, tags: it.tags, refs: it.refs }); it.refs.forEach(r => need.add(String(r))); }
  }
  console.log(`  ${places.length} nodes, ${ways.length} ways (${Math.round((Date.now() - t0) / 1000)}s)`);

  console.log('Pass 2: where the ways are…');
  const at = new Map();
  for await (const it of items(true)) if (need.has(String(it.id))) at.set(String(it.id), [it.lat, it.lon]);
  for (const w of ways) {
    const pts = w.refs.map(r => at.get(String(r))).filter(Boolean);
    if (!pts.length) continue;
    const lat = pts.reduce((a, p) => a + p[0], 0) / pts.length, lon = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    places.push(row(`w${w.id}`, w.kind, w.tags, lat, lon));
  }
  // Inside NZ (and the Chathams) only.
  const nz = places.filter(p => p.lat < -29 && p.lat > -53 && ((p.lon > 165 && p.lon < 179.9) || (p.lon < -175 && p.lon > -177.5)));
  const by = k => nz.filter(p => p.kind === k).length;
  console.log(`  ${nz.length} places: ${by('fuel')} fuel stations, ${by('supermarket')} supermarkets (${Math.round((Date.now() - t0) / 1000)}s)`);
  console.log('  sample:', nz.slice(0, 3));

  if (process.argv.includes('--csv') && csvOut) {
    const cols = ['id', 'kind', 'name', 'brand', 'street', 'suburb', 'city', 'lat', 'lon'];
    const q = v => v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    fs.writeFileSync(csvOut, [cols.join(','), ...nz.map(p => cols.map(c => q(p[c])).join(','))].join('\n') + '\n');
    console.log(`Wrote ${nz.length} rows to ${csvOut}`);
    return;
  }
  const sqlOut = process.argv.includes('--sql') ? process.argv[process.argv.indexOf('--sql') + 1] : null;
  if (sqlOut) {
    if (nz.length < 1000) { console.error('Fewer than 1000 places, which looks wrong. Not writing.'); process.exit(1); }
    const cols = ['id', 'kind', 'name', 'brand', 'street', 'suburb', 'city', 'lat', 'lon'];
    const lit = v => v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
    const stamp = new Date().toISOString();
    const parts = [`-- OpenStreetMap places refresh, ${stamp.slice(0, 10)} (${nz.length} places). Data © OpenStreetMap contributors, ODbL.`, 'begin;'];
    for (let i = 0; i < nz.length; i += 1000) {
      parts.push(`insert into public.osm_places (${cols.join(', ')}, updated_at) values\n` +
        nz.slice(i, i + 1000).map(p => `(${cols.map(c => lit(p[c])).join(', ')}, '${stamp}')`).join(',\n') +
        `\non conflict (id) do update set ${cols.slice(1).map(c => `${c} = excluded.${c}`).join(', ')}, updated_at = excluded.updated_at;`);
    }
    // Places gone from OpenStreetMap since the last import.
    parts.push(`delete from public.osm_places where updated_at < '${stamp}';`, 'commit;', 'select kind, count(*) from public.osm_places group by kind;');
    fs.writeFileSync(sqlOut, parts.join('\n') + '\n');
    console.log(`Wrote ${nz.length} places to ${sqlOut} (${Math.round(fs.statSync(sqlOut).size / 1024)} KB)`);
    return;
  }
  if (!upload) { console.log('Dry run. Add --upload to write them to Supabase, --sql <file> or --csv <file>.'); return; }
  if (nz.length < 1000) { console.error('Fewer than 1000 places, which looks wrong. Not uploading.'); process.exit(1); }
  const { createClient } = require('@supabase/supabase-js');
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { realtime: { transport: require('ws') } });
  const stamp = new Date().toISOString();
  for (let i = 0; i < nz.length; i += 500) {
    let error = null;
    for (let attempt = 1; attempt <= 4; attempt++) { // the odd network blip
      try { ({ error } = await supabase.from('osm_places').upsert(nz.slice(i, i + 500).map(p => ({ ...p, updated_at: stamp })), { onConflict: 'id' })); }
      catch (e) { error = { message: String(e?.cause?.message ?? e?.message ?? e) }; }
      if (!error || !/fetch|network|timeout|ECONN|socket/i.test(error.message)) break;
      await new Promise(r => setTimeout(r, attempt * 3000));
    }
    if (error) { console.error('Upload failed:', error.message); process.exit(1); }
    process.stdout.write(`\r  uploaded ${Math.min(i + 500, nz.length)}/${nz.length}`);
  }
  // Places gone from OpenStreetMap since the last import.
  const { error, count } = await supabase.from('osm_places').delete({ count: 'exact' }).lt('updated_at', stamp);
  console.log(`\nDone. ${error ? `Couldn't remove old places: ${error.message}` : `${count ?? 0} old places removed.`}`);
})().catch(e => { console.error(e); process.exit(1); });
