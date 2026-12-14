import fs from 'fs';
import path from 'path';

// A postcode for a LINZ address, which has none (NZ Post licenses postcodes).
// data/nz-postcodes.json (scripts/build-postcodes.js) has the location of every
// place in OpenStreetMap NZ with a street or rural delivery postcode on its
// address. An address gets the postcode most of its nearest neighbours share.
// Only suggested when the neighbours mostly agree; the person can always change it.
// Data © OpenStreetMap contributors, ODbL.

type Pt = [number, number, string];
const CELL = 0.02; // about 2 km
let grid: Map<string, Pt[]> | null | undefined;

function load() {
  if (grid !== undefined) return grid;
  try {
    const file = path.join(__dirname, '..', '..', 'data', 'nz-postcodes.json');
    const { points } = JSON.parse(fs.readFileSync(file, 'utf8')) as { points: Pt[] };
    grid = new Map();
    for (const p of points) {
      const k = `${Math.floor(p[0] / CELL)}:${Math.floor(p[1] / CELL)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
    }
  } catch (e: any) {
    console.error('[postcodes] no postcode data:', e?.message ?? e);
    grid = null;
  }
  return grid;
}

const metres = (aLat: number, aLon: number, bLat: number, bLon: number) => {
  const x = (bLon - aLon) * Math.cos(((aLat + bLat) / 2) * Math.PI / 180), y = bLat - aLat;
  return Math.sqrt(x * x + y * y) * 111_320;
};

/** The likely postcode at a point, or null when the places nearby disagree or there are none within 3 km. */
export function postcodeAt(lat: number | null | undefined, lon: number | null | undefined): string | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const g = load();
  if (!g) return null;
  const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
  const near: { d: number; c: string }[] = [];
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    for (const p of g.get(`${i}:${j}`) ?? []) {
      const d = metres(lat, lon, p[0], p[1]);
      if (d <= 3000) near.push({ d, c: p[2] });
    }
  }
  if (!near.length) return null;
  near.sort((a, b) => a.d - b.d);
  const votes = new Map<string, number>();
  for (const n of near.slice(0, 7)) votes.set(n.c, (votes.get(n.c) ?? 0) + 1 / Math.max(n.d, 50));
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((t, [, v]) => t + v, 0);
  return ranked[0][1] / total >= 0.6 ? ranked[0][0] : null;
}
