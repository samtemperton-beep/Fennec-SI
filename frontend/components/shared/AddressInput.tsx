'use client'

import { useEffect, useRef, useState } from 'react'
import { api, type AddressParts } from '@/lib/api'

// A text box that suggests NZ addresses (or suburbs and towns) as you type,
// from LINZ's official lists (or Google, if the server has a key). Picking one
// calls onPick with its parts; typing freely still works as a normal box.

export function AddressInput({ value, onChange, onPick, kind = 'address', placeholder, style, maxLength = 200, id, ariaLabel }: {
  value: string; onChange: (v: string) => void; onPick: (p: AddressParts) => void
  kind?: 'address' | 'suburb'; placeholder?: string; style?: React.CSSProperties; maxLength?: number; id?: string; ariaLabel?: string
}) {
  const [items, setItems] = useState<{ id: string; label: string; parts: AddressParts | null }[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const typed = useRef(false)   // only suggest after the person types, not when a saved value loads
  const seq = useRef(0)
  const session = useRef('')
  const listId = useRef(`addr-${Math.random().toString(36).slice(2, 9)}`).current

  useEffect(() => {
    if (!typed.current) return
    const q = value.trim()
    // An address needs a street number before there's anything to suggest.
    if (q.length < (kind === 'suburb' ? 2 : 4) || (kind === 'address' && !/\d/.test(q))) { setItems([]); setOpen(false); return }
    if (!session.current) session.current = crypto.randomUUID()
    const n = ++seq.current
    setLoading(true)
    const t = setTimeout(() => {
      api.addressSuggest(q, kind, session.current)
        .then(r => { if (n === seq.current) { setItems(r.suggestions); setOpen(r.suggestions.length > 0); setActive(-1) } })
        .catch(() => { if (n === seq.current) { setItems([]); setOpen(false) } })
        .finally(() => { if (n === seq.current) setLoading(false) })
    }, 350)
    return () => clearTimeout(t)
  }, [value, kind])

  async function pick(i: number) {
    const s = items[i]
    if (!s) return
    setOpen(false); typed.current = false
    try {
      const parts = s.parts ?? await api.addressDetails(s.id, session.current)
      onPick(parts)
    } catch { onChange(s.label) }
    session.current = '' // one lookup session per address chosen
  }

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <input id={id} value={value} maxLength={maxLength} placeholder={placeholder} autoComplete="off" aria-label={ariaLabel}
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        onChange={e => { typed.current = true; onChange(e.target.value) }}
        onKeyDown={e => {
          if (!open) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(items.length - 1, a + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
          else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active) }
          else if (e.key === 'Escape') setOpen(false)
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onFocus={() => { if (items.length && typed.current) setOpen(true) }}
        style={style} />
      {loading && typed.current && <span aria-hidden style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 10, color: 'var(--text2)' }}>…</span>}
      {open && (
        <ul id={listId} role="listbox" style={{
          position: 'absolute', zIndex: 40, left: 0, right: 0, top: 'calc(100% + 4px)', margin: 0, padding: 4, listStyle: 'none',
          background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 6px 20px rgba(0,0,0,0.12)', maxHeight: 260, overflowY: 'auto',
        }}>
          {items.map((s, i) => (
            <li key={s.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(i) }} onMouseEnter={() => setActive(i)}
              style={{ padding: '7px 9px', borderRadius: 6, fontSize: 13, cursor: 'pointer', background: i === active ? 'var(--bg2, rgba(0,0,0,0.05))' : 'transparent' }}>
              {s.label}
            </li>
          ))}
          <li aria-hidden style={{ padding: '4px 9px', fontSize: 10, color: 'var(--text2)' }}>{items.some(s => s.id.startsWith('g:')) ? 'Powered by Google' : 'Addresses from LINZ (CC BY 4.0); postcodes estimated from © OpenStreetMap contributors, so please check'}</li>
        </ul>
      )}
    </div>
  )
}

/** "12 Smith Street\nPonsonby\nAuckland 1011", for address boxes that take several lines. */
export const addressLines = (a: AddressParts) =>
  [a.street ?? a.full.split(',')[0], a.suburb && a.suburb !== a.town ? a.suburb : null, [a.town, a.postcode].filter(Boolean).join(' ') || null].filter(Boolean).join('\n')

/** A search box above a free-text address: picking a suggestion fills the address in, then clears. */
export function AddressFinder({ onPick, style }: { onPick: (lines: string, parts: AddressParts) => void; style?: React.CSSProperties }) {
  const [q, setQ] = useState('')
  return <AddressInput value={q} onChange={setQ} onPick={a => { onPick(addressLines(a), a); setQ('') }} placeholder="Find an address (start with the number)" ariaLabel="Find an address" style={style} />
}
