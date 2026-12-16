'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { IconCopy, IconPlus, IconTrash, IconPencil, IconX, IconSearch, IconArrowRight } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { createClient } from '@/lib/supabase'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd } from '@/components/deals/shared'
import { MirrorChart, type ChartSeries } from './MirrorChart'

// Investing → Mirror portfolios: pick shares and funds (search, your watchlist
// or your own shares), give each a %, and see what $10,000 spread that way a
// year ago would be worth now against $10,000 in your own shares. A mirror in
// Finance → Mirrors can start from one, to test it with other changes.
// Worked out in backend/src/services/mirrorPortfolios.ts.

type Holding = { symbol: string; weight: number }
interface Portfolio {
  id: string; name: string; holdings: Holding[]; created_at: string
  points: { date: string; value: number; delta: number }[]; year_pct: number | null; since_pct: number | null; you_since_pct: number | null; missing: string[]
}
interface Data { portfolios: Portfolio[]; you: { year_pct: number; symbols: string[] } | null; stake: number; max: number }
type Pick = { symbol: string; name?: string }

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)']
const CARD: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, boxShadow: 'var(--sh)' }
const CHIP: React.CSSProperties = { ...BTN, background: 'var(--surface2)', border: '1px solid var(--border)', padding: '4px 9px', fontSize: 12 }
const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`
const tone = (n: number) => (n > 0.05 ? 'var(--green)' : n < -0.05 ? 'var(--red)' : 'var(--text2)')
// Fennec prices US, NZX and ASX listings, so other exchanges are left out of search results.
const SUPPORTED = /^[A-Z0-9][A-Z0-9\-]{0,11}(\.(NZ|AX))?$/
// US share classes are written BRK.B by brokers but BRK-B by Yahoo.
const symbolOf = (ticker: string, market?: string | null) =>
  /^[A-Z]{1,6}\.[A-C]$/i.test(ticker) ? ticker.toUpperCase().replace(".", "-") :
  /\.[A-Z]{1,3}$/i.test(ticker) ? ticker.toUpperCase() : `${ticker.toUpperCase()}${market === 'NZX' ? '.NZ' : market === 'ASX' ? '.AX' : ''}`

/** Weights that add up to exactly 100, one decimal place. */
function even(symbols: string[]): Holding[] {
  if (!symbols.length) return []
  const each = Math.floor(1000 / symbols.length) / 10
  const first = Math.round((100 - each * (symbols.length - 1)) * 10) / 10
  return symbols.map((symbol, i) => ({ symbol, weight: i === 0 ? first : each }))
}

export function MirrorPortfolios() {
  const params = useSearchParams()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string | null; name: string; holdings: Holding[] } | null>(null)

  const load = () => api.mirrorPortfolios().then(d => { setData(d as Data); setError(null) }, (e: Error) => setError(e.message))
  useEffect(() => { load() }, [])
  // ?new=1 (the Watchlist button) opens the builder once; drop it so a refresh doesn't open it again.
  useEffect(() => {
    if (!params.get('new')) return
    setEditing({ id: null, name: '', holdings: [] })
    window.history.replaceState(null, '', window.location.pathname)
  }, [params])

  if (error && !data) return <div style={CARD}><p style={H2}>Mirror portfolios</p><p style={{ ...SUB, marginTop: 6 }}>{error}</p></div>
  if (!data) return <LoadingSpinner />

  const { portfolios, you, stake, max } = data
  const full = portfolios.length >= max
  const charted = portfolios.filter(p => p.points.length > 1).slice(0, COLORS.length)
  const series: ChartSeries[] = charted.map((p, i) => ({ id: p.id, name: p.name, color: COLORS[i], points: p.points }))
  const against = you ? 'your shares' : 'keeping it as cash'

  async function remove(p: Portfolio) {
    if (!confirm(`Remove the mirror portfolio “${p.name}”? Mirrors already using it keep their shares.`)) return
    try { await api.removeMirrorPortfolio(p.id); toast.success('Portfolio removed'); load() } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ maxWidth: 620 }}>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }}><IconCopy size={22} /> Mirror portfolios</h1>
          <p style={{ ...SUB, fontSize: 13, marginTop: 4 }}>
            Pick shares and funds from a search, your watchlist or your own shares, and see how {nzd(stake)} spread that way a year ago
            would be doing against {you ? `${nzd(stake)} in your shares` : 'keeping it as cash'}. Then test one in a mirror, alongside other changes. Nothing is bought.
          </p>
        </div>
        {!editing && (
          <button disabled={full} onClick={() => setEditing({ id: null, name: '', holdings: [] })} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: full ? 0.5 : 1 }}>
            <IconPlus size={14} /> New portfolio
          </button>
        )}
      </div>
      {full && !editing && <p style={{ ...SUB, marginTop: -8 }}>You have the most mirror portfolios ({max}). Remove one to make another.</p>}

      {editing && <Builder initial={editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}

      {!portfolios.length && !editing && (
        <div style={CARD}>
          <p style={H2}>Make your first mirror portfolio</p>
          <p style={{ ...SUB, marginTop: 4 }}>For example, the shares on your watchlist, a world index fund, or your shares with one swapped out. You’ll see the last year straight away.</p>
        </div>
      )}

      {series.length > 0 && (
        <div style={CARD}>
          <p style={H2}>{nzd(stake)} a year ago, against {against}</p>
          <p style={{ ...SUB, marginTop: 2, marginBottom: 12 }}>
            How far ahead or behind {against} each portfolio would be.{you ? ' Your shares are the ones you hold today.' : ''}
            {portfolios.length > charted.length ? ` The chart shows your first ${charted.length}.` : ''}
          </p>
          <MirrorChart series={series} baseline={you ? 'Your shares' : 'Cash'} label={`How far ahead or behind ${against} each mirror portfolio would be over the last year`} />
        </div>
      )}

      {portfolios.map((p, i) => {
        const end = p.points[p.points.length - 1]
        const color = i < COLORS.length ? COLORS[i] : 'var(--text2)'
        return (
          <div key={p.id} style={{ ...CARD, borderLeft: `4px solid ${color}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <p style={H2}>{p.name}</p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  {p.holdings.map(h => <span key={h.symbol} style={{ ...CHIP, cursor: 'default' }}>{h.symbol}{p.holdings.length > 1 ? ` ${h.weight}%` : ''}</span>)}
                </div>
              </div>
              {end && p.year_pct != null && (
                <div style={{ textAlign: 'right' }}>
                  <p style={LABEL}>Last 12 months</p>
                  <p style={{ fontWeight: 800, fontSize: 20, fontVariantNumeric: 'tabular-nums' }}>{nzd(end.value)} <span style={{ fontSize: 14, color: tone(p.year_pct) }}>{pct(p.year_pct)}</span></p>
                  <p style={{ ...SUB, color: tone(end.delta) }}>
                    {Math.abs(end.delta) < 1 ? `Level with ${against}` : `${nzd(Math.abs(end.delta))} ${end.delta > 0 ? 'ahead of' : 'behind'} ${against}`}
                    {you ? ` (${pct(you.year_pct)})` : ''}
                  </p>
                  {p.since_pct != null && (
                    <p style={SUB}>Since you made it: <span style={{ color: tone(p.since_pct) }}>{pct(p.since_pct)}</span>
                      {p.you_since_pct != null && <> (your shares <span style={{ color: tone(p.you_since_pct) }}>{pct(p.you_since_pct)}</span>)</>}</p>
                  )}
                </div>
              )}
            </div>
            {p.missing.length > 0 && (
              <p style={{ ...SUB, marginTop: 8 }}>No prices for a full year for {p.missing.join(', ')}, so {p.missing.length === 1 ? 'it’s' : 'they’re'} left out of the numbers and the rest are scaled up.</p>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              <Link href={`/app/finance/mirrors?portfolio=${p.id}`} style={{ ...PRIMARY, textDecoration: 'none' }}>Test in a mirror <IconArrowRight size={13} /></Link>
              <button style={BTN} onClick={() => { setEditing({ id: p.id, name: p.name, holdings: p.holdings }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}><IconPencil size={13} /> Change</button>
              <button style={BTN} onClick={() => remove(p)}><IconTrash size={13} /> Remove</button>
            </div>
          </div>
        )
      })}

      <p style={{ ...SUB, fontSize: 11 }}>
        Mirror portfolios are a what-if tool, not financial advice, and Fennec isn’t a licensed financial adviser. Past prices don’t predict future ones.
        Each is bought once a year ago and held, with no fees, tax or dividends. Foreign shares use today’s exchange rate.
        Fennec lets you know when one pulls ahead of your shares or falls behind (counting from the day you made it), with a Monday summary; turn this off under Notifications → Preferences → Mirrors.
      </p>
    </div>
  )
}

// ── Making or changing one ───────────────────────────────────────────────────
function Builder({ initial, onCancel, onSaved }: { initial: { id: string | null; name: string; holdings: Holding[] }; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial.name)
  const [holdings, setHoldings] = useState<Holding[]>(initial.holdings)
  const [touched, setTouched] = useState(!!initial.id)
  const [busy, setBusy] = useState(false)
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

  const total = Math.round(holdings.reduce((a, h) => a + h.weight, 0) * 10) / 10
  const has = (s: string) => holdings.some(h => h.symbol === s)
  const full = holdings.length >= 10

  // Until the % are changed by hand, adding or removing one keeps the split even.
  function setList(symbols: string[]) {
    setHoldings(touched ? symbols.map(s => holdings.find(h => h.symbol === s) ?? { symbol: s, weight: 0 }) : even(symbols))
  }
  function add(symbol: string) {
    if (has(symbol)) return
    if (full) { toast.error('A portfolio can have up to 10 shares or funds'); return }
    setList([...holdings.map(h => h.symbol), symbol])
  }
  function search(q: string) {
    setQuery(q)
    if (timer.current) clearTimeout(timer.current)
    if (q.trim().length < 2) { setResults([]); setSearching(false); return }
    setSearching(true)
    timer.current = setTimeout(async () => {
      const ok = (r: { ticker: string; name: string; exchange: string }[]) => r.filter(x => SUPPORTED.test(x.ticker.toUpperCase()))
      try {
        let found = ok(await api.searchStocks(q.trim()))
        // The search wants whole names ("fisher paykel" finds nothing), so try the first word too.
        const first = q.trim().split(/\s+/)[0]
        if (!found.length && first.length >= 2 && first !== q.trim()) found = ok(await api.searchStocks(first))
        setResults(found)
      } catch { setResults([]) }
      setSearching(false)
    }, 300)
  }
  async function save() {
    if (!name.trim()) { toast.error('Give the portfolio a name'); return }
    if (!holdings.length) { toast.error('Add at least one share or fund'); return }
    if (Math.abs(total - 100) > 0.5) { toast.error('The shares need to add up to 100%'); return }
    setBusy(true)
    try {
      if (initial.id) await api.updateMirrorPortfolio(initial.id, { name, holdings })
      else await api.addMirrorPortfolio({ name, holdings })
      toast.success(initial.id ? 'Portfolio updated' : 'Portfolio made')
      onSaved()
    } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }

  const SHOWN = 16
  const quick = (title: string, picks: Pick[]) => {
    if (!picks.length) return null
    const open = showAll[title] || picks.length <= SHOWN
    const shown = open ? picks : picks.slice(0, SHOWN)
    const toAdd = picks.map(p => p.symbol).filter(s => !has(s))
    const room = 10 - holdings.length
    return (
    <div style={{ marginTop: 12 }}>
      <p style={{ ...LABEL, marginBottom: 6 }}>{title}</p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {shown.map(p => (
          <button key={p.symbol} style={{ ...CHIP, opacity: has(p.symbol) ? 0.45 : 1 }} disabled={has(p.symbol)} onClick={() => add(p.symbol)}
            title={p.name} aria-label={has(p.symbol) ? `${p.symbol} added` : `Add ${p.symbol}`}>
            {has(p.symbol) ? '✓' : <IconPlus size={11} />} {p.symbol}
          </button>
        ))}
        {!open && <button style={{ ...BTN, fontSize: 12 }} onClick={() => setShowAll({ ...showAll, [title]: true })}>Show all {picks.length}</button>}
        {toAdd.length > 0 && room > 0 && (
          <button style={{ ...BTN, fontSize: 12 }} onClick={() => setList([...holdings.map(h => h.symbol), ...toAdd.slice(0, room)])}>
            {toAdd.length <= room ? 'Add all' : `Add the first ${room}`}
          </button>
        )}
      </div>
    </div>
  )
  }

  return (
    <div style={CARD}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <p style={H2}>{initial.id ? 'Change this portfolio' : 'New mirror portfolio'}</p>
        <button aria-label="Close" style={{ ...BTN, border: 'none' }} onClick={onCancel}><IconX size={15} /></button>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10, maxWidth: 320 }}>
        <span style={LABEL}>Name</span>
        <input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="e.g. My watchlist picks" style={inp} />
      </label>

      <div style={{ position: 'relative', marginTop: 14, maxWidth: 420 }}>
        <span style={LABEL}>Search shares and funds</span>
        <div style={{ position: 'relative', marginTop: 5 }}>
          <IconSearch size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text2)' }} />
          <input value={query} onChange={e => search(e.target.value)} placeholder="Name or code, e.g. Fisher & Paykel or VOO" style={{ ...inp, paddingLeft: 30 }} aria-label="Search shares and funds" />
        </div>
        {query.trim().length >= 2 && (
          <div role="listbox" style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, marginTop: 4, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, boxShadow: 'var(--sh)', overflow: 'hidden' }}>
            {!results.length && <p style={{ ...SUB, padding: '9px 12px' }}>{searching ? 'Searching…' : 'No US, NZX or ASX shares or funds found. Try the code, e.g. FPH.'}</p>}
            {results.map(r => {
              const s = symbolOf(r.ticker)
              return (
                <button key={r.ticker} role="option" aria-selected={has(s)} onClick={() => { add(s); setQuery(''); setResults([]) }}
                  style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 10, padding: '8px 12px', background: 'transparent', border: 'none', borderBottom: '1px solid var(--border)', cursor: 'pointer', color: 'var(--text)', textAlign: 'left', fontSize: 13 }}>
                  <span><b>{s}</b> <span style={{ color: 'var(--text2)' }}>{r.name}</span></span>
                  <span style={{ ...SUB, whiteSpace: 'nowrap' }}>{has(s) ? 'Added' : r.exchange}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      {quick('From your watchlist', watch)}
      {quick('Your shares', mine)}

      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <p style={{ fontWeight: 700, fontSize: 14 }}>In this portfolio</p>
          {holdings.length > 1 && <button style={BTN} onClick={() => { setTouched(false); setHoldings(even(holdings.map(h => h.symbol))) }}>Split evenly</button>}
        </div>
        {!holdings.length && <p style={SUB}>Nothing yet. Search above, or add from your watchlist or your shares.</p>}
        {holdings.map((h, i) => (
          <div key={h.symbol} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span style={{ fontWeight: 700, width: 100 }}>{h.symbol}</span>
            <input type="number" min={0} max={100} step={0.1} value={h.weight}
              onChange={e => { setTouched(true); setHoldings(holdings.map((x, j) => j === i ? { ...x, weight: Math.max(0, Math.min(100, Number(e.target.value))) } : x)) }}
              style={{ ...inp, width: 90 }} aria-label={`${h.symbol} share of the portfolio, percent`} /> %
            <button aria-label={`Remove ${h.symbol}`} style={{ ...BTN, border: 'none' }} onClick={() => setList(holdings.filter(x => x.symbol !== h.symbol).map(x => x.symbol))}><IconX size={13} /></button>
          </div>
        ))}
        {holdings.length > 0 && Math.abs(total - 100) > 0.5 && <p style={{ ...SUB, color: 'var(--red)' }}>Adds up to {total}%; it needs to be 100%.</p>}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={save}>{initial.id ? 'Save changes' : 'Make portfolio'}</button>
        <button style={{ ...BTN, padding: '9px 14px', fontSize: 13 }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}
