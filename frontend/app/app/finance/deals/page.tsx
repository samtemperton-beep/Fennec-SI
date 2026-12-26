'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { IconTag, IconPlus, IconRefresh, IconTrash, IconExternalLink, IconTarget, IconCalendarEvent } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { saleOn } from '@/lib/saleDays'
import { todayNZ } from '@/components/deals/shared'
import { BudgetTabs } from '@/components/budget/BudgetTabs'

// Finance → Budget → Big buys (deals_migration.sql). Something expensive being saved
// for: Fennec checks NZ prices weekly (or on "Check prices"), keeps every price
// it finds, and says whether to buy now or wait for a sale.

const supabase = createClient()
const money = (n: number) => n.toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 0 })
const fmtDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' })
const H2: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16 }
const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }
const LABEL: React.CSSProperties = { fontSize: 11, fontFamily: 'Syne, sans-serif', fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.06em' }
const BTN: React.CSSProperties = { padding: '7px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }
const PRIMARY: React.CSSProperties = { ...BTN, background: 'var(--primary)', color: 'white', border: 'none' }
const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, outline: 'none', width: '100%' }

interface Offer { retailer: string; title: string | null; price: number; was_price: number | null; condition: 'new' | 'used' | null; url: string | null; note: string | null }
interface Timing { verdict: 'buy_now' | 'wait' | 'either'; summary: string; best_months: string[]; upcoming_sales: { name: string; date: string | null }[]; typical_price: number | null }
interface Watch {
  id: string; name: string; details: string | null; condition: 'new' | 'used' | 'either'; region: string | null
  target_price: number | null; goal_id: string | null; status: 'active' | 'paused' | 'bought'
  best_price: number | null; best_offer: Offer | null; timing: Timing | null; last_checked_at: string | null
}
interface PriceRow extends Offer { id: string; watch_id: string; checked_at: string }
interface Goal { id: string; name: string; target_amount: number; current_amount: number; status: string }

const EMPTY = { name: '', details: '', condition: 'either' as Watch['condition'], region: '', target_price: '', goal_id: '' }
const VERDICT: Record<Timing['verdict'], { label: string; color: string; bg: string }> = {
  buy_now: { label: 'Good time to buy', color: 'var(--green)', bg: 'rgba(34,197,94,0.12)' },
  wait: { label: 'Worth waiting', color: '#d9a400', bg: 'rgba(245,158,11,0.14)' },
  either: { label: 'No strong season', color: 'var(--text2)', bg: 'var(--surface2)' },
}

export default function BigBuysPage() {
  const [loading, setLoading] = useState(true)
  const [needsMigration, setNeedsMigration] = useState(false)
  const [watches, setWatches] = useState<Watch[]>([])
  const [prices, setPrices] = useState<PriceRow[]>([])
  const [goals, setGoals] = useState<Goal[]>([])
  const [form, setForm] = useState(EMPTY)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState<string | null>(null)

  async function load() {
    const [w, p, g] = await Promise.all([
      supabase.from('deal_watches').select('*').order('created_at'),
      supabase.from('deal_prices').select('*').order('checked_at', { ascending: false }).limit(500),
      supabase.from('fin_goals').select('id, name, target_amount, current_amount, status').order('created_at'),
    ])
    if (w.error) {
      if (/deal_watches/.test(w.error.message)) setNeedsMigration(true)
      else toast.error(w.error.message)
      setLoading(false); return
    }
    setWatches((w.data ?? []) as Watch[])
    setPrices((p.data ?? []) as PriceRow[])
    setGoals((g.data ?? []) as Goal[])
    setLoading(false)
  }
  useEffect(() => {
    load()
    // Deals → Shopping → Track the price opens the form with the product filled in.
    const add = new URLSearchParams(window.location.search).get('add')?.trim().slice(0, 80)
    if (add) { setForm({ ...EMPTY, name: add, condition: 'new' }); setEditing('new'); window.history.replaceState(null, '', window.location.pathname) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function startEdit(w?: Watch) {
    setEditing(w ? w.id : 'new')
    setForm(w ? { name: w.name, details: w.details ?? '', condition: w.condition, region: w.region ?? '', target_price: w.target_price?.toString() ?? '', goal_id: w.goal_id ?? '' } : EMPTY)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return
    setSaving(true)
    const row = {
      name: form.name.trim().slice(0, 80), details: form.details.trim().slice(0, 400) || null, condition: form.condition,
      region: form.region.trim().slice(0, 60) || null, target_price: form.target_price ? Number(form.target_price) : null, goal_id: form.goal_id || null,
    }
    const isNew = editing === 'new'
    const { data, error } = isNew
      ? await supabase.from('deal_watches').insert(row).select('id').single()
      : await supabase.from('deal_watches').update(row).eq('id', editing!).select('id').single()
    setSaving(false)
    if (error) { toast.error(error.message); return }
    setEditing(null)
    await load()
    if (isNew && data?.id) { toast.success('Added. Fennec is checking prices now…'); check(data.id) }
    else toast.success('Saved')
  }

  async function check(id: string) {
    setChecking(id)
    try {
      const r = await api.checkDealPrices(id)
      const n = r?.offers?.length ?? 0
      toast.success(n ? `Found ${n} price${n === 1 ? '' : 's'}` : 'No prices found this time. Try adding more detail, like a brand or model.')
      await load()
    } catch (e: any) { toast.error(e.message) }
    setChecking(null)
  }

  async function setStatus(id: string, status: Watch['status']) {
    const { error } = await supabase.from('deal_watches').update({ status }).eq('id', id)
    if (error) { toast.error(error.message); return }
    setWatches(ws => ws.map(w => w.id === id ? { ...w, status } : w))
  }

  async function remove(w: Watch) {
    if (!confirm(`Remove ${w.name} and its price history?`)) return
    const { error } = await supabase.from('deal_watches').delete().eq('id', w.id)
    if (error) { toast.error(error.message); return }
    setWatches(ws => ws.filter(x => x.id !== w.id))
  }

  const byWatch = useMemo(() => {
    const m = new Map<string, PriceRow[]>()
    for (const p of prices) m.set(p.watch_id, [...(m.get(p.watch_id) ?? []), p])
    return m
  }, [prices])

  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><LoadingSpinner size={28} /></div>

  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Big buys</h1>
          <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, maxWidth: 620 }}>
            Saving for something big, like a spa pool or a car? Fennec searches NZ retailers and dealers every week, keeps the lowest price, and tells you whether to buy now or hold out for a sale.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <BudgetTabs />
          {!needsMigration && <button onClick={() => startEdit()} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}><IconPlus size={14} /> Add a big buy</button>}
        </div>
      </div>

      {needsMigration && (
        <div className="card" style={{ padding: 20 }}>
          <p style={H2}>One database update needed</p>
          <p style={{ ...SUB, marginTop: 6 }}>Run deals_migration.sql in the Supabase SQL Editor, then reload this page.</p>
        </div>
      )}

      {editing && (
        <form onSubmit={save} className="card" style={{ padding: 20, marginBottom: 20 }}>
          <p style={{ ...H2, marginBottom: 14 }}>{editing === 'new' ? 'Add a big buy' : 'Edit'}</p>
          <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>What is it</span>
              <input required maxLength={80} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. 5-seat spa pool, Toyota RAV4 hybrid" style={inp} /></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Price you're hoping for (NZD)</span>
              <input type="number" min="0" step="1" value={form.target_price} onChange={e => setForm(f => ({ ...f, target_price: e.target.value }))} placeholder="Optional: you'll be told when it's at or under" style={inp} /></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, gridColumn: '1 / -1' }}><span style={LABEL}>What you're after</span>
              <textarea maxLength={400} rows={2} value={form.details} onChange={e => setForm(f => ({ ...f, details: e.target.value }))} placeholder="Brand, model, size or must-haves. e.g. 2020 or newer, under 60,000 km. The more detail, the better the matches." style={{ ...inp, resize: 'vertical' }} /></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>New or second-hand</span>
              <select value={form.condition} onChange={e => setForm(f => ({ ...f, condition: e.target.value as Watch['condition'] }))} style={inp}>
                <option value="either">Either</option><option value="new">New only</option><option value="used">Second-hand only</option>
              </select></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Where you are</span>
              <input maxLength={60} value={form.region} onChange={e => setForm(f => ({ ...f, region: e.target.value }))} placeholder="Optional, e.g. Christchurch (for delivery and dealers)" style={inp} /></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Savings goal</span>
              <select value={form.goal_id} onChange={e => setForm(f => ({ ...f, goal_id: e.target.value }))} style={inp}>
                <option value="">None</option>
                {goals.filter(g => g.status !== 'completed' || g.id === form.goal_id).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select></label>
          </div>
          <p style={{ ...SUB, marginTop: 10, fontSize: 11 }}>Only the item, what you're after and your area are searched for. Nothing else about you is sent.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button type="submit" disabled={saving} style={{ ...PRIMARY, padding: '9px 18px', fontSize: 13 }}>{saving ? 'Saving…' : editing === 'new' ? 'Add and check prices' : 'Save'}</button>
            <button type="button" onClick={() => setEditing(null)} style={{ ...BTN, padding: '9px 14px', fontSize: 13 }}>Cancel</button>
          </div>
        </form>
      )}

      {!needsMigration && watches.length === 0 && !editing && (
        <div className="card" style={{ textAlign: 'center', padding: 50 }}>
          <IconTag size={34} style={{ color: 'var(--text3)', marginBottom: 10 }} />
          <p style={{ color: 'var(--text2)', fontSize: 14 }}>Nothing tracked yet. Add the big thing you're saving for.</p>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {watches.map(w => (
          <WatchCard key={w.id} w={w} rows={byWatch.get(w.id) ?? []} goal={goals.find(g => g.id === w.goal_id) ?? null}
            checking={checking === w.id} onCheck={() => check(w.id)} onEdit={() => startEdit(w)} onRemove={() => remove(w)} onStatus={s => setStatus(w.id, s)} />
        ))}
      </div>

      {watches.length > 0 && (
        <p style={{ ...SUB, fontSize: 11, marginTop: 18 }}>
          Prices are what Fennec found on retailer and listing pages when it checked, and can change. Check the price, delivery and warranty with the seller before you buy. Fennec checks each active item once a week, and when the Black Friday and Boxing Day sales begin.
        </p>
      )}
    </div>
  )
}

function WatchCard({ w, rows, goal, checking, onCheck, onEdit, onRemove, onStatus }: {
  w: Watch; rows: PriceRow[]; goal: Goal | null; checking: boolean
  onCheck: () => void; onEdit: () => void; onRemove: () => void; onStatus: (s: Watch['status']) => void
}) {
  // Each check's offers, newest check first.
  const checks = useMemo(() => {
    const m = new Map<string, PriceRow[]>()
    for (const r of rows) m.set(r.checked_at, [...(m.get(r.checked_at) ?? []), r])
    return [...m.entries()].map(([at, offers]) => ({ at, offers: offers.sort((a, b) => a.price - b.price) }))
  }, [rows])
  const latest = checks[0]?.offers ?? []
  const history = checks.slice(0, 8).map(c => ({ at: c.at, low: c.offers[0].price }))
  const best = w.best_offer
  const t = w.timing
  const v = t ? VERDICT[t.verdict] : null
  // Advice from before a sale began is out of date once it's on.
  const today = todayNZ()
  const sale = saleOn(today)
  const upcoming = (t?.upcoming_sales ?? []).filter(s => !s.date || s.date > today)
  const began = w.last_checked_at ? sale && Date.parse(w.last_checked_at) < Date.parse(`${sale.starts}T00:00:00+13:00`) ? `${sale.name} sales are on`
    : (t?.upcoming_sales ?? []).filter(s => s.date && s.date <= today && w.last_checked_at! < new Date(`${s.date}T00:00:00+12:00`).toISOString()).map(s => `${s.name} has started`)[0] : undefined
  const saved = goal ? Number(goal.current_amount) : null
  const price = latest[0]?.price ?? (w.best_price !== null ? Number(w.best_price) : null)

  return (
    <div className="card" style={{ padding: 20, opacity: w.status === 'active' ? 1 : 0.7 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <p style={H2}>{w.name}</p>
          <p style={{ ...SUB, marginTop: 2 }}>
            {[w.condition === 'new' ? 'New' : w.condition === 'used' ? 'Second-hand' : 'New or second-hand', w.region, w.details].filter(Boolean).join(' · ')}
          </p>
        </div>
        <select value={w.status} onChange={e => onStatus(e.target.value as Watch['status'])} aria-label="Status"
          style={{ fontSize: 11, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text2)' }}>
          <option value="active">Checking weekly</option><option value="paused">Paused</option><option value="bought">Bought it</option>
        </select>
      </div>

      <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginTop: 14 }}>
        <Stat label="Lowest found" value={w.best_price !== null ? money(Number(w.best_price)) : '–'} sub={best ? best.retailer : undefined} />
        {latest[0] && <Stat label="Lowest this check" value={money(latest[0].price)} sub={latest[0].retailer} />}
        {w.target_price !== null && <Stat label="Your price" value={money(Number(w.target_price))}
          sub={price !== null ? (price <= Number(w.target_price) ? 'Reached' : `${money(price - Number(w.target_price))} to go`) : undefined} />}
        {t?.typical_price ? <Stat label="Usual price" value={money(t.typical_price)} /> : null}
      </div>

      {goal && price !== null && saved !== null && (
        <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 10, background: 'var(--surface2)', display: 'flex', gap: 8, alignItems: 'center' }}>
          <IconTarget size={16} style={{ color: 'var(--primary)', flexShrink: 0 }} />
          <p style={{ fontSize: 12.5 }}>
            {goal.name}: {money(saved)} saved.{' '}
            {saved >= price ? <b style={{ color: 'var(--green)' }}>Enough to buy at today's lowest price.</b> : <>At today's lowest price you're <b>{money(price - saved)}</b> short.</>}
          </p>
        </div>
      )}

      {began && w.status === 'active' && (
        <p style={{ marginTop: 14, padding: '10px 12px', borderRadius: 10, background: 'var(--primary-light)', fontSize: 13 }}>
          <b>{began}</b>, and these prices are from before then. Press Check prices for today’s.
        </p>
      )}

      {t && v && !(began && w.status === 'active') && (
        <div style={{ marginTop: 14 }}>
          <span style={{ fontSize: 11, fontWeight: 700, fontFamily: 'Syne, sans-serif', padding: '3px 8px', borderRadius: 6, color: v.color, background: v.bg }}>{v.label}</span>
          {t.summary && <p style={{ fontSize: 13, marginTop: 8, lineHeight: 1.55 }}>{t.summary}</p>}
          {(t.best_months.length > 0 || upcoming.length > 0) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {upcoming.map(s => (
                <span key={`${s.name}${s.date}`} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, border: '1px solid var(--border)', display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                  <IconCalendarEvent size={12} /> {s.name}{s.date ? `, ${fmtDate(s.date)}` : ''}
                </span>
              ))}
              {t.best_months.length > 0 && <span style={{ fontSize: 11, padding: '3px 8px', color: 'var(--text2)' }}>Usually cheapest: {t.best_months.join(', ')}</span>}
            </div>
          )}
        </div>
      )}

      {latest.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <p style={LABEL}>Prices found {fmtDate(checks[0].at)}</p>
          <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column' }}>
            {latest.map(o => (
              <div key={o.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', padding: '7px 0', borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
                <span style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 13, minWidth: 80 }}>{money(o.price)}</span>
                {o.was_price != null && Number(o.was_price) > Number(o.price) && <span style={{ fontSize: 11, color: 'var(--text3)', textDecoration: 'line-through' }}>{money(o.was_price)}</span>}
                <span style={{ fontSize: 13, fontWeight: 600 }}>{o.retailer}</span>
                <span style={{ fontSize: 12, color: 'var(--text2)', flex: 1, minWidth: 160 }}>
                  {[o.title, o.condition === 'used' ? 'second-hand' : null, o.note].filter(Boolean).join(' · ')}
                </span>
                {o.url && <a href={o.url} target="_blank" rel="noopener noreferrer nofollow" style={{ fontSize: 12, color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>View <IconExternalLink size={12} /></a>}
              </div>
            ))}
          </div>
        </div>
      )}

      {history.length > 1 && (
        <div style={{ marginTop: 14 }}>
          <p style={LABEL}>Lowest price by check</p>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6 }}>
            {history.map((h, i) => {
              const older = history[i + 1]?.low
              const diff = older !== undefined ? h.low - older : 0
              return (
                <div key={h.at} style={{ fontSize: 12 }}>
                  <span style={{ color: 'var(--text2)' }}>{fmtDate(h.at)}</span>{' '}
                  <span style={{ fontFamily: 'DM Mono, monospace', fontWeight: 600 }}>{money(h.low)}</span>
                  {diff !== 0 && <span style={{ color: diff < 0 ? 'var(--green)' : 'var(--red)', marginLeft: 4 }}>{diff < 0 ? '↓' : '↑'}{money(Math.abs(diff))}</span>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <button onClick={onCheck} disabled={checking} style={PRIMARY}>
          {checking ? <><LoadingSpinner size={12} /> Searching NZ prices… (up to a minute)</> : <><IconRefresh size={13} /> Check prices</>}
        </button>
        <button onClick={onEdit} style={BTN}>Edit</button>
        <button onClick={onRemove} style={{ ...BTN, color: 'var(--red)' }} aria-label={`Remove ${w.name}`}><IconTrash size={13} /></button>
        <span style={{ ...SUB, fontSize: 11 }}>{w.last_checked_at ? `Last checked ${fmtDate(w.last_checked_at)}` : 'Not checked yet'}</span>
      </div>
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <p style={{ fontSize: 10, color: 'var(--text3)', fontFamily: 'Syne, sans-serif', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</p>
      <p style={{ fontFamily: 'DM Mono, monospace', fontSize: 16, fontWeight: 700 }}>{value}</p>
      {sub && <p style={{ fontSize: 11, color: 'var(--text2)' }}>{sub}</p>}
    </div>
  )
}
