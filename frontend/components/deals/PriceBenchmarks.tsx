'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { IconMapPin, IconTrash } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate, logSaving } from './shared'

// National price figures from free public data, shown on Deals → Groceries and
// Fuel so search results have something solid to compare against:
//  - MBIE weekly fuel monitoring (national average board price), CC BY 3.0 NZ via Figure.NZ
//  - Stats NZ Food Price Index weighted average prices, CC BY 4.0
//  - OpenStreetMap fuel stations and supermarkets near you (ODbL)
//  - Fuel prices Fennec users saw nearby in the last 3 days

type FuelKey = '91' | '95' | 'diesel'
type FuelPrices = Partial<Record<FuelKey, number>>
export interface FoodItem { name: string; price: number; year_ago: number | null; usual?: number | null; history?: number[] }
export interface Place { id: string; name: string | null; brand: string | null; street: string | null; suburb: string | null; km?: number }
export interface FuelReport { id: string; station: string; fuel_type: '91' | '95' | '98' | 'diesel'; price: number; reported_at: string; km: number; mine: boolean; by?: string | null }
export interface Prices {
  fuel: { week_ending: string; prices: FuelPrices; previous: FuelPrices; history?: { week: string; prices: FuelPrices }[] } | null
  food: { period: string; items: FoodItem[] } | null
  places?: { label: string; fuel: Place[]; supermarkets: Place[] } | null
  reports?: FuelReport[]
}

export function usePrices() {
  const [prices, setPrices] = useState<Prices | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => { api.dealPrices().then(p => setPrices(p as Prices), () => setPrices({ fuel: null, food: null })) }, [n])
  return { prices, reload: () => setN(x => x + 1) }
}

// Things people list that Stats NZ prices under another name, or doesn't price at all.
const ALIAS: Record<string, string | null> = {
  mince: 'beef - mince', 'beef mince': 'beef - mince', chicken: 'chicken breast', steak: 'beef steak - blade', cereal: 'breakfast biscuits', weetbix: 'breakfast biscuits',
  pasta: null, 'toilet paper': null, nappies: null, 'laundry powder': null, 'dog food': null, 'cat food': null, detergent: null,
}

/** The Stats NZ item that best fits something on someone's list ("milk" → "Milk - standard homogenised, 2 litres"), or null.
 *  A copy runs on the server (backend/src/services/foodMatch.ts); keep the two in step. */
export function matchItem(staple: string, items: FoodItem[]) {
  const key = staple.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (key in ALIAS) { const a = ALIAS[key]; return a ? items.find(i => i.name.toLowerCase().startsWith(a)) ?? null : null }
  const words = key.split(' ').filter(w => w.length >= 3)
  if (!words.length) return null
  let best: { item: FoodItem; score: number } | null = null
  for (const item of items) {
    const name = item.name.toLowerCase()
    if (/takeaway|hot |each$|poured|sauce|bars?,|powder/.test(name)) continue // prepared food and look-alikes
    const head = name.split(/[,-]/)[0].trim()
    let score = 0, inHead = false
    for (const w of words) {
      const stem = w.replace(/(es|s)$/, '')
      if (head === stem || head === w) { score += 4; inHead = true }
      else if (head.startsWith(stem)) { score += 3; inHead = true }
      else if (new RegExp(`\\b${stem}`).test(head)) { score += 2; inHead = true }
      else if (new RegExp(`\\b${stem}`).test(name)) score += 1
    }
    if (!inHead) continue // the item must be the thing itself, not something with it in
    if (/standard|white|dozen|regular|mild/.test(name)) score += 0.5 // the everyday version
    if (!best || score > best.score) best = { item, score }
  }
  return best?.item ?? null
}

/** Cheaper or dearer than its average over the 12 months before (8% either way). Same rule as the server. */
export function priceSignal(item: FoodItem): 'cheaper' | 'dearer' | null {
  if (!item.usual) return null
  if (item.price <= item.usual * 0.92) return 'cheaper'
  if (item.price >= item.usual * 1.08) return 'dearer'
  return null
}

const monthName = (p: string) => new Date(`${p.replace('.', '-')}-15T12:00:00Z`).toLocaleDateString('en-NZ', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const placeLabel = (p: Place) => `${p.brand ?? p.name ?? 'Station'}${p.street ? `, ${p.street}` : ''}`
const ago = (iso: string) => {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3600_000)
  return h < 1 ? 'just now' : h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}
const OSM = <><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>© OpenStreetMap contributors</a>; suburbs from LINZ (CC BY 4.0)</>

/** A small line of weekly prices, with each week's price on hover. One series, so no legend. */
function Trend({ points }: { points: { label: string; value: number }[] }) {
  const [hover, setHover] = useState<number | null>(null)
  if (points.length < 3) return null
  const W = 220, H = 56, P = 6
  const vals = points.map(p => p.value)
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 0.01
  const x = (i: number) => P + (i * (W - 2 * P)) / (points.length - 1)
  const y = (v: number) => H - P - ((v - lo) / span) * (H - 2 * P)
  const h = hover !== null ? points[hover] : null
  return (
    <div style={{ position: 'relative' }}>
      <svg width={W} height={H} role="img" aria-label={`Weekly NZ average from ${points[0].label} to ${points[points.length - 1].label}: ${vals.map(v => `$${v.toFixed(2)}`).join(', ')}`}
        onMouseLeave={() => setHover(null)} style={{ display: 'block', overflow: 'visible' }}>
        <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--accent2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={P / 2} y2={H - P / 2} stroke="var(--border)" strokeWidth={1} />}
        <circle cx={x(points.length - 1)} cy={y(vals[vals.length - 1])} r={4} fill="var(--accent2)" stroke="var(--surface)" strokeWidth={2} />
        {hover !== null && <circle cx={x(hover)} cy={y(vals[hover])} r={4} fill="var(--accent2)" stroke="var(--surface)" strokeWidth={2} />}
        {points.map((_, i) => (
          <rect key={i} x={x(i) - (W - 2 * P) / (points.length - 1) / 2} y={0} width={(W - 2 * P) / (points.length - 1)} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      <p style={{ ...SUB, fontSize: 10, display: 'flex', justifyContent: 'space-between', width: W }}>
        {h ? <span style={{ width: '100%', textAlign: 'center', color: 'var(--text)' }}>Week ending {h.label}: <b>${h.value.toFixed(3)}</b></span>
          : <><span>{points[0].label}</span><span>{points.length} weeks</span><span>{points[points.length - 1].label}</span></>}
      </p>
    </div>
  )
}

export function FuelBenchmark({ prices, fuelType }: { prices: Prices | null; fuelType: '91' | '95' | '98' | 'diesel' }) {
  const f = prices?.fuel
  const key: FuelKey = fuelType === '98' ? '95' : fuelType
  const now = f?.prices[key], before = f?.previous[key]
  if (!f || !now) return null
  const change = before ? now - before : null
  const points = (f.history ?? []).filter(h => h.prices[key]).map(h => ({ label: niceDate(h.week), value: h.prices[key]! }))
  const first = points[0]?.value
  return (
    <div className="card" style={{ padding: 16, marginBottom: 20, display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
      <div>
        <p style={{ ...SUB, fontSize: 11 }}>NZ average {fuelType === 'diesel' ? 'diesel' : `${key} petrol`}{fuelType === '98' ? ' (95; MBIE has no 98)' : ''}</p>
        <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>${now.toFixed(2)}<span style={{ fontSize: 12, color: 'var(--text2)', fontWeight: 400 }}>/L</span></p>
        {change !== null && Math.abs(change) >= 0.005 && (
          <p style={{ fontSize: 12, color: change > 0 ? '#b77f00' : 'var(--green)' }}>{change > 0 ? '▲' : '▼'} {Math.abs(change * 100).toFixed(1)}c on the week before</p>
        )}
        {first && points.length >= 3 && Math.abs(now - first) >= 0.01 && (
          <p style={{ ...SUB, fontSize: 11 }}>{now > first ? 'Up' : 'Down'} {Math.abs((now - first) * 100).toFixed(0)}c over {points.length} weeks</p>
        )}
      </div>
      <Trend points={points} />
      <p style={{ ...SUB, fontSize: 11, flex: 1, minWidth: 220 }}>
        Week ending {niceDate(f.week_ending)}. MBIE publishes these a few weeks behind, so it’s the general direction, not today’s price.
        A station well under this is a good price; Fennec ignores search results far from it, which are usually out of date.
        Source: MBIE weekly fuel price monitoring (via Figure.NZ, CC BY 3.0 NZ).
      </p>
    </div>
  )
}

const SIGNAL = {
  cheaper: { text: 'cheaper than usual', color: 'var(--green)' },
  dearer: { text: 'dearer than usual', color: '#b77f00' },
}

export function FoodBenchmark({ prices, staples }: { prices: Prices | null; staples: string[] }) {
  const food = prices?.food
  if (!food) return null
  const rows = staples.map(s => ({ staple: s, item: matchItem(s, food.items) })).filter((r): r is { staple: string; item: FoodItem } => !!r.item)
  // Across everything Stats NZ prices: the biggest moves against the year before.
  const moves = food.items.filter(i => i.usual && !/takeaway|hot |poured/i.test(i.name))
    .map(i => ({ i, d: (i.price - i.usual!) / i.usual! })).sort((a, b) => a.d - b.d)
  const down = moves.filter(m => m.d <= -0.08).slice(0, 4), up = moves.filter(m => m.d >= 0.08).slice(-4).reverse()
  if (!rows.length && !down.length && !up.length) return null
  const pct = (d: number) => `${Math.round(Math.abs(d) * 100)}%`
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      {rows.length > 0 && <>
        <p style={H2}>What your list usually costs</p>
        <p style={SUB}>NZ average supermarket prices for {monthName(food.period)}, to compare specials against. “Cheaper than usual” means below its average over the year before: a good one to stock up on when it’s on special.</p>
        <div style={{ marginTop: 10 }}>
          {rows.map(({ staple, item }, i) => {
            const yr = item.year_ago ? (item.price - item.year_ago) / item.year_ago : null
            const sig = priceSignal(item)
            return (
              <div key={staple} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: i ? '1px solid var(--border)' : 'none', fontSize: 13, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span style={{ width: 130, fontWeight: 600 }}>{staple}</span>
                <span style={{ fontFamily: 'DM Mono, monospace', width: 70 }}>{nzd(item.price, true)}</span>
                <span style={{ ...SUB, flex: 1, minWidth: 160 }}>
                  {item.name}{yr !== null && Math.abs(yr) >= 0.02 ? ` · ${yr > 0 ? 'up' : 'down'} ${pct(yr)} on a year ago` : ''}
                  {sig && <> · <b style={{ color: SIGNAL[sig].color }}>{sig === 'cheaper' ? '▼' : '▲'} {SIGNAL[sig].text}</b> (usually {nzd(item.usual!, true)})</>}
                </span>
              </div>
            )
          })}
        </div>
      </>}
      {(down.length > 0 || up.length > 0) && (
        <div style={{ marginTop: rows.length ? 16 : 0 }}>
          <p style={{ ...H2, fontSize: 14 }}>Biggest price moves across NZ</p>
          <p style={SUB}>{monthName(food.period)} against each item’s average over the year before.</p>
          <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 14, marginTop: 8 }}>
            {[{ t: 'Cheaper than usual', l: down }, { t: 'Dearer than usual', l: up }].filter(g => g.l.length).map(g => (
              <div key={g.t}>
                <p style={LABEL}>{g.t}</p>
                {g.l.map(({ i, d }) => (
                  <p key={i.name} style={{ fontSize: 12, padding: '4px 0', display: 'flex', gap: 8 }}>
                    <span style={{ flex: 1 }}>{i.name}</span>
                    <span style={{ fontFamily: 'DM Mono, monospace' }}>{nzd(i.price, true)}</span>
                    <span style={{ width: 52, textAlign: 'right', fontWeight: 700, color: d < 0 ? 'var(--green)' : '#b77f00' }}>{d < 0 ? '▼' : '▲'} {pct(d)}</span>
                  </p>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Source: Stats NZ Food Price Index, weighted average prices (CC BY 4.0). Averages across NZ supermarkets; your store’s everyday price may differ.</p>
    </div>
  )
}

/** Supermarkets near you, from OpenStreetMap. */
export function NearbySupermarkets({ prices }: { prices: Prices | null }) {
  const s = prices?.places?.supermarkets ?? []
  if (!s.length) return null
  return (
    <p style={{ ...SUB, fontSize: 12, marginBottom: 20 }}>
      <IconMapPin size={12} style={{ verticalAlign: -1 }} /> <b>Supermarkets near {prices!.places!.label}:</b>{' '}
      {s.slice(0, 10).map(p => `${placeLabel(p)}${p.km !== undefined ? ` (${p.km} km)` : ''}`).join(' · ')}. <span style={{ fontSize: 10 }}>{OSM}</span>
    </p>
  )
}

/** Fuel stations near you, from OpenStreetMap. */
export function NearbyStations({ prices }: { prices: Prices | null }) {
  const s = prices?.places?.fuel ?? []
  if (!s.length) return null
  return (
    <p style={{ ...SUB, fontSize: 12, marginBottom: 20 }}>
      <IconMapPin size={12} style={{ verticalAlign: -1 }} /> <b>Stations near {prices!.places!.label}:</b>{' '}
      {s.slice(0, 10).map(p => `${placeLabel(p)}${p.km !== undefined ? ` (${p.km} km)` : ''}`).join(' · ')}. <span style={{ fontSize: 10 }}>{OSM}</span>
    </p>
  )
}

/** Prices Fennec users saw near you, and a form to add one. */
export function FuelReports({ prices, fuelType, areaAverage, onChange }: {
  prices: Prices | null; fuelType: '91' | '95' | '98' | 'diesel'; areaAverage: number | null; onChange: () => void
}) {
  const stations = prices?.places?.fuel ?? []
  const reports = prices?.reports ?? []
  const [open, setOpen] = useState(false)
  const [placeId, setPlaceId] = useState('')
  const [station, setStation] = useState('')
  const [type, setType] = useState(fuelType)
  const [price, setPrice] = useState('')
  const [litres, setLitres] = useState('')
  const [showName, setShowName] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => setType(fuelType), [fuelType])
  if (!prices) return null
  const national = prices.fuel?.prices[type === '98' ? '95' : type] ?? null
  // What a saving is measured against: the typical price near you from the last search, else the NZ average.
  const ref = areaAverage ?? national

  async function send() {
    const pr = Number(price)
    const name = placeId ? placeLabel(stations.find(s => s.id === placeId)!) : station.trim()
    setBusy(true)
    try {
      const r = await api.reportFuel({ place_id: placeId || null, station: name, fuel_type: type, price: pr, show_name: showName })
      toast.success(`Thanks! ${r.station} at ${r.price.toFixed(2)} is shared with Fennec users nearby. +5 points`)
      const l = Number(litres)
      if (l > 0 && ref && ref > pr) await logSaving('fuel', (ref - pr) * l, `${l} L at ${r.station}, $${pr.toFixed(2)}/L`, true)
      setPrice(''); setLitres(''); setOpen(false); onChange()
    } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }
  async function remove(id: string) {
    try { await api.deleteFuelReport(id); onChange() } catch (e: any) { toast.error(e.message) }
  }

  const mineType = reports.filter(r => r.fuel_type === fuelType).sort((a, b) => a.price - b.price)
  const other = reports.filter(r => r.fuel_type !== fuelType)
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <p style={H2}>Seen by Fennec users near you</p>
          <p style={SUB}>Prices people saw in the last 3 days within 10 km. Only the station, price and time are shared, and your username only if you choose. Each one earns you points.</p>
        </div>
        {!open && <button onClick={() => setOpen(true)} style={PRIMARY}>Share a price you saw</button>}
      </div>

      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: 2, minWidth: 200 }}><span style={LABEL}>Station</span>
              {stations.length > 0 ? (
                <select value={placeId} onChange={e => setPlaceId(e.target.value)} style={inp}>
                  <option value="">Not listed (type it below)</option>
                  {stations.map(s => <option key={s.id} value={s.id}>{placeLabel(s)}{s.km !== undefined ? ` (${s.km} km)` : ''}</option>)}
                </select>
              ) : null}
              {!placeId && <input value={station} maxLength={80} onChange={e => setStation(e.target.value)} placeholder="e.g. Gull Hewletts Road" style={inp} />}
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, width: 110 }}><span style={LABEL}>Fuel</span>
              <select value={type} onChange={e => setType(e.target.value as typeof type)} style={inp}>
                {(['91', '95', '98', 'diesel'] as const).map(t => <option key={t} value={t}>{t === 'diesel' ? 'Diesel' : t}</option>)}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, width: 110 }}><span style={LABEL}>$ per litre</span>
              <input type="number" min="1" max="6" step="0.001" value={price} onChange={e => setPrice(e.target.value)} placeholder="2.899" style={inp} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, width: 130 }}><span style={LABEL}>Filled up? Litres</span>
              <input type="number" min="0" max="200" step="0.1" value={litres} onChange={e => setLitres(e.target.value)} placeholder="optional" style={inp} />
            </label>
          </div>
          {Number(litres) > 0 && ref && Number(price) > 0 && (
            <p style={{ ...SUB, fontSize: 11 }}>
              {ref > Number(price)
                ? <>Fennec will add an estimated {nzd((ref - Number(price)) * Number(litres), true)} to your savings: the gap to {areaAverage ? 'the typical price near you' : 'the NZ average'} ({nzd(ref, true)}/L) on {litres} L.</>
                : <>That’s not under {areaAverage ? 'the typical price near you' : 'the NZ average'} ({nzd(ref, true)}/L), so no saving is added.</>}
            </p>
          )}
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={showName} onChange={e => setShowName(e.target.checked)} /> Show my username (counts towards the local leaderboard)
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={send} disabled={busy || !(Number(price) > 0) || (!placeId && station.trim().length < 2)} style={PRIMARY}>Share</button>
            <button onClick={() => setOpen(false)} style={BTN}>Cancel</button>
          </div>
          {stations.length > 0 && <p style={{ ...SUB, fontSize: 10 }}>Station list: {OSM}</p>}
        </div>
      )}

      {reports.length === 0 ? (
        <p style={{ ...SUB, marginTop: 10 }}>Nothing shared nearby yet. Next time you pass a good price, add it here.</p>
      ) : (
        <div style={{ marginTop: 10 }}>
          {[...mineType, ...other].map((r, i) => {
            const n = prices.fuel?.prices[r.fuel_type === '98' ? '95' : r.fuel_type]
            return (
              <div key={r.id} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: i ? '1px solid var(--border)' : 'none', fontSize: 13, alignItems: 'baseline', flexWrap: 'wrap', opacity: r.fuel_type === fuelType ? 1 : 0.7 }}>
                <span style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, width: 64 }}>${r.price.toFixed(2)}</span>
                <span style={{ width: 52, ...SUB }}>{r.fuel_type === 'diesel' ? 'Diesel' : r.fuel_type}</span>
                <span style={{ flex: 1, minWidth: 160 }}>{r.station}<span style={SUB}> · {r.km} km · {ago(r.reported_at)}{r.mine ? ' · yours' : r.by ? ` · ${r.by}` : ''}</span></span>
                {n && r.price <= n - 0.05 && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--green)' }}>▼ {Math.round((n - r.price) * 100)}c under NZ avg</span>}
                {r.mine && <button onClick={() => remove(r.id)} title="Remove your report" aria-label="Remove your report" style={{ ...BTN, padding: '3px 6px', color: 'var(--text2)' }}><IconTrash size={12} /></button>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
