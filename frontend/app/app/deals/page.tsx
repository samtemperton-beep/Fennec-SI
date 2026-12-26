'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconShoppingCart, IconGasStation, IconShoppingBag, IconCards, IconGift, IconPigMoney, IconBulb, IconChevronRight, IconCalendarStats, IconSparkles, IconCopy, IconTag } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { createClient } from '@/lib/supabase'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { useDealSpend } from '@/components/deals/useDealSpend'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate, todayNZ, logSaving, isOld, type SavingKind } from '@/components/deals/shared'
import { saleOn } from '@/lib/saleDays'
import { suggestions } from '@/lib/loyalty'
import { shopping, type SpendKind } from '@/lib/dealSpend'

// Deals → Overview: savings found (logged, or estimated from deals used), what
// you spend on groceries, fuel and clothing and where (from your own
// transactions), what the latest searches found, and ways to save worked out
// from your spending. Every saving and suggestion is an estimate and says so.

const supabase = createClient()
interface Saving { id: string; kind: SavingKind; amount: number; note: string | null; saved_on: string; estimated: boolean; source?: 'manual' | 'deal' | 'auto' }
interface Review {
  headline: string; summary: string; tries: { title: string; detail: string }[]
  numbers: { month: string; kinds: { kind: SpendKind; total: number; usual: number | null; top: { store: string; total: number }[] }[]; saved: number; spotted: number; mirrors?: { name: string; gain: number; year: number }[] }
}
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-NZ', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const prevMonth = () => { const d = new Date(`${todayNZ().slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7) }
const KIND_LABEL: Record<SavingKind, string> = { grocery: 'Groceries', fuel: 'Fuel', clothing: 'Clothing', loyalty: 'Loyalty', competition: 'Competitions', other: 'Other' }
const SECTIONS: { kind: SpendKind; label: string; href: string; icon: typeof IconShoppingCart }[] = [
  { kind: 'grocery', label: 'Groceries', href: '/app/deals/groceries', icon: IconShoppingCart },
  { kind: 'fuel', label: 'Fuel', href: '/app/deals/fuel', icon: IconGasStation },
  { kind: 'clothing', label: 'Shopping', href: '/app/deals/shopping', icon: IconShoppingBag },
]

export default function DealsOverview() {
  const spend = useDealSpend(180)
  const [savings, setSavings] = useState<Saving[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [found, setFound] = useState<Record<SpendKind, { count: number; cheapest: number | null }>>({ grocery: { count: 0, cheapest: null }, fuel: { count: 0, cheapest: null }, clothing: { count: 0, cheapest: null } })
  const [fuelAvg, setFuelAvg] = useState<number | null>(null)
  const [nextSale, setNextSale] = useState<{ name: string; date: string | null } | null>(null)
  const [joined, setJoined] = useState<string[]>([])
  const [won, setWon] = useState(0)
  const [logOpen, setLogOpen] = useState(false)
  const [entry, setEntry] = useState({ kind: 'grocery' as SavingKind, amount: '', note: '', exact: true })
  const [review, setReview] = useState<{ month: string; review: Review } | null>(null)
  const [reviewReady, setReviewReady] = useState(true) // false before deals_review_migration.sql
  const [writing, setWriting] = useState(false)

  async function loadReview() {
    const { data, error } = await supabase.from('savings_reviews').select('month, review').order('month', { ascending: false }).limit(3)
    if (error) { setReviewReady(false); return }
    const r = ((data ?? []) as any[]).find(x => !x.review?.empty)
    setReview(r ? { month: r.month, review: r.review } : null)
  }
  async function writeReview() {
    setWriting(true)
    try { await api.writeSavingsReview(prevMonth()); await loadReview(); await load() } catch (e: any) { toast.error(e.message) }
    setWriting(false)
  }

  async function load() {
    const year = todayNZ().slice(0, 4)
    const [s, d, p, l, w] = await Promise.all([
      supabase.from('savings_log').select('*').gte('saved_on', `${year}-01-01`).order('saved_on', { ascending: false }).limit(500),
      supabase.from('local_deals').select('kind, price, item, status, valid_until, found_at').in('status', ['new', 'saved']),
      supabase.from('local_deal_prefs').select('fuel_summary, clothing_upcoming').maybeSingle(),
      supabase.from('loyalty_cards').select('program'),
      supabase.from('competitions').select('won_value, won_on').eq('status', 'won').gte('won_on', `${year}-01-01`),
    ])
    if (s.error && /savings_log/.test(s.error.message)) { setMissing(true); setSavings([]); return }
    setSavings((s.data ?? []) as Saving[])
    const today = todayNZ()
    const f = { grocery: { count: 0, cheapest: null as number | null }, fuel: { count: 0, cheapest: null as number | null }, clothing: { count: 0, cheapest: null as number | null } }
    for (const x of (d.data ?? []) as any[]) {
      if ((x.kind === 'clothing' && x.item) || (x.valid_until && x.valid_until < today) || isOld(x)) continue
      if (x.kind === 'grocery' && !x.item) continue
      f[x.kind as SpendKind].count++
      if (x.kind === 'fuel' && x.price !== null) f.fuel.cheapest = Math.min(f.fuel.cheapest ?? 99, Number(x.price))
    }
    setFound(f)
    setFuelAvg((p.data as any)?.fuel_summary?.area_average ?? null)
    setNextSale(((p.data as any)?.clothing_upcoming ?? []).find((u: any) => !u.date || u.date > today) ?? null)
    setJoined(((l.data ?? []) as any[]).map(x => x.program))
    setWon(((w.data ?? []) as any[]).reduce((t, x) => t + Number(x.won_value ?? 0), 0))
  }
  useEffect(() => { load(); loadReview() }, [])

  async function addSaving() {
    if (await logSaving(entry.kind, Number(entry.amount), entry.note.trim() || null, !entry.exact)) {
      setEntry({ kind: entry.kind, amount: '', note: '', exact: true }); setLogOpen(false); load()
    }
  }

  const sale = saleOn(todayNZ())
  const shop = spend ? shopping(spend) : null
  const total = (savings ?? []).reduce((t, s) => t + Number(s.amount), 0)
  const byKind = (savings ?? []).reduce<Record<string, number>>((m, s) => ({ ...m, [s.kind]: (m[s.kind] ?? 0) + Number(s.amount) }), {})
  const anyEstimated = (savings ?? []).some(s => s.estimated)

  // Ways to save, from the last six months of spending. All estimates.
  const ideas: { title: string; body: string; href: string; yearly: number | null }[] = []
  if (spend) {
    const g = spend.byKind.grocery
    const dearerStores = g.stores.filter(s => (s.store === 'Woolworths' || s.store === 'New World') && s.total > 0)
    const dearer = dearerStores.reduce((t, s) => t + s.total, 0)
    const dearerMonthly = dearer / spend.days * 30.44
    if (dearerMonthly > 100) {
      const yearly = dearerMonthly * 12 * 0.05
      ideas.push({ title: `Try Pak'nSave for your big shops: about ${nzd(yearly)} a year`, href: '/app/deals/groceries', yearly,
        body: `You spend about ${nzd(dearerMonthly)} a month at ${dearerStores.map(s => s.store).join(' and ')}. Independent comparisons put Pak'nSave about 5–6% cheaper on the same items. Member prices and specials can close the gap, so compare your own list on Groceries.` })
    }
    const f = spend.byKind.fuel
    if (f.perMonth > 0 && fuelAvg && found.fuel.cheapest && fuelAvg - found.fuel.cheapest > 0.03) {
      const litres = f.perMonth / fuelAvg
      const yearly = litres * (fuelAvg - found.fuel.cheapest) * 12
      ideas.push({ title: `Fill up at the cheapest station near you: about ${nzd(yearly)} a year`, href: '/app/deals/fuel', yearly,
        body: `About ${Math.round(litres)} L a month at ${Math.round((fuelAvg - found.fuel.cheapest) * 100)}c/L under the typical local price. Worth it when it's on your way.` })
    }
    const byStore = new Map<string, number>()
    for (const k of ['grocery', 'fuel', 'clothing'] as SpendKind[]) for (const s of spend.byKind[k].stores) byStore.set(s.store, (byStore.get(s.store) ?? 0) + s.total)
    for (const p of suggestions(byStore, joined).slice(0, 3)) {
      ideas.push({ title: `Join ${p.name}`, href: '/app/deals/loyalty', yearly: null, body: `You've spent ${nzd(p.spend)} at ${p.stores.filter(s => byStore.has(s)).join(' and ')} in six months. ${p.what}` })
    }
    if (nextSale && !sale && shop && shop.perMonth > 30) {
      ideas.push({ title: `Hold bigger buys for ${nextSale.name}${nextSale.date ? ` (${niceDate(nextSale.date)})` : ''}`, href: '/app/deals/shopping', yearly: null,
        body: `You spend about ${nzd(shop.perMonth)} a month on clothing, home, electronics and outdoor gear. Buying what isn't urgent in the big sales usually saves 20–40%.` })
    }
  }

  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Deals</h1>
      <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, marginBottom: 20, maxWidth: 640 }}>
        Find and track savings: local grocery specials, fuel prices and shop sales, your loyalty programmes, and competitions and freebies. Worked out from what you actually spend.
      </p>

      {missing && (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}><p style={H2}>One database update needed</p><p style={{ ...SUB, marginTop: 6 }}>Run deals_local_migration.sql in the Supabase SQL Editor, then reload.</p></div>
      )}

      {sale && !missing && (
        <div className="card" style={{ padding: 20, marginBottom: 20, borderLeft: '3px solid var(--primary)' }}>
          <p style={{ ...H2, display: 'flex', alignItems: 'center', gap: 6 }}><IconTag size={16} /> {sale.name} sales are on</p>
          <p style={{ ...SUB, marginTop: 4 }}>
            {shop && shop.perMonth > 0 ? `You usually spend about ${nzd(shop.perMonth)} a month on clothing, home, electronics and outdoor gear, so that’s a handy limit to keep to. ` : ''}Worth it for things you already planned to buy.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <Link href="/app/deals/shopping" style={{ ...PRIMARY, textDecoration: 'none' }}>See sales{found.clothing.count ? ` (${found.clothing.count})` : ''}</Link>
            <Link href="/app/finance/deals" style={{ ...BTN, textDecoration: 'none' }}>Check my big buys</Link>
            <Link href="/app/deals/community" style={{ ...BTN, textDecoration: 'none' }}>Share a deal you’ve seen</Link>
          </div>
        </div>
      )}

      {/* Monthly review */}
      {reviewReady && !missing && (
        <div className="card" style={{ padding: 20, marginBottom: 20, borderLeft: '3px solid var(--primary)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <p style={{ ...LABEL, display: 'flex', alignItems: 'center', gap: 5 }}><IconCalendarStats size={13} /> {review ? `${monthName(review.month)} review` : 'Monthly review'}</p>
              {review ? <>
                <p style={{ ...H2, marginTop: 4 }}>{review.review.headline}</p>
                <p style={{ fontSize: 13, marginTop: 6, lineHeight: 1.55 }}>{review.review.summary}</p>
              </> : <p style={{ ...SUB, marginTop: 4 }}>On the 1st of each month Fennec looks back at your groceries, fuel and clothing against your usual, the savings you made, and a few things to try.</p>}
            </div>
            {(!review || review.month !== prevMonth()) && (
              <button onClick={writeReview} disabled={writing} style={BTN}>{writing ? <><LoadingSpinner size={12} /> Writing…</> : `Write ${monthName(prevMonth())}’s now`}</button>
            )}
          </div>
          {review && (
            <>
              <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 12 }}>
                {review.review.numbers.kinds.filter(k => k.total > 0 || (k.usual ?? 0) > 0).map(k => {
                  const diff = k.usual ? k.total - k.usual : null
                  return (
                    <div key={k.kind}>
                      <p style={{ ...LABEL, fontSize: 10 }}>{k.kind === 'grocery' ? 'Groceries' : k.kind === 'fuel' ? 'Fuel' : 'Clothing'}</p>
                      <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 16 }}>{nzd(k.total)}</p>
                      {diff !== null && <p style={{ fontSize: 11, color: diff > 0 ? '#b77f00' : 'var(--green)' }}>{diff > 0 ? '▲' : '▼'} {nzd(Math.abs(diff))} vs usual</p>}
                    </div>
                  )
                })}
                {review.review.numbers.saved > 0 && <div><p style={{ ...LABEL, fontSize: 10 }}>Saved</p><p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 16, color: 'var(--green)' }}>≈ {nzd(review.review.numbers.saved)}</p></div>}
              </div>
              {!!review.review.numbers.mirrors?.length && (() => {
                const ms = review.review.numbers.mirrors!
                const best = ms[0]
                return (
                  <Link href="/app/finance/mirrors" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, padding: '10px 12px', borderRadius: 10, background: 'var(--surface2, var(--bg))', border: '1px solid var(--border)', color: 'inherit', textDecoration: 'none' }}>
                    <IconCopy size={16} style={{ flexShrink: 0, color: 'var(--primary)' }} />
                    <span style={{ fontSize: 13, flex: 1 }}>
                      <b>Your mirrors in {monthName(review.month).split(' ')[0]}:</b>{' '}
                      {best.gain > 0
                        ? <>“{best.name}” would have been {nzd(best.gain)} better off than you this month{ms.length > 1 ? ` (best of ${ms.length})` : ''}.</>
                        : ms.length > 1 ? <>you beat all {ms.length} of them this month.</> : <>you beat “{best.name}” by {nzd(-best.gain)} this month.</>}
                      {ms.length > 1 && <span style={{ color: 'var(--text2)' }}> {ms.slice(1).map(m => `${m.name} ${m.gain >= 0 ? '+' : '−'}${nzd(Math.abs(m.gain))}`).join(' · ')}</span>}
                    </span>
                    <IconChevronRight size={14} style={{ flexShrink: 0, color: 'var(--text2)' }} />
                  </Link>
                )
              })()}
              {review.review.tries.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <p style={{ ...SUB, fontWeight: 700 }}>To try this month</p>
                  {review.review.tries.map((t, i) => (
                    <p key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--border)' }}><b>{t.title}.</b> <span style={{ color: 'var(--text2)' }}>{t.detail}</span></p>
                  ))}
                </div>
              )}
              <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Written by AI from your monthly totals by store (not your transaction details). Savings are estimates; not financial advice.</p>
            </>
          )}
        </div>
      )}

      {/* Savings found */}
      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <p style={{ ...LABEL, display: 'flex', alignItems: 'center', gap: 5 }}><IconPigMoney size={13} /> Saved this year</p>
            <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 30, color: 'var(--green)' }}>{savings === null ? '…' : nzd(total)}</p>
            <p style={{ ...SUB, fontSize: 11 }}>
              {Object.entries(byKind).map(([k, v]) => `${KIND_LABEL[k as SavingKind]} ${nzd(v)}`).join(' · ') || 'Nothing logged yet. Press “Used it” on a deal, or log a saving.'}
              {anyEstimated ? ' · includes estimates' : ''}
              {(savings ?? []).some(s => s.source === 'auto') ? ' · ✦ spotted by Fennec from changes in where you shop' : ''}
            </p>
            {won > 0 && <p style={{ ...SUB, fontSize: 11 }}><IconGift size={11} style={{ verticalAlign: -1 }} /> Plus {nzd(won)} in competition prizes.</p>}
          </div>
          {!logOpen && <button onClick={() => setLogOpen(true)} style={BTN} disabled={missing}>Log a saving</button>}
        </div>
        {logOpen && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
            <select value={entry.kind} onChange={e => setEntry(x => ({ ...x, kind: e.target.value as SavingKind }))} style={{ ...inp, width: 'auto' }}>
              {(Object.keys(KIND_LABEL) as SavingKind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <input type="number" min="0" step="0.01" value={entry.amount} onChange={e => setEntry(x => ({ ...x, amount: e.target.value }))} placeholder="$ saved" style={{ ...inp, width: 110 }} />
            <input value={entry.note} onChange={e => setEntry(x => ({ ...x, note: e.target.value }))} maxLength={200} placeholder="What, e.g. used fuel docket" style={{ ...inp, flex: 1, minWidth: 180 }} />
            <label style={{ ...SUB, display: 'inline-flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={entry.exact} onChange={e => setEntry(x => ({ ...x, exact: e.target.checked }))} /> Exact amount</label>
            <button onClick={addSaving} style={PRIMARY}>Add</button>
            <button onClick={() => setLogOpen(false)} style={BTN}>Cancel</button>
          </div>
        )}
        {savings && savings.length > 0 && (
          <div style={{ marginTop: 12 }}>
            {savings.slice(0, 5).map(s => (
              <div key={s.id} style={{ display: 'flex', gap: 10, fontSize: 12, padding: '5px 0', borderTop: '1px solid var(--border)' }}>
                <span style={{ width: 54, color: 'var(--text3)' }}>{niceDate(s.saved_on)}</span>
                <span style={{ flex: 1 }}>{s.source === 'auto' && <IconSparkles size={11} style={{ color: 'var(--primary)', verticalAlign: -1, marginRight: 4 }} />}{s.note ?? KIND_LABEL[s.kind]}</span>
                <span style={{ fontFamily: 'DM Mono, monospace' }}>{s.estimated ? '≈ ' : ''}{nzd(Number(s.amount), true)}</span>
                <button onClick={async () => { const { error } = await supabase.from('savings_log').delete().eq('id', s.id); if (error) toast.error(error.message); else load() }}
                  style={{ border: 'none', background: 'none', color: 'var(--text3)', cursor: 'pointer', fontSize: 11 }} aria-label="Remove">Remove</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Where your money goes */}
      <p style={{ ...LABEL, marginBottom: 10 }}>What you spend (last 6 months)</p>
      <div className="grid grid-cols-1 md:grid-cols-3" style={{ gap: 14, marginBottom: 20 }}>
        {SECTIONS.map(({ kind, label, href, icon: I }) => {
          const k = kind === 'clothing' ? shop : spend?.byKind[kind]
          const f = found[kind]
          return (
            <Link key={kind} href={href} className="card" style={{ padding: 16, textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><I size={16} /> {label} <IconChevronRight size={14} style={{ marginLeft: 'auto', color: 'var(--text3)' }} /></p>
              {!spend ? <LoadingSpinner size={14} /> : (
                <>
                  <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>{nzd(k!.perMonth)}<span style={{ fontSize: 11, color: 'var(--text2)', fontWeight: 400 }}> / month</span></p>
                  <p style={{ ...SUB, fontSize: 11 }}>{k!.stores.length ? `Mostly ${k!.stores.slice(0, 2).map(s => s.store).join(' and ')}` : 'No spending found here yet'}</p>
                </>
              )}
              <p style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 600 }}>
                {kind === 'fuel' && f.cheapest ? `Cheapest near you: $${f.cheapest.toFixed(3)}/L` : f.count ? `${f.count} ${kind === 'grocery' ? `special${f.count === 1 ? '' : 's'} on your items` : kind === 'clothing' ? `sale${f.count === 1 ? '' : 's'} on now` : `price${f.count === 1 ? '' : 's'} found`}` : 'Set up and search'}
              </p>
            </Link>
          )
        })}
      </div>

      {/* Ways to save */}
      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <p style={{ ...H2, display: 'flex', alignItems: 'center', gap: 6 }}><IconBulb size={16} /> Ways to save</p>
        {!spend ? <LoadingSpinner size={16} /> : ideas.length === 0 ? (
          <p style={{ ...SUB, marginTop: 6 }}>Nothing stands out yet. As Fennec finds fuel prices and learns where you shop, ideas will show here.</p>
        ) : ideas.map((x, i) => (
          <Link key={i} href={x.href} style={{ display: 'block', padding: '10px 0', borderTop: i ? '1px solid var(--border)' : 'none', marginTop: i ? 0 : 8, textDecoration: 'none', color: 'inherit' }}>
            <p style={{ fontWeight: 700, fontSize: 13 }}>{x.title}</p>
            <p style={SUB}>{x.body}</p>
          </Link>
        ))}
        <p style={{ ...SUB, fontSize: 11, marginTop: 10 }}>
          Estimates from your own transactions and public price comparisons, not financial advice. Your spending is worked out inside Fennec and isn’t sent anywhere.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 14 }}>
        <Link href="/app/deals/loyalty" className="card" style={{ padding: 16, textDecoration: 'none', color: 'inherit' }}>
          <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><IconCards size={16} /> Loyalty</p>
          <p style={SUB}>{joined.length ? `${joined.length} programme${joined.length === 1 ? '' : 's'} in your wallet.` : 'Keep track of your programmes, points and expiry dates.'}</p>
        </Link>
        <Link href="/app/deals/competitions" className="card" style={{ padding: 16, textDecoration: 'none', color: 'inherit' }}>
          <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><IconGift size={16} /> Competitions & freebies</p>
          <p style={SUB}>Competitions worth entering, birthday rewards, samples and free events.</p>
        </Link>
      </div>
    </div>
  )
}
