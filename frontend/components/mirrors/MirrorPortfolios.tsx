'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { IconCopy, IconPlus, IconTrash, IconPencil, IconX, IconArrowRight } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd } from '@/components/deals/shared'
import { SharePicker, CHIP, even, type Holding } from '@/components/shared/SharePicker'
import { MirrorChart, type ChartSeries } from './MirrorChart'

// Investing → Mirror portfolios: pick shares and funds (search, your watchlist
// or your own shares), give each a %, and see what $10,000 spread that way a
// year ago would be worth now against $10,000 in your own shares. A mirror in
// Finance → Mirrors can start from one, to test it with other changes.
// Worked out in backend/src/services/mirrorPortfolios.ts.

interface Portfolio {
  id: string; name: string; holdings: Holding[]; created_at: string
  points: { date: string; value: number; delta: number }[]; year_pct: number | null; since_pct: number | null; you_since_pct: number | null; missing: string[]
}
interface Data { portfolios: Portfolio[]; you: { year_pct: number; symbols: string[] } | null; stake: number; max: number }

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)']
const CARD: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, boxShadow: 'var(--sh)' }
const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`
const tone = (n: number) => (n > 0.05 ? 'var(--green)' : n < -0.05 ? 'var(--red)' : 'var(--text2)')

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

  const total = Math.round(holdings.reduce((a, h) => a + h.weight, 0) * 10) / 10

  // Until the % are changed by hand, adding or removing one keeps the split even.
  function setList(symbols: string[]) {
    setHoldings(touched ? symbols.map(s => holdings.find(h => h.symbol === s) ?? { symbol: s, weight: 0 }) : even(symbols))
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

      <div style={{ marginTop: 14 }}>
        <SharePicker chosen={holdings.map(h => h.symbol)} room={10 - holdings.length} fullMessage="A portfolio can have up to 10 shares or funds"
          onAdd={s => setList([...holdings.map(h => h.symbol), s])} onAddMany={ss => setList([...holdings.map(h => h.symbol), ...ss])} />
      </div>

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
