'use client'

import { useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconSearch, IconTargetArrow } from '@tabler/icons-react'
import { api, type ProductSearchResult } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate, nzDay } from './shared'

// Deals → Shopping: look up one kind of product ("air fryer") across NZ stores.
// Results are kept as deals with `item` set to what was searched for. The usual
// price and the tip are only shown until the page is left.

const IDEAS = ['55 inch TV', 'Air fryer', '2TB external hard drive', 'Cordless vacuum', 'Two-person tent']

interface Found { item: string | null; price: number | null; store: string | null; status: string; found_at: string }

export function ProductSearch<D extends Found>({ found, onDone, onClear, grid }: {
  found: D[]; onDone: () => Promise<void>; onClear: (item: string) => void; grid: (deals: D[]) => React.ReactNode
}) {
  const [what, setWhat] = useState('')
  const [max, setMax] = useState('')
  const [condition, setCondition] = useState<'new' | 'used' | 'either'>('new')
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState<Record<string, ProductSearchResult>>({})

  async function go() {
    const q = what.trim()
    if (q.length < 2) { toast.error('Type what you’re looking for, e.g. air fryer'); return }
    const limit = max.trim() ? Number(max.replace(/[$,\s]/g, '')) : null
    if (limit !== null && !(limit > 0)) { toast.error('The most to spend should be a number, or leave it blank'); return }
    setBusy(true)
    try {
      const r = await api.searchProduct({ what: q, max_price: limit, condition })
      setNotes(n => ({ ...n, [r.item.toLowerCase()]: r }))
      if (r.found) { toast.success(`Found ${r.found} price${r.found === 1 ? '' : 's'}`); setWhat('') }
      else toast.error('No current prices found. Try different words or a higher limit.')
      await onDone()
    } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }

  // One group per thing searched for, the latest search first.
  const groups = new Map<string, D[]>()
  for (const d of [...found].sort((a, b) => b.found_at.localeCompare(a.found_at))) {
    const k = d.item!.toLowerCase()
    groups.set(k, [...(groups.get(k) ?? []), d])
  }

  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <p style={H2}>Find a product</p>
      <p style={{ ...SUB, marginTop: 4 }}>Compare prices at NZ stores for one kind of thing. A size or must-have gives better matches.</p>
      <form onSubmit={e => { e.preventDefault(); if (!busy) go() }} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 220px' }}><span style={LABEL}>Looking for</span>
          <input value={what} maxLength={80} onChange={e => setWhat(e.target.value)} placeholder="e.g. air fryer, 5 litres or bigger" style={inp} /></label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, width: 130 }}><span style={LABEL}>Most to spend</span>
          <input value={max} inputMode="decimal" maxLength={10} onChange={e => setMax(e.target.value)} placeholder="Any" style={inp} /></label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, width: 130 }}><span style={LABEL}>Condition</span>
          <select value={condition} onChange={e => setCondition(e.target.value as typeof condition)} style={inp}>
            <option value="new">New</option><option value="used">Second-hand</option><option value="either">Either</option>
          </select></label>
        <button type="submit" disabled={busy} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}>
          {busy ? <><LoadingSpinner size={13} /> Searching… (about a minute)</> : <><IconSearch size={14} /> Find prices</>}
        </button>
      </form>
      {!groups.size && !busy && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 10 }}>
          {IDEAS.map(i => <button key={i} type="button" onClick={() => setWhat(i)} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 999, border: '1px dashed var(--border)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' }}>{i}</button>)}
        </div>
      )}

      {[...groups.entries()].map(([k, all]) => {
        const ds = [...all].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))
        const note = notes[k], name = all[0].item!
        return (
          <section key={k} style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
              <div>
                <p style={H2}>{name}</p>
                <p style={SUB}>{[ds[0].price !== null ? `From ${nzd(ds[0].price, true)}${ds[0].store ? ` at ${ds[0].store}` : ''}` : null, note?.typical_price ? `usually about ${nzd(note.typical_price)}` : null, `searched ${niceDate(nzDay(all[0].found_at))}`].filter(Boolean).join(' · ')}</p>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <Link href={`/app/finance/deals?add=${encodeURIComponent(name)}`} style={{ ...BTN, textDecoration: 'none' }}><IconTargetArrow size={12} /> Track the price</Link>
                {ds.some(d => d.status === 'new') && <button onClick={() => onClear(name)} style={{ ...BTN, color: 'var(--text2)' }}>Clear</button>}
              </div>
            </div>
            {note?.tip && <p style={{ fontSize: 13, marginBottom: 10 }}>{note.tip}</p>}
            {grid(ds)}
          </section>
        )
      })}
      {groups.size > 0 && <p style={{ ...SUB, fontSize: 11, marginTop: 12 }}>Cheapest first. Models differ, so compare size and features as well as price, and check the price with the store.</p>}
    </div>
  )
}
