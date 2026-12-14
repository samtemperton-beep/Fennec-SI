'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { IconCopy, IconPlus, IconTrash, IconPencil, IconRefresh, IconTrophy, IconInfoCircle, IconX, IconRocket, IconBulb } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate } from '@/components/deals/shared'
import { MirrorChart, type ChartSeries } from './MirrorChart'
import { MakeItReal } from './MakeItReal'
import { MirrorIdeas } from './MirrorIdeas'

// Finance → Mirrors: copies of you with different choices. Same pay, same
// life (your real transactions), different decisions: where the money goes,
// what you invest in, what you spend, how KiwiSaver is set. Nothing is bought
// or moved. Each mirror shows the last 12 months replayed, and a race against
// you from the day it started. Worked out in backend/src/services/mirrors.ts.

export interface Levers {
  /** `portfolio`: the mirror portfolio (Investing) its shares were copied from; a label only. */
  investments?: { replace: boolean; holdings: { symbol: string; weight: number }[]; portfolio?: string }
  spending?: { category_id: string; name: string; change_pct: number }[]
  spare?: { to: 'cash' | 'savings' | 'term_deposit' | 'mortgage' | 'invest'; monthly: number; rate?: number; symbol?: string }
  kiwisaver?: { fund?: string; employee_rate?: number; voluntary_monthly?: number }
}
interface Point { date: string; you: number | null; delta: number; parts: { spending: number; spare: number; investments: number; kiwisaver: number } }
interface Run { from: string; to: string; points: Point[]; delta: number }
interface Mirror { id: string; name: string; levers: Levers; started_on: string; created_at: string; replay: Run; race: Run; notes: string[] }
export interface Setup {
  categories: { id: string; name: string; monthly: number }[]
  holdings: { symbol: string; shares: number }[]
  kiwisaver: { fund: string | null; employee_rate: number; voluntary_monthly: number; has_salary: boolean } | null
  mortgage_rate: number | null
  you_now: { date: string; total: number } | null
}
interface Data { mirrors: Mirror[]; setup: Setup; limit: number; premium: boolean }
type SavedPortfolio = { id: string; name: string; holdings: { symbol: string; weight: number }[] }

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)']
const FUNDS: Record<string, string> = { conservative: 'Conservative', balanced: 'Balanced', growth: 'Growth', aggressive: 'Aggressive' }
const SPARE_TO: Record<NonNullable<Levers['spare']>['to'], string> = {
  cash: 'Leave it in the bank', savings: 'Savings account', term_deposit: 'Term deposit', mortgage: 'Extra mortgage payments', invest: 'Shares or a fund',
}
const signed = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${nzd(Math.abs(n))}`
const tone = (n: number) => (n > 0.5 ? 'var(--green)' : n < -0.5 ? 'var(--red)' : 'var(--text2)')
const CARD: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, boxShadow: 'var(--sh)' }

function summary(l: Levers): string[] {
  const out: string[] = []
  if (l.investments?.replace) out.push(`Shares: ${l.investments.portfolio ? `${l.investments.portfolio} — ` : ''}${l.investments.holdings.map(h => `${h.symbol}${l.investments!.holdings.length > 1 ? ` ${h.weight}%` : ''}`).join(', ')}`)
  for (const s of l.spending ?? []) out.push(`${s.name} ${s.change_pct > 0 ? '+' : '−'}${Math.abs(s.change_pct)}%`)
  if (l.spare && l.spare.to !== 'cash') {
    const what = l.spare.to === 'invest' ? (l.spare.symbol ?? 'its shares') : SPARE_TO[l.spare.to].toLowerCase()
    out.push(l.spare.monthly > 0 ? `${nzd(l.spare.monthly)}/month to ${what}${l.spare.rate ? ` at ${l.spare.rate}%` : ''}` : `Savings to ${what}${l.spare.rate ? ` at ${l.spare.rate}%` : ''}`)
  }
  if (l.kiwisaver?.fund) out.push(`KiwiSaver ${FUNDS[l.kiwisaver.fund]}`)
  if (l.kiwisaver?.employee_rate != null) out.push(`KiwiSaver ${l.kiwisaver.employee_rate}%`)
  if (l.kiwisaver?.voluntary_monthly) out.push(`KiwiSaver +${nzd(l.kiwisaver.voluntary_monthly)}/month`)
  return out.length ? out : ['Same as you (no changes yet)']
}

export function MirrorsPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'replay' | 'race'>('replay')
  const [editing, setEditing] = useState<{ id: string | null; name: string; levers: Levers } | null>(null)
  const [realFor, setRealFor] = useState<string | null>(null)
  const [showIdeas, setShowIdeas] = useState(false)
  const params = useSearchParams()
  const opened = useRef(false)

  const load = () => api.mirrors().then(d => { setData(d as Data); setError(null) }, (e: Error) => setError(e.message))
  useEffect(() => { load() }, [])
  // From Investing → Mirror portfolios: "Test in a mirror" opens the editor with that portfolio's shares.
  useEffect(() => {
    const id = params.get('portfolio')
    if (!id || !data || opened.current) return
    opened.current = true
    if (data.limit > 0 && data.mirrors.length >= data.limit) { toast.error('Remove a mirror first, or change one to use this portfolio.'); return }
    api.mirrorPortfolios(true).then((r: any) => {
      const p = (r.portfolios as SavedPortfolio[]).find(x => x.id === id)
      if (p) setEditing({ id: null, name: p.name, levers: { investments: { replace: true, holdings: p.holdings, portfolio: p.name } } })
    }, () => {})
  }, [params, data])

  if (error && !data) return <div style={CARD}><p style={H2}>Mirrors</p><p style={{ ...SUB, marginTop: 6 }}>{error}</p></div>
  if (!data) return <LoadingSpinner />

  const { mirrors, setup, limit } = data
  const full = limit > 0 && mirrors.length >= limit
  const colorOf = (id: string) => COLORS[mirrors.findIndex(m => m.id === id) % COLORS.length]
  const series: ChartSeries[] = mirrors.map(m => ({ id: m.id, name: m.name, color: colorOf(m.id), points: m[mode].points }))
  const raceDays = mirrors.length ? Math.min(...mirrors.map(m => m.race.points.length)) : 0
  const ranking = [{ id: 'you', name: 'You', delta: 0 }, ...mirrors.map(m => ({ id: m.id, name: m.name, delta: m[mode].delta }))]
    .sort((a, b) => b.delta - a.delta)

  async function remove(m: Mirror) {
    if (!confirm(`Remove the mirror “${m.name}”? Its race history goes with it.`)) return
    try { await api.removeMirror(m.id); toast.success('Mirror removed'); load() } catch (e: any) { toast.error(e.message) }
  }
  async function restart(m: Mirror) {
    if (!confirm(`Restart “${m.name}”’s race from today? It starts level with you again.`)) return
    try { await api.updateMirror(m.id, { restart: true }); toast.success('Race restarted'); load() } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ maxWidth: 620 }}>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }}><IconCopy size={22} /> Mirrors</h1>
          <p style={{ ...SUB, fontSize: 13, marginTop: 4 }}>
            Copies of you with different choices. Same pay and the same everyday life, but different decisions about investing,
            spending, saving and KiwiSaver. See who comes out ahead, with no risk: nothing is bought or moved.
          </p>
        </div>
        {!editing && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {mirrors.length > 0 && (
            <button onClick={() => setShowIdeas(v => !v)} style={{ ...BTN, padding: '9px 14px', fontSize: 13 }} aria-expanded={showIdeas}>
              <IconBulb size={14} /> {showIdeas ? 'Hide ideas' : 'Ideas'}
            </button>
          )}
          <button disabled={full} onClick={() => setEditing({ id: null, name: '', levers: {} })} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: full ? 0.5 : 1 }}>
            <IconPlus size={14} /> New mirror
          </button>
          </div>
        )}
      </div>
      {full && !editing && (
        <p style={{ ...SUB, marginTop: -8 }}>
          {data.premium ? `You have the most mirrors (${limit}). Remove one to try something else.` : `Free accounts have ${limit} mirror. Fennec Premium has up to 5, to compare several ideas side by side.`}
        </p>
      )}

      {editing && (
        <MirrorEditor setup={setup} initial={editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />
      )}

      {!editing && (!mirrors.length || showIdeas) && (
        <div style={CARD}>
          <p style={H2}>{mirrors.length ? 'Another mirror' : 'Make your first mirror'}</p>
          <p style={{ ...SUB, marginTop: 4, marginBottom: 12 }}>Pick a starting point, then change anything you like before you make it. You’ll see how it would have done over the last 12 months straight away, and the race against you starts today.</p>
          <MirrorIdeas setup={setup} describe={summary} disabled={full}
            onPick={(name, levers) => { setShowIdeas(false); setEditing({ id: null, name, levers }); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
        </div>
      )}

      {mirrors.length > 0 && (
        <div style={CARD}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <p style={H2}>{mode === 'replay' ? 'The last 12 months, replayed' : 'The race since each mirror started'}</p>
            <div role="tablist" style={{ display: 'inline-flex', background: 'var(--surface2)', borderRadius: 9, padding: 3 }}>
              {(['replay', 'race'] as const).map(k => (
                <button key={k} role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                  style={{ ...BTN, border: 'none', background: mode === k ? 'var(--surface)' : 'transparent', boxShadow: mode === k ? 'var(--sh)' : 'none' }}>
                  {k === 'replay' ? 'Last 12 months' : 'Live race'}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            {ranking.map((r, i) => (
              <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 9, background: r.id === 'you' ? 'var(--primary-light)' : 'var(--surface2)', fontSize: 12 }}>
                <span style={{ fontWeight: 800, color: 'var(--text2)' }}>{i === 0 ? <IconTrophy size={13} style={{ verticalAlign: -2, color: 'var(--amber)' }} /> : `${i + 1}.`}</span>
                {r.id !== 'you' && <span style={{ color: colorOf(r.id) }}>●</span>}
                <span style={{ fontWeight: 700 }}>{r.name}</span>
                {r.id !== 'you' && <span style={{ color: tone(r.delta), fontWeight: 600 }}>{signed(r.delta)}</span>}
              </div>
            ))}
          </div>

          {mode === 'race' && raceDays < 2 ? (
            <p style={SUB}>The race started today. Check back in a few days: each mirror lives your real week with its own choices.</p>
          ) : (
            <MirrorChart series={series} />
          )}
          <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>
            {mode === 'replay'
              ? 'Each mirror is you with its choices, using your real transactions and real share prices from the last 12 months. The dashed line is you.'
              : `Starts level with you on the day each mirror was made, then follows your real transactions and today’s prices.${setup.you_now ? ` Your net worth on ${niceDate(setup.you_now.date)}: ${nzd(setup.you_now.total)}.` : ''}`}
          </p>
        </div>
      )}

      {mirrors.map(m => {
        const run = m[mode]
        const last = run.points[run.points.length - 1]
        const you = last?.you
        return (
          <div key={m.id} style={{ ...CARD, borderLeft: `4px solid ${colorOf(m.id)}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 260px' }}>
                <p style={H2}>{m.name}</p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  {summary(m.levers).map(s => <span key={s} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 99, background: 'var(--surface2)', color: 'var(--text2)', fontWeight: 600 }}>{s}</span>)}
                </div>
              </div>
              <div style={{ textAlign: 'right', marginLeft: 'auto' }}>
                <div style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 22, color: tone(run.delta) }}>{signed(run.delta)}</div>
                <div style={{ ...SUB, fontSize: 11 }}>
                  {run.delta > 0.5 ? 'ahead of you' : run.delta < -0.5 ? 'behind you' : 'level with you'} {mode === 'replay' ? 'over 12 months' : `since ${niceDate(m.started_on)}`}
                  {you != null && <> · would be worth {nzd(you + run.delta)}</>}
                </div>
              </div>
            </div>
            {last && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginTop: 12 }}>
                {([['Spending and cash', last.parts.spending], ['Where spare money went', last.parts.spare], ['Investments', last.parts.investments], ['KiwiSaver', last.parts.kiwisaver]] as const)
                  .filter(([, v]) => Math.abs(v) >= 0.5)
                  .map(([k, v]) => (
                    <div key={k} style={{ background: 'var(--surface2)', borderRadius: 9, padding: '8px 10px' }}>
                      <div style={{ ...LABEL, fontSize: 10 }}>{k}</div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{signed(v)}</div>
                    </div>
                  ))}
              </div>
            )}
            {m.notes.length > 0 && (
              <ul style={{ margin: '10px 0 0', paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {m.notes.map(n => <li key={n} style={{ ...SUB, fontSize: 11, display: 'flex', gap: 5 }}><IconInfoCircle size={13} style={{ flexShrink: 0, marginTop: 1 }} />{n}</li>)}
              </ul>
            )}
            {realFor === m.id && <MakeItReal mirror={m} categories={setup.categories} funds={FUNDS} onClose={() => setRealFor(null)} />}
            <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
              {realFor !== m.id && (
                <button style={run.delta > 0.5 ? PRIMARY : BTN} onClick={() => setRealFor(m.id)} title="Turn this mirror's choices into budgets, a goal and a to-do list">
                  <IconRocket size={13} /> Make it real
                </button>
              )}
              <button style={BTN} onClick={() => setEditing({ id: m.id, name: m.name, levers: m.levers })}><IconPencil size={13} /> Change choices</button>
              <button style={BTN} onClick={() => restart(m)}><IconRefresh size={13} /> Restart race</button>
              <button style={{ ...BTN, color: 'var(--red)' }} onClick={() => remove(m)}><IconTrash size={13} /> Remove</button>
            </div>
          </div>
        )
      })}

      <p style={{ ...SUB, fontSize: 11 }}>
        Mirrors are a what-if tool, not financial advice, and Fennec isn’t a licensed financial adviser. Past prices don’t predict future ones.
        Interest on savings and term deposits is after 30% tax. Foreign shares use today’s exchange rate. KiwiSaver fund changes use guide returns, not real fund prices.
      </p>
    </div>
  )
}

// ── The editor ───────────────────────────────────────────────────────────────
function MirrorEditor({ setup, initial, onCancel, onSaved }: {
  setup: Setup; initial: { id: string | null; name: string; levers: Levers }; onCancel: () => void; onSaved: () => void
}) {
  const [name, setName] = useState(initial.name)
  const [L, setL] = useState<Levers>(initial.levers)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [codeFor, setCodeFor] = useState<'portfolio' | 'spare'>('portfolio')
  const [listings, setListings] = useState<{ symbol: string; name: string; market: string }[] | null>(null)
  const [portfolios, setPortfolios] = useState<SavedPortfolio[]>([])
  useEffect(() => { api.mirrorPortfolios(true).then((r: any) => setPortfolios(r.portfolios ?? []), () => {}) }, [])

  const holdings = L.investments?.holdings ?? []
  const spare = L.spare ?? { to: 'cash' as const, monthly: 0 }
  const pctOf = (id: string) => L.spending?.find(s => s.category_id === id)?.change_pct ?? 0
  const totalWeight = holdings.reduce((a, h) => a + h.weight, 0)

  function setPct(c: { id: string; name: string }, pct: number) {
    const rest = (L.spending ?? []).filter(s => s.category_id !== c.id)
    setL({ ...L, spending: pct ? [...rest, { category_id: c.id, name: c.name, change_pct: pct }] : rest })
  }
  function setHoldings(h: { symbol: string; weight: number }[]) {
    setL({ ...L, investments: h.length ? { replace: true, holdings: h } : undefined })
  }
  function setSpare(p: Partial<NonNullable<Levers['spare']>>) {
    const next = { ...spare, ...p }
    if (p.to && p.to !== spare.to) next.rate = p.to === 'mortgage' ? setup.mortgage_rate ?? 6 : p.to === 'term_deposit' ? 4.5 : p.to === 'savings' ? 4 : undefined
    setL({ ...L, spare: next })
  }
  async function find() {
    if (!code.trim()) return
    try {
      const r = await api.lookupCode(code.trim()) as { symbol: string; name: string; market: string }[]
      if (!r.length) { toast.error(`No share or fund found for “${code}”`); return }
      if (r.length === 1) pick(r[0].symbol)
      else setListings(r)
    } catch (e: any) { toast.error(e.message) }
  }
  function pick(symbol: string) {
    if (codeFor === 'spare') setSpare({ symbol })
    else if (!holdings.some(h => h.symbol === symbol)) setHoldings([...holdings, { symbol, weight: holdings.length ? 0 : 100 }])
    setCode(''); setListings(null)
  }
  async function save() {
    if (!name.trim()) { toast.error('Give the mirror a name'); return }
    if (holdings.length && Math.round(totalWeight) !== 100) { toast.error('The shares need to add up to 100%'); return }
    setBusy(true)
    try {
      if (initial.id) await api.updateMirror(initial.id, { name, levers: L })
      else await api.addMirror({ name, levers: L })
      toast.success(initial.id ? 'Mirror updated' : 'Mirror made. The race starts today.')
      onSaved()
    } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }

  const section = (title: string, hint: string, body: React.ReactNode) => (
    <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, marginTop: 14 }}>
      <p style={{ fontWeight: 700, fontSize: 14 }}>{title}</p>
      <p style={{ ...SUB, marginBottom: 10 }}>{hint}</p>
      {body}
    </div>
  )
  const codeFinder = (forWhat: 'portfolio' | 'spare', placeholder: string) => (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <input value={codeFor === forWhat ? code : ''} onFocus={() => setCodeFor(forWhat)} onChange={e => { setCodeFor(forWhat); setCode(e.target.value) }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find() } }} placeholder={placeholder} style={{ ...inp, width: 200 }} aria-label={placeholder} />
      <button style={BTN} onClick={() => { setCodeFor(forWhat); find() }}>Add</button>
      {listings && codeFor === forWhat && listings.map(l => (
        <button key={l.symbol} style={{ ...BTN, background: 'var(--surface2)' }} onClick={() => pick(l.symbol)}>{l.symbol} · {l.name}</button>
      ))}
    </div>
  )

  return (
    <div style={CARD}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <p style={H2}>{initial.id ? 'Change this mirror' : 'New mirror'}</p>
        <button aria-label="Close" style={{ ...BTN, border: 'none' }} onClick={onCancel}><IconX size={15} /></button>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10, maxWidth: 320 }}>
        <span style={LABEL}>Name</span>
        <input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="e.g. Index fund me" style={inp} />
      </label>

      {section('Investments', setup.holdings.length
        ? `Start with the same dollars as your shares today (${setup.holdings.map(h => h.symbol).join(', ')}), spread differently. Leave empty to keep yours.`
        : 'Shares or funds for the mirror. You have no holdings in Fennec yet, so this only matters if it invests spare money below.', (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            {portfolios.length > 0 ? (
              <select value={portfolios.find(p => p.name === L.investments?.portfolio)?.id ?? ''} aria-label="Start from one of your mirror portfolios" style={{ ...inp, width: 260 }}
                onChange={e => { const p = portfolios.find(x => x.id === e.target.value); setL({ ...L, investments: p ? { replace: true, holdings: p.holdings, portfolio: p.name } : L.investments ? { replace: true, holdings: L.investments.holdings } : undefined }) }}>
                <option value="">{L.investments ? 'Your own picks' : 'Use one of your mirror portfolios…'}</option>
                {portfolios.map(p => <option key={p.id} value={p.id}>{p.name} ({p.holdings.map(h => h.symbol).join(', ')})</option>)}
              </select>
            ) : <span style={SUB}>Tip: make a mirror portfolio from your watchlist or a search, then use it here.</span>}
            <Link href="/app/mirror-portfolios" style={{ ...SUB, color: 'var(--primary)' }}>Mirror portfolios</Link>
          </div>
          {holdings.map((h, i) => (
            <div key={h.symbol} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <span style={{ fontWeight: 700, width: 90 }}>{h.symbol}</span>
              <input type="number" min={0} max={100} value={h.weight} onChange={e => setHoldings(holdings.map((x, j) => j === i ? { ...x, weight: Math.max(0, Math.min(100, Number(e.target.value))) } : x))}
                style={{ ...inp, width: 80 }} aria-label={`${h.symbol} share of the portfolio, percent`} /> %
              <button aria-label={`Remove ${h.symbol}`} style={{ ...BTN, border: 'none' }} onClick={() => setHoldings(holdings.filter((_, j) => j !== i))}><IconX size={13} /></button>
            </div>
          ))}
          {holdings.length > 0 && Math.round(totalWeight) !== 100 && <p style={{ ...SUB, color: 'var(--red)', marginBottom: 6 }}>Adds up to {totalWeight}%; it needs to be 100%.</p>}
          {codeFinder('portfolio', 'Share or fund code, e.g. VOO')}
        </>
      ))}

      {section('Spending', 'Spend more or less in a category. Uses what you really spent each month, so the mirror feels the same busy months you did.', setup.categories.length ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 8 }}>
          {setup.categories.slice(0, 16).map(c => {
            const pct = pctOf(c.id)
            return (
              <label key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: 'var(--surface2)', borderRadius: 9, padding: '7px 10px' }}>
                <span style={{ fontSize: 13 }}><b>{c.name}</b><br /><span style={SUB}>{nzd(c.monthly)}/month{pct ? ` → ${nzd(c.monthly * (1 + pct / 100))}` : ''}</span></span>
                <select value={pct} onChange={e => setPct(c, Number(e.target.value))} style={{ ...inp, width: 90 }} aria-label={`Change in ${c.name} spending`}>
                  {[-100, -75, -50, -25, -10, 0, 10, 25, 50, 100].map(v => <option key={v} value={v}>{v === 0 ? 'Same' : `${v > 0 ? '+' : '−'}${Math.abs(v)}%`}</option>)}
                </select>
              </label>
            )
          })}
        </div>
      ) : <p style={SUB}>No categorised spending in the last 12 months yet. Categorise transactions on the Accounts page to use this.</p>)}

      {section('Spare money', 'Where the mirror puts money each month, plus anything it saves from spending less. You keep yours in the bank.', (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Goes to</span>
            <select value={spare.to} onChange={e => setSpare({ to: e.target.value as any })} style={{ ...inp, width: 220 }}>
              {Object.entries(SPARE_TO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {spare.to !== 'cash' && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Extra each month ($)</span>
              <input type="number" min={0} value={spare.monthly || ''} onChange={e => setSpare({ monthly: Math.max(0, Number(e.target.value)) })} placeholder="0" style={{ ...inp, width: 130 }} />
            </label>
          )}
          {(spare.to === 'savings' || spare.to === 'term_deposit' || spare.to === 'mortgage') && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>{spare.to === 'mortgage' ? 'Mortgage rate (%)' : 'Interest rate (%)'}</span>
              <input type="number" min={0} max={25} step={0.05} value={spare.rate ?? ''} onChange={e => setSpare({ rate: Number(e.target.value) })} style={{ ...inp, width: 110 }} />
            </label>
          )}
          {spare.to === 'invest' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={LABEL}>Invested in</span>
              {spare.symbol
                ? <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><b>{spare.symbol}</b><button aria-label="Change" style={{ ...BTN, border: 'none' }} onClick={() => setSpare({ symbol: undefined })}><IconX size={13} /></button></span>
                : holdings.length ? <span style={SUB}>Its shares above, in the same split. Or pick one:</span> : null}
              {!spare.symbol && codeFinder('spare', 'Share or fund code, e.g. VOO')}
            </div>
          )}
        </div>
      ))}

      {section('KiwiSaver', setup.kiwisaver ? 'A different fund or contribution. Extra contributions come out of the mirror’s take-home pay.' : 'Add your KiwiSaver on the KiwiSaver page to use this.', setup.kiwisaver && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Fund</span>
            <select value={L.kiwisaver?.fund ?? ''} onChange={e => setL({ ...L, kiwisaver: { ...L.kiwisaver, fund: e.target.value || undefined } })} style={{ ...inp, width: 170 }}>
              <option value="">Same as you{setup.kiwisaver.fund ? ` (${FUNDS[setup.kiwisaver.fund] ?? setup.kiwisaver.fund})` : ''}</option>
              {Object.entries(FUNDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Your contribution</span>
            <select value={L.kiwisaver?.employee_rate ?? ''} disabled={!setup.kiwisaver.has_salary} onChange={e => setL({ ...L, kiwisaver: { ...L.kiwisaver, employee_rate: e.target.value === '' ? undefined : Number(e.target.value) } })} style={{ ...inp, width: 150 }}>
              <option value="">Same as you ({setup.kiwisaver.employee_rate}%)</option>
              {[3, 3.5, 4, 6, 8, 10].map(r => <option key={r} value={r}>{r}%</option>)}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Voluntary ($/month)</span>
            <input type="number" min={0} value={L.kiwisaver?.voluntary_monthly ?? ''} placeholder={String(setup.kiwisaver.voluntary_monthly || 0)}
              onChange={e => setL({ ...L, kiwisaver: { ...L.kiwisaver, voluntary_monthly: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) } })} style={{ ...inp, width: 140 }} />
          </label>
        </div>
      ))}

      <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
        <button style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }} disabled={busy} onClick={save}>{busy ? 'Saving…' : initial.id ? 'Save changes' : 'Make mirror'}</button>
        <button style={BTN} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}
