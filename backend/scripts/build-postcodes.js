// Builds backend/data/nz-postcodes.json: postcodes with a location, from the
// addresses of shops, businesses and buildings in the free OpenStreetMap NZ
// download. Used to suggest a postcode for a LINZ address (which has none) from
// the nearest places that do (services/postcodes.ts). Run with the OSM places
// import, every few months.
//
//   cd backend && npm install --no-save osm-pbf-parser
//   node scripts/build-postcodes.js path/to/new-zealand-latest.osm.pbf
//
// Only street and rural delivery postcodes are kept: PO Box and Private Bag
// postcodes (third digit 4, 5 or 6, e.g. 3145) belong to a post shop, not an area.
// Data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright).

const fs = require('fs');
const path = require('path');
const parseOSM = require('osm-pbf-parser');

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error('Usage: node scripts/build-postcodes.js <new-zealand-latest.osm.pbf>'); process.exit(1); }
const out = path.join(__dirname, '..', 'data', 'nz-postcodes.json');

const codeOf = t => {
  const c = String(t?.['addr:postcode'] ?? '').trim();
  if (!/^\d{4}$/.test(c) || /^..[456]/.test(c)) return null;
  return c;
};
const inNZ = (lat, lon) => lat < -29 && lat > -53 && ((lon > 165 && lon < 179.9) || (lon < -175 && lon > -177.5));

async function* items(stopAtWays = false) {
  const stream = fs.createReadStream(file).pipe(parseOSM()).pipe(new (require('stream').PassThrough)({ objectMode: true }));
  for await (const batch of stream) for (const it of batch) {
    if (stopAtWays && it.type !== 'node') { stream.destroy(); return; }
    yield it;
  }
}

(async () => {
  const t0 = Date.now();
  const pts = [];
  const ways = [];
  const need = new Set();
  for await (const it of items()) {
    const c = codeOf(it.tags);
    if (!c) continue;
    if (it.type === 'node') pts.push([it.lat, it.lon, c]);
    else if (it.type === 'way' && it.refs?.length) { ways.push({ c, ref: String(it.refs[0]) }); need.add(String(it.refs[0])); }
  }
  console.log(`Pass 1: ${pts.length} nodes, ${ways.length} ways (${Math.round((Date.now() - t0) / 1000)}s)`);
  const at = new Map();
  for await (const it of items(true)) if (need.has(String(it.id))) at.set(String(it.id), [it.lat, it.lon]);
  for (const w of ways) { const p = at.get(w.ref); if (p) pts.push([p[0], p[1], w.c]); }

  // One point per postcode per ~100 m square is plenty, and keeps the file small.
  const seen = new Set();
  const keep = [];
  for (const [lat, lon, c] of pts) {
    if (!inNZ(lat, lon)) continue;
    const k = `${c}:${Math.round(lat * 1000)}:${Math.round(lon * 1000)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    keep.push([Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4, c]);
  }
  const codes = new Set(keep.map(p => p[2]));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ source: 'OpenStreetMap contributors, ODbL', built: new Date().toISOString().slice(0, 10), points: keep }));
  console.log(`Wrote ${keep.length} points, ${codes.size} postcodes, ${Math.round(fs.statSync(out).size / 1024)} KB to ${out} (${Math.round((Date.now() - t0) / 1000)}s)`);
})().catch(e => { console.error(e); process.exit(1); });
