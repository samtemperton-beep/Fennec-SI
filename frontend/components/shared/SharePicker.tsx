'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { createClient } from '@/lib/supabase'
import { SUB, LABEL, BTN, inp } from '@/components/deals/shared'

// Choosing shares and funds: a search, plus one-tap picks from your watchlist
// and your own shares. Used by Mirror portfolios and Leagues.

export type Holding = { symbol: string; weight: number }
type Pick = { symbol: string; name?: string }

export const CHIP: React.CSSProperties = { ...BTN, background: 'var(--surface2)', border: '1px solid var(--border)', padding: '4px 9px', fontSize: 12 }
// Fennec prices US, NZX and ASX listings, so other exchanges are left out of search results.
const SUPPORTED = /^[A-Z0-9][A-Z0-9\-]{0,11}(\.(NZ|AX))?$/
// US share classes are written BRK.B by brokers but BRK-B by Yahoo.
const symbolOf = (ticker: string, market?: string | null) =>
  /^[A-Z]{1,6}\.[A-C]$/i.test(ticker) ? ticker.toUpperCase().replace('.', '-') :
  /\.[A-Z]{1,3}$/i.test(ticker) ? ticker.toUpperCase() : `${ticker.toUpperCase()}${market === 'NZX' ? '.NZ' : market === 'ASX' ? '.AX' : ''}`

/** Weights that add up to exactly 100, one decimal place. */
export function even(symbols: string[]): Holding[] {
  if (!symbols.length) return []
  const each = Math.floor(1000 / symbols.length) / 10
  const first = Math.round((100 - each * (symbols.length - 1)) * 10) / 10
  return symbols.map((symbol, i) => ({ symbol, weight: i === 0 ? first : each }))
}

const SHOWN = 16

/** `room`: how many more can be added. `allow`: leave out shares that can't be picked here. `single`: choosing just one. */
export function SharePicker({ chosen, room, onAdd, onAddMany, allow, single = false, fullMessage, takenLabel = 'Added' }: {
  chosen: string[]; room: number; onAdd: (symbol: string) => void; onAddMany?: (symbols: string[]) => void
  allow?: (symbol: string) => boolean; single?: boolean; fullMessage?: string; takenLabel?: string
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ ticker: string; name: string; exchange: string }[]>([])
  const [searching, setSearching] = useState(false)
  const [watch, setWatch] = useState<Pick[]>([])
  const [mine, setMine] = useState<Pick[]>([])
  const [showAll, setShowAll] = useState<Record<string, boolean>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const sb = createClient()
    sb.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id
      if (!uid) return
      const [w, h] = await Promise.all([
        sb.from('watchlist').select('ticker, market, name').eq('user_id', uid),
        sb.from('holdings').select('ticker, market, shares').eq('user_id', uid),
      ])
      const uniq = (rows: Pick[]) => rows.filter((r, i) => rows.findIndex(x => x.symbol === r.symbol) === i)
      setWatch(uniq((w.data ?? []).map((r: any) => ({ symbol: symbolOf(r.ticker, r.market), name: r.name ?? undefined }))))
      setMine(uniq((h.data ?? []).filter((r: any) => Number(r.shares) > 0).map((r: any) => ({ symbol: symbolOf(r.ticker, r.market) }))))
    })
  }, [])

  const has = (s: string) => chosen.includes(s)
  const ok = (s: string) => SUPPORTED.test(s) && (!allow || allow(s))

  function add(symbol: string) {
    if (has(symbol)) return
    if (room <= 0) { toast.error(fullMessage ?? 'That’s as many as you can add'); return }
    onAdd(symbol)
  }
  function search(q: string) {
    setQuery(q)
    if (timer.current) clearTimeout(timer.current)
    if (q.trim().length < 2) { setResults([]); setSearching(false); return }
    setSearching(true)
    timer.current = setTimeout(async () => {
      const usable = (r: { ticker: string; name: string; exchange: string }[]) => r.filter(x => ok(symbolOf(x.ticker)))
      try {
        let found = usable(await api.searchStocks(q.trim()))
        // The search wants whole names ("fisher paykel" finds nothing), so try the first word too.
        const first = q.trim().split(/\s+/)[0]
        if (!found.length && first.length >= 2 && first !== q.trim()) found = usable(await api.searchStocks(first))
        setResults(found)
      } catch { setResults([]) }
      setSearching(false)
    }, 300)
  }

  const quick = (title: string, all: Pick[]) => {
    const picks = allow ? all.filter(p => ok(p.symbol)) : all
    if (!picks.length) return null
    const open = showAll[title] || picks.length <= SHOWN
    const shown = open ? picks : picks.slice(0, SHOWN)
    const toAdd = picks.map(p => p.symbol).filter(s => !has(s))
    return (
      <div style={{ marginTop: 12 }}>
        <p style={{ ...LABEL, marginBottom: 6 }}>{title}</p>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {shown.map(p => (
            <button key={p.symbol} style={{ ...CHIP, opacity: has(p.symbol) ? 0.45 : 1 }} disabled={has(p.symbol)} onClick={() => add(p.symbol)}
              title={p.name} aria-label={has(p.symbol) ? `${p.symbol} ${takenLabel.toLowerCase()}` : `${single ? 'Choose' : 'Add'} ${p.symbol}`}>
              {has(p.symbol) ? '✓' : <IconPlus size={11} />} {p.symbol}
            </button>
          ))}
          {!open && <button style={{ ...BTN, fontSize: 12 }} onClick={() => setShowAll({ ...showAll, [title]: true })}>Show all {picks.length}</button>}
          {onAddMany && toAdd.length > 0 && room > 0 && (
            <button style={{ ...BTN, fontSize: 12 }} onClick={() => onAddMany(toAdd.slice(0, room))}>
              {toAdd.length <= room ? 'Add all' : `Add the first ${room}`}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div>
      <div style={{ position: 'relative', maxWidth: 420 }}>
        <span style={LABEL}>Search shares and funds</span>
        <div style={{ position: 'relative', marginTop: 5 }}>
          <IconSearch size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text2)' }} />
          <input value={query} onChange={e => search(e.target.value)} placeholder="Name or code, e.g. Fisher & Paykel or VOO" style={{ ...inp, paddingLeft: 30 }} aria-label="Search shares and funds" />
        </div>
        {query.trim().length >= 2 && (
          <div role="listbox" style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, marginTop: 4, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, boxShadow: 'var(--sh)', overflow: 'hidden' }}>
            {!results.length && <p style={{ ...SUB, padding: '9px 12px' }}>{searching ? 'Searching…' : allow ? 'Nothing found that can be picked here. Try the code, e.g. FPH.' : 'No US, NZX or ASX shares or funds found. Try the code, e.g. FPH.'}</p>}
            {results.map(r => {
              const s = symbolOf(r.ticker)
              return (
                <button key={r.ticker} role="option" aria-selected={has(s)} onClick={() => { add(s); setQuery(''); setResults([]) }}
                  style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 10, padding: '8px 12px', background: 'transparent', border: 'none', borderBottom: '1px solid var(--border)', cursor: 'pointer', color: 'var(--text)', textAlign: 'left', fontSize: 13 }}>
                  <span><b>{s}</b> <span style={{ color: 'var(--text2)' }}>{r.name}</span></span>
                  <span style={{ ...SUB, whiteSpace: 'nowrap' }}>{has(s) ? takenLabel : r.exchange}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      {quick('From your watchlist', watch)}
      {quick('Your shares', mine)}
    </div>
  )
}
