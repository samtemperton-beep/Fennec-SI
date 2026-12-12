'use client'

import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { H2, SUB, nzd, niceDate } from './shared'

// National price figures from free public data, shown on Deals → Groceries and
// Fuel so search results have something solid to compare against:
//  - MBIE weekly fuel monitoring (national average board price), CC BY 3.0 NZ via Figure.NZ
//  - Stats NZ Food Price Index weighted average prices, CC BY 4.0

export interface Prices {
  fuel: { week_ending: string; prices: Partial<Record<'91' | '95' | 'diesel', number>>; previous: Partial<Record<'91' | '95' | 'diesel', number>> } | null
  food: { period: string; items: { name: string; price: number; year_ago: number | null }[] } | null
}

export function usePrices() {
  const [prices, setPrices] = useState<Prices | null>(null)
  useEffect(() => { api.dealPrices().then(p => setPrices(p as Prices), () => setPrices({ fuel: null, food: null })) }, [])
  return prices
}

// Things people list that Stats NZ prices under another name, or doesn't price at all.
const ALIAS: Record<string, string | null> = {
  mince: 'beef - mince', 'beef mince': 'beef - mince', chicken: 'chicken breast', steak: 'beef steak - blade', cereal: 'breakfast biscuits', weetbix: 'breakfast biscuits',
  pasta: null, 'toilet paper': null, nappies: null, 'laundry powder': null, 'dog food': null, 'cat food': null, detergent: null,
}

/** The Stats NZ item that best fits something on someone's list ("milk" → "Milk - standard homogenised, 2 litres"), or null. */
export function matchItem(staple: string, items: { name: string; price: number; year_ago: number | null }[]) {
  const key = staple.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (key in ALIAS) { const a = ALIAS[key]; return a ? items.find(i => i.name.toLowerCase().startsWith(a)) ?? null : null }
  const words = key.split(' ').filter(w => w.length >= 3)
  if (!words.length) return null
  let best: { item: (typeof items)[number]; score: number } | null = null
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

const monthName = (p: string) => new Date(`${p.replace('.', '-')}-15T12:00:00Z`).toLocaleDateString('en-NZ', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function FuelBenchmark({ prices, fuelType }: { prices: Prices | null; fuelType: '91' | '95' | '98' | 'diesel' }) {
  const f = prices?.fuel
  const key = fuelType === '98' ? '95' : fuelType
  const now = f?.prices[key], before = f?.previous[key]
  if (!f || !now) return null
  const change = before ? now - before : null
  return (
    <div className="card" style={{ padding: 16, marginBottom: 20, display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
      <div>
        <p style={{ ...SUB, fontSize: 11 }}>NZ average {fuelType === 'diesel' ? 'diesel' : `${key} petrol`}{fuelType === '98' ? ' (95; MBIE has no 98)' : ''}</p>
        <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>${now.toFixed(2)}<span style={{ fontSize: 12, color: 'var(--text2)', fontWeight: 400 }}>/L</span></p>
      </div>
      {change !== null && Math.abs(change) >= 0.005 && (
        <p style={{ fontSize: 12, color: change > 0 ? '#b77f00' : 'var(--green)' }}>{change > 0 ? '▲' : '▼'} {Math.abs(change * 100).toFixed(1)}c on the week before</p>
      )}
      <p style={{ ...SUB, fontSize: 11, flex: 1, minWidth: 220 }}>
        Week ending {niceDate(f.week_ending)}. A station well under this is a good price; Fennec ignores search results far from it, which are usually out of date.
        Source: MBIE weekly fuel price monitoring (via Figure.NZ, CC BY 3.0 NZ).
      </p>
    </div>
  )
}

export function FoodBenchmark({ prices, staples }: { prices: Prices | null; staples: string[] }) {
  const food = prices?.food
  if (!food || !staples.length) return null
  const rows = staples.map(s => ({ staple: s, item: matchItem(s, food.items) })).filter(r => r.item)
  if (!rows.length) return null
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <p style={H2}>What your list usually costs</p>
      <p style={SUB}>NZ average supermarket prices for {monthName(food.period)}, to compare specials against.</p>
      <div style={{ marginTop: 10 }}>
        {rows.map(({ staple, item }, i) => {
          const yr = item!.year_ago ? (item!.price - item!.year_ago) / item!.year_ago : null
          return (
            <div key={staple} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: i ? '1px solid var(--border)' : 'none', fontSize: 13, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span style={{ width: 130, fontWeight: 600 }}>{staple}</span>
              <span style={{ fontFamily: 'DM Mono, monospace', width: 70 }}>{nzd(item!.price, true)}</span>
              <span style={{ ...SUB, flex: 1, minWidth: 160 }}>{item!.name}{yr !== null && Math.abs(yr) >= 0.02 ? ` · ${yr > 0 ? 'up' : 'down'} ${Math.round(Math.abs(yr) * 100)}% on a year ago` : ''}</span>
            </div>
          )
        })}
      </div>
      <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Source: Stats NZ Food Price Index, weighted average prices (CC BY 4.0). Averages across NZ supermarkets; your store’s everyday price may differ.</p>
    </div>
  )
}
