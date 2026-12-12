'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconExternalLink, IconThumbUp, IconX, IconCheck, IconFlag, IconTrash, IconTrophy, IconShare, IconMapPin } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { badgeById } from '@/lib/rewards'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate, todayNZ, logSaving, type SavingKind } from './shared'

// Deals → Community (and the Deals filter on the Community page): deals Fennec
// users shared near you, "still on?" checks, Used it (which credits the sharer),
// a share form, your points and badges, and this month's top sharers nearby.

type Kind = 'grocery' | 'fuel' | 'clothing' | 'other'
export interface CommunityDeal {
  id: string; kind: Kind; title: string; store: string; price: number | null; was_price: number | null; unit: string | null
  url: string | null; note: string | null; area_label: string | null; km: number; expires_on: string; created_at: string; confirmed_at: string | null
  still_on: number; gone: number; used_count: number; helped_save: number; by: string | null; mine: boolean; my: string[]
}
interface Data {
  area: string | null; deals: CommunityDeal[]
  leaders: { username: string; shares: number; reports: number; used: number; points: number }[]
  me: { shared: number; helped_save: number; used: number; points: number; badges: string[] }
}
const KIND_LABEL: Record<Kind, string> = { grocery: 'Groceries', fuel: 'Fuel', clothing: 'Clothing', other: 'Other' }
const ago = (iso: string) => {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3600_000)
  return h < 1 ? 'just now' : h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** What a share form starts with, e.g. from a deal Fennec's search found. */
export interface SharePrefill { kind?: Kind; title?: string; store?: string; price?: number | null; was_price?: number | null; unit?: string | null; url?: string | null; expires_on?: string | null; local_deal_id?: string }

export function ShareDealForm({ prefill, onDone, onCancel }: { prefill?: SharePrefill; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({
    kind: prefill?.kind ?? 'grocery' as Kind, title: prefill?.title ?? '', store: prefill?.store ?? '',
    price: prefill?.price != null ? String(prefill.price) : '', was_price: prefill?.was_price != null ? String(prefill.was_price) : '',
    unit: prefill?.unit ?? '', url: prefill?.url ?? '', expires_on: prefill?.expires_on ?? addDays(todayNZ(), 7), note: '', anonymous: false,
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  async function send() {
    setBusy(true)
    try {
      await api.shareDeal({
        kind: f.kind, title: f.title, store: f.store, price: f.price === '' ? null : Number(f.price), was_price: f.was_price === '' ? null : Number(f.was_price),
        unit: f.unit || null, url: f.url || null, expires_on: f.expires_on, note: f.note || null, show_name: !f.anonymous, local_deal_id: prefill?.local_deal_id,
      })
      toast.success('Shared with Fennec users near you. Thanks! +10 points')
      onDone()
    } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }
  const field = (label: string, el: React.ReactNode, width?: number) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, ...(width ? { width } : { flex: 1, minWidth: 180 }) }}><span style={LABEL}>{label}</span>{el}</label>
  )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {(Object.keys(KIND_LABEL) as Kind[]).map(k => (
          <button key={k} onClick={() => set('kind', k)} style={f.kind === k ? PRIMARY : BTN}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {field('What’s the deal', <input value={f.title} maxLength={120} onChange={e => set('title', e.target.value)} placeholder={f.kind === 'fuel' ? 'e.g. 91 at 25c off with the app' : 'e.g. Anchor butter 500g'} style={inp} />)}
        {field('Store', <input value={f.store} maxLength={60} onChange={e => set('store', e.target.value)} placeholder="e.g. Pak'nSave Bayfair" style={inp} />)}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {field('Price', <input type="number" min="0" step="0.01" value={f.price} onChange={e => set('price', e.target.value)} placeholder="$" style={inp} />, 110)}
        {field('Usually', <input type="number" min="0" step="0.01" value={f.was_price} onChange={e => set('was_price', e.target.value)} placeholder="optional" style={inp} />, 110)}
        {field('Per', <input value={f.unit} maxLength={30} onChange={e => set('unit', e.target.value)} placeholder="each, kg, L" style={inp} />, 110)}
        {field('Until', <input type="date" value={f.expires_on} min={todayNZ()} max={addDays(todayNZ(), 60)} onChange={e => set('expires_on', e.target.value)} style={inp} />, 150)}
      </div>
      {field('Link (optional)', <input value={f.url} maxLength={500} onChange={e => set('url', e.target.value)} placeholder="https://…" style={inp} />)}
      {field('Anything to know (optional)', <input value={f.note} maxLength={300} onChange={e => set('note', e.target.value)} placeholder="e.g. limit 2 per customer, members only" style={inp} />)}
      <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
        <input type="checkbox" checked={f.anonymous} onChange={e => set('anonymous', e.target.checked)} /> Share anonymously (no username shown, and not on the leaderboard)
      </label>
      <p style={{ ...SUB, fontSize: 11 }}>Fennec users within 25 km of your area see it until the date above, or until a few people say it’s gone. Only share deals anyone can get, and no referral links.</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={send} disabled={busy || f.title.trim().length < 3 || f.store.trim().length < 2} style={PRIMARY}>{busy ? 'Sharing…' : 'Share'}</button>
        <button onClick={onCancel} style={BTN}>Cancel</button>
      </div>
    </div>
  )
}

export function CommunityDeals({ compact = false }: { compact?: boolean }) {
  const [data, setData] = useState<Data | null>(null)
  const [missing, setMissing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [kind, setKind] = useState<Kind | 'all'>('all')
  const [using, setUsing] = useState<CommunityDeal | null>(null)
  const [saved, setSaved] = useState('')

  const load = () => api.communityDeals().then(d => setData(d as Data), (e: Error) => { if (/migration/.test(e.message)) setMissing(true); setData({ area: null, deals: [], leaders: [], me: { shared: 0, helped_save: 0, used: 0, points: 0, badges: [] } }) })
  useEffect(() => { load() }, [])

  async function act(d: CommunityDeal, action: 'still_on' | 'gone' | 'report') {
    let reason: string | null = null
    if (action === 'report') {
      reason = window.prompt('What’s wrong with it? (spam, misleading, not a real deal…)')
      if (reason === null) return
    }
    try {
      const r = await api.actOnDeal(d.id, action, reason ? { reason } : {})
      toast.success(action === 'report' ? 'Thanks, reported.' : action === 'still_on' ? 'Thanks for checking! +2 points' : r.status === 'gone' ? 'Thanks, it’s been taken down.' : 'Thanks, noted. +2 points')
      load()
    } catch (e: any) { toast.error(e.message) }
  }
  async function confirmUsed() {
    if (!using) return
    const amount = Number(saved)
    const kindFor: Record<Kind, SavingKind> = { grocery: 'grocery', fuel: 'fuel', clothing: 'clothing', other: 'other' }
    if (!(await logSaving(kindFor[using.kind], amount, `${using.title} at ${using.store} (shared by ${using.by ?? 'a Fennec user'})`, true))) return
    try { if (!using.mine) await api.actOnDeal(using.id, 'used', { amount }) } catch (e: any) { toast.error(e.message) }
    setUsing(null); load()
  }
  async function remove(d: CommunityDeal) {
    if (!window.confirm('Remove this deal you shared?')) return
    try { await api.removeCommunityDeal(d.id); load() } catch (e: any) { toast.error(e.message) }
  }

  if (!data) return <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><LoadingSpinner size={24} /></div>
  if (missing) return <div className="card" style={{ padding: 20 }}><p style={H2}>One database update needed</p><p style={{ ...SUB, marginTop: 6 }}>Run deals_community_migration.sql in the Supabase SQL Editor, then reload.</p></div>
  const shown = data.deals.filter(d => kind === 'all' || d.kind === kind)
  const counts = (k: Kind) => data.deals.filter(d => d.kind === k).length

  return (
    <div>
      {!compact && (
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <div>
            <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Community deals</h1>
            <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, maxWidth: 620 }}>
              Deals Fennec users found near {data.area ?? 'you'}. Share the good ones you spot, say whether others’ are still on, and earn points and badges when your finds help people save.
            </p>
          </div>
          {data.area && !sharing && <button onClick={() => setSharing(true)} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}><IconShare size={14} /> Share a deal</button>}
        </div>
      )}

      {!data.area ? (
        <div className="card" style={{ padding: 20, marginBottom: 16 }}>
          <p style={H2}>Where are you?</p>
          <p style={{ ...SUB, marginTop: 4 }}>Add your town or suburb on <Link href="/app/deals/groceries" style={{ color: 'var(--primary)' }}>Groceries</Link> or <Link href="/app/deals/fuel" style={{ color: 'var(--primary)' }}>Fuel</Link> to see and share deals near you.</p>
        </div>
      ) : <>
        {/* You */}
        <div className="card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'center' }}>
          <div><p style={{ ...LABEL, fontSize: 10 }}>Your sharing points</p><p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>{data.me.points}</p></div>
          <div><p style={{ ...LABEL, fontSize: 10 }}>Deals shared</p><p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>{data.me.shared}</p></div>
          <div><p style={{ ...LABEL, fontSize: 10 }}>You helped others save</p><p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20, color: data.me.helped_save ? 'var(--green)' : undefined }}>{nzd(data.me.helped_save, true)}</p></div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <p style={{ ...LABEL, fontSize: 10 }}>Badges</p>
            <p style={{ fontSize: 13 }}>{data.me.badges.length ? data.me.badges.map(id => { const b = badgeById(id); return b ? `${b.icon} ${b.name}` : id }).join(' · ') : <span style={SUB}>Share your first deal for 🏷️ Deal Spotter</span>}</p>
          </div>
          {compact && !sharing && <button onClick={() => setSharing(true)} style={PRIMARY}><IconShare size={13} /> Share a deal</button>}
        </div>

        {sharing && (
          <div className="card" style={{ padding: 20, marginBottom: 16 }}>
            <p style={{ ...H2, marginBottom: 10 }}>Share a deal near {data.area}</p>
            <ShareDealForm onDone={() => { setSharing(false); load() }} onCancel={() => setSharing(false)} />
          </div>
        )}

        <div style={{ gap: 16 }} className={compact ? 'grid grid-cols-1' : 'grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_260px]'}>
          <div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              <button onClick={() => setKind('all')} style={kind === 'all' ? PRIMARY : BTN}>All ({data.deals.length})</button>
              {(Object.keys(KIND_LABEL) as Kind[]).filter(k => counts(k)).map(k => (
                <button key={k} onClick={() => setKind(k)} style={kind === k ? PRIMARY : BTN}>{KIND_LABEL[k]} ({counts(k)})</button>
              ))}
            </div>
            {shown.length === 0 ? (
              <div className="card" style={{ textAlign: 'center', padding: 32 }}>
                <p style={{ color: 'var(--text2)', fontSize: 14 }}>No deals shared near you yet. Be the first: spot a good special, share it, and earn 🏷️ Deal Spotter.</p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {shown.map(d => <DealCard key={d.id} d={d} onAct={act} onUse={() => { setSaved(d.was_price && d.price !== null ? Math.max(0, d.was_price - d.price).toFixed(2) : ''); setUsing(d) }} onRemove={remove} />)}
              </div>
            )}
            <p style={{ ...SUB, fontSize: 11, marginTop: 10 }}>Shared by Fennec users; Fennec doesn’t check them. Prices and stock change, so check before you go. Fuel prices people saw are on <Link href="/app/deals/fuel" style={{ color: 'var(--primary)' }}>Fuel</Link>.</p>
          </div>

          {/* Top sharers */}
          <div className="card" style={{ padding: 16, alignSelf: 'start' }}>
            <p style={{ ...H2, fontSize: 14, display: 'flex', gap: 6, alignItems: 'center' }}><IconTrophy size={15} /> Top sharers near you</p>
            <p style={{ ...SUB, fontSize: 11 }}>This month, within 25 km. Points for deals and fuel prices shared with a username, and when people use them.</p>
            {data.leaders.length === 0 ? <p style={{ ...SUB, marginTop: 8 }}>Nobody yet this month. Your first share puts you on top.</p> : (
              <div style={{ marginTop: 8 }}>
                {data.leaders.map((l, i) => (
                  <div key={l.username} style={{ display: 'flex', gap: 8, padding: '5px 0', borderTop: i ? '1px solid var(--border)' : 'none', fontSize: 13, alignItems: 'baseline' }}>
                    <span style={{ width: 22, fontWeight: 700, color: i < 3 ? 'var(--accent)' : 'var(--text2)' }}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 600 }}>{l.username}</span>
                    <span style={{ ...SUB, fontSize: 11 }}>{l.shares + l.reports} shared{l.used ? ` · ${l.used} used` : ''}</span>
                    <span style={{ fontFamily: 'DM Mono, monospace', width: 40, textAlign: 'right' }}>{l.points}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </>}

      {using && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16 }} onClick={() => setUsing(null)}>
          <div className="card" style={{ padding: 20, maxWidth: 400, width: '100%' }} onClick={e => e.stopPropagation()}>
            <p style={H2}>Nice! How much did it save you?</p>
            <p style={{ ...SUB, marginTop: 4 }}>{using.title} at {using.store}. {using.was_price ? 'The guess is the price drop.' : 'A rough guess is fine.'}{!using.mine ? ` It’s added to your savings, and ${using.by ?? 'the person who shared it'} gets the credit for helping.` : ''}</p>
            <input type="number" min="0" step="0.01" value={saved} onChange={e => setSaved(e.target.value)} placeholder="$" style={{ ...inp, marginTop: 10 }} autoFocus />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button onClick={confirmUsed} style={PRIMARY}>Add to my savings</button>
              <button onClick={() => setUsing(null)} style={BTN}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DealCard({ d, onAct, onUse, onRemove }: { d: CommunityDeal; onAct: (d: CommunityDeal, a: 'still_on' | 'gone' | 'report') => void; onUse: () => void; onRemove: (d: CommunityDeal) => void }) {
  const off = d.was_price && d.price !== null && d.was_price > d.price ? Math.round((1 - d.price / d.was_price) * 100) : null
  const used = d.my.includes('used')
  return (
    <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <p style={{ fontWeight: 700, fontSize: 14 }}>{d.title}</p>
          <p style={{ ...SUB, fontSize: 11 }}>
            <IconMapPin size={11} style={{ verticalAlign: -1 }} /> {d.store} · {d.km} km · {KIND_LABEL[d.kind]} · shared {ago(d.created_at)} by {d.mine ? 'you' : d.by ?? 'a Fennec user'}
          </p>
        </div>
        {d.price !== null && (
          <div style={{ textAlign: 'right' }}>
            <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 15 }}>{nzd(d.price, true)}</p>
            <p style={{ ...SUB, fontSize: 10 }}>{d.unit ?? ''}{d.was_price ? <> · <s>{nzd(d.was_price, true)}</s></> : null}{off ? <b style={{ color: 'var(--green)' }}> · {off}% off</b> : null}</p>
          </div>
        )}
      </div>
      {d.note && <p style={{ fontSize: 12 }}>{d.note}</p>}
      <p style={{ ...SUB, fontSize: 11 }}>
        Until {niceDate(d.expires_on)}
        {d.confirmed_at ? ` · still on ${ago(d.confirmed_at)}` : ''}
        {d.still_on || d.gone ? ` · ${d.still_on} say still on${d.gone ? `, ${d.gone} say gone` : ''}` : ''}
        {d.used_count ? ` · used by ${d.used_count}, saving about ${nzd(d.helped_save, true)}` : ''}
      </p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {d.url && <a href={d.url} target="_blank" rel="noopener noreferrer nofollow ugc" style={{ ...BTN, textDecoration: 'none' }}>Open <IconExternalLink size={12} /></a>}
        {used ? <span style={{ ...SUB, fontWeight: 700, color: 'var(--green)', alignSelf: 'center' }}>Used ✓</span>
          : <button onClick={onUse} style={BTN}><IconCheck size={12} /> Used it</button>}
        {!d.mine && <>
          <button onClick={() => onAct(d, 'still_on')} style={{ ...BTN, ...(d.my.includes('still_on') ? { borderColor: 'var(--green)', color: 'var(--green)' } : {}) }}><IconThumbUp size={12} /> Still on</button>
          <button onClick={() => onAct(d, 'gone')} style={{ ...BTN, ...(d.my.includes('gone') ? { borderColor: '#b77f00', color: '#b77f00' } : {}) }}><IconX size={12} /> Gone</button>
          <button onClick={() => onAct(d, 'report')} disabled={d.my.includes('report')} title="Report" aria-label="Report this deal" style={{ ...BTN, color: 'var(--text2)' }}><IconFlag size={12} /></button>
        </>}
        {d.mine && <button onClick={() => onRemove(d)} title="Remove" aria-label="Remove your deal" style={{ ...BTN, color: 'var(--text2)' }}><IconTrash size={12} /></button>}
      </div>
    </div>
  )
}
