'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { IconGift, IconSearch, IconExternalLink, IconBookmark, IconCheck, IconX, IconX as IconRemove } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { EntryDetailsCard } from '@/components/competitions/EntryDetailsCard'
import { CompEmailsCard } from '@/components/competitions/CompEmailsCard'

// Finance → Competitions (deals_migration.sql). What someone likes, and the NZ
// competitions Fennec finds for them each week, scored for whether they're
// worth entering. Saved ones get a reminder two days before they close.
// Entry details fill forms through a bookmark, and promoter emails to the
// +comps address can be unsubscribed after the draw (competition_entry_migration.sql).

const supabase = createClient()
const money = (n: number) => n.toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 0 })
const todayNZ = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })
const daysUntil = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${todayNZ()}T12:00:00Z`)) / 86_400_000)
const H2: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16 }
const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }
const LABEL: React.CSSProperties = { fontSize: 11, fontFamily: 'Syne, sans-serif', fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.06em' }
const BTN: React.CSSProperties = { padding: '6px 11px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }
const PRIMARY: React.CSSProperties = { ...BTN, background: 'var(--primary)', color: 'white', border: 'none' }
const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, outline: 'none', width: '100%' }

interface Prefs { likes: string[]; avoid: string[]; region: string | null; min_prize: number; allow_purchase: boolean; allow_social: boolean; active: boolean; last_searched_at: string | null }
interface Comp {
  id: string; title: string; host: string | null; prize: string | null; prize_value: number | null; closes_on: string | null; url: string
  entry_method: 'form' | 'social' | 'purchase' | 'skill' | 'other' | null; purchase_required: boolean | null
  worth_score: number | null; why: string | null; status: 'new' | 'saved' | 'entered' | 'skipped'; found_at: string
  draw_on?: string | null; entered_on?: string | null; entry_email?: string | null
  phone_shared?: boolean; phone_stopped_at?: string | null
}
type Tab = 'new' | 'saved' | 'entered'

const DEFAULT_PREFS: Prefs = { likes: [], avoid: [], region: null, min_prize: 0, allow_purchase: false, allow_social: true, active: true, last_searched_at: null }
const IDEAS = ['Travel', 'Outdoors & camping', 'Tech & gadgets', 'Food & wine', 'Home & garden', 'Cars', 'Concerts & events', 'Sport', 'Fishing', 'Kids & family', 'Cash prizes', 'Fashion', 'Books', 'Gaming', 'Pets', 'DIY & tools']
const METHOD: Record<NonNullable<Comp['entry_method']>, string> = { form: 'Online form', social: 'Social media', purchase: 'Purchase needed', skill: 'Skill or creative', other: 'Other' }

export default function CompetitionsPage() {
  const [loading, setLoading] = useState(true)
  const [needsMigration, setNeedsMigration] = useState(false)
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS)
  const [hasPrefs, setHasPrefs] = useState(false)
  const [comps, setComps] = useState<Comp[]>([])
  const [tab, setTab] = useState<Tab>('new')
  const [likeInput, setLikeInput] = useState('')
  const [avoidInput, setAvoidInput] = useState('')
  const [editingPrefs, setEditingPrefs] = useState(false)
  const [saving, setSaving] = useState(false)
  const [searching, setSearching] = useState(false)
  const [me, setMe] = useState<{ address: string | null; name: string }>({ address: null, name: '' })

  async function load() {
    const [p, c] = await Promise.all([
      supabase.from('competition_prefs').select('*').maybeSingle(),
      supabase.from('competitions').select('*').order('worth_score', { ascending: false, nullsFirst: false }).limit(300),
    ])
    if (p.error || c.error) {
      const msg = (p.error ?? c.error)!.message
      if (/competition/.test(msg)) setNeedsMigration(true); else toast.error(msg)
      setLoading(false); return
    }
    if (p.data) { setPrefs({ ...DEFAULT_PREFS, ...p.data, min_prize: Number(p.data.min_prize ?? 0) }); setHasPrefs(true) }
    else setEditingPrefs(true)
    setComps((c.data ?? []) as Comp[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  const addTo = (k: 'likes' | 'avoid', raw: string) => {
    const words = raw.split(',').map(s => s.trim().slice(0, 40)).filter(Boolean)
    setPrefs(p => ({ ...p, [k]: [...new Set([...p[k], ...words])].slice(0, 20) }))
  }
  const removeFrom = (k: 'likes' | 'avoid', word: string) => setPrefs(p => ({ ...p, [k]: p[k].filter(x => x !== word) }))

  async function savePrefs(): Promise<boolean> {
    // Anything still typed in the boxes counts too.
    const likes = [...new Set([...prefs.likes, ...likeInput.split(',').map(s => s.trim().slice(0, 40)).filter(Boolean)])].slice(0, 20)
    const avoid = [...new Set([...prefs.avoid, ...avoidInput.split(',').map(s => s.trim().slice(0, 40)).filter(Boolean)])].slice(0, 20)
    if (!likes.length) { toast.error('Add at least one thing you like'); return false }
    setSaving(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('competition_prefs').upsert({
      user_id: user?.id, likes, avoid, region: prefs.region?.trim().slice(0, 60) || null, min_prize: Math.max(0, Number(prefs.min_prize) || 0),
      allow_purchase: prefs.allow_purchase, allow_social: prefs.allow_social, active: prefs.active, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    setSaving(false)
    if (error) { toast.error(error.message); return false }
    setPrefs(p => ({ ...p, likes, avoid })); setLikeInput(''); setAvoidInput('')
    setHasPrefs(true); setEditingPrefs(false)
    return true
  }

  async function search() {
    if (editingPrefs && !(await savePrefs())) return
    setSearching(true)
    try {
      const r = await api.searchCompetitions()
      toast.success(r.found ? `Found ${r.found} new competition${r.found === 1 ? '' : 's'}` : 'Nothing new this time. Try adding more things you like.')
      setTab('new')
      await load()
    } catch (e: any) { toast.error(e.message) }
    setSearching(false)
  }

  async function setStatus(c: Comp, status: Comp['status']) {
    // entered_on comes with competition_entry_migration.sql; before it, just the status.
    const patch: Partial<Comp> = status === 'entered' ? { status, entered_on: todayNZ() } : { status }
    let { error } = await supabase.from('competitions').update(patch).eq('id', c.id)
    if (error && /entered_on/.test(error.message)) ({ error } = await supabase.from('competitions').update({ status }).eq('id', c.id))
    if (error) { toast.error(error.message); return }
    setComps(cs => cs.map(x => x.id === c.id ? { ...x, ...patch } : x))
  }

  async function setEntryEmail(c: Comp, raw: string) {
    const entry_email = raw.trim().toLowerCase() || null
    if (entry_email === (c.entry_email ?? null)) return
    if (entry_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(entry_email)) { toast.error("That doesn't look like an email address"); return }
    const { error } = await supabase.from('competitions').update({ entry_email }).eq('id', c.id)
    if (error) { toast.error(/entry_email/.test(error.message) ? 'Run competition_address_migration.sql first.' : error.message); return }
    setComps(cs => cs.map(x => x.id === c.id ? { ...x, entry_email } : x))
    toast.success('Saved. Fennec will match emails sent to it to this competition.')
  }

  async function setPhone(c: Comp, patch: { phone_shared?: boolean; phone_stopped_at?: string | null }) {
    const { error } = await supabase.from('competitions').update(patch).eq('id', c.id)
    if (error) { toast.error(/phone_/.test(error.message) ? 'Run competition_phone_migration.sql first.' : error.message); return }
    setComps(cs => cs.map(x => x.id === c.id ? { ...x, ...patch } : x))
  }

  async function setDraw(c: Comp, draw_on: string | null) {
    const { error } = await supabase.from('competitions').update({ draw_on }).eq('id', c.id)
    if (error) { toast.error(/draw_on/.test(error.message) ? 'Run competition_entry_migration.sql first.' : error.message); return }
    setComps(cs => cs.map(x => x.id === c.id ? { ...x, draw_on } : x))
  }

  const today = todayNZ()
  const open = useMemo(() => comps.filter(c => !c.closes_on || c.closes_on >= today), [comps, today])
  // Entered ones stay listed after they close, until a month after the draw.
  const drawOf = (c: Comp) => c.draw_on ?? (c.closes_on ? new Date(Date.parse(`${c.closes_on}T12:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10) : null)
  const monthAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10)
  const enteredList = comps.filter(c => c.status === 'entered' && (!drawOf(c) || drawOf(c)! >= monthAgo))
  const shown = (tab === 'entered' ? enteredList : open.filter(c => c.status === tab)).sort((a, b) => tab === 'new'
    ? (b.worth_score ?? 0) - (a.worth_score ?? 0)
    : (a.closes_on ?? '9999').localeCompare(b.closes_on ?? '9999'))
  // Drawn competitions that have your number: reply STOP to their texts.
  const textsToStop = comps.filter(c => c.status === 'entered' && c.phone_shared && !c.phone_stopped_at && !!drawOf(c) && drawOf(c)! <= today)
  const count = (t: Tab) => t === 'entered' ? enteredList.length : open.filter(c => c.status === t).length

  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><LoadingSpinner size={28} /></div>

  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Competitions</h1>
          <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, maxWidth: 620 }}>
            Tell Fennec what you like. Each week it finds NZ competitions open now, scores which are worth your time, and reminds you two days before the ones you save close.
          </p>
        </div>
        {!needsMigration && hasPrefs && (
          <button onClick={search} disabled={searching} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}>
            {searching ? <><LoadingSpinner size={13} /> Searching… (up to a minute)</> : <><IconSearch size={14} /> Find competitions now</>}
          </button>
        )}
      </div>

      {needsMigration ? (
        <div className="card" style={{ padding: 20 }}>
          <p style={H2}>One database update needed</p>
          <p style={{ ...SUB, marginTop: 6 }}>Run deals_migration.sql in the Supabase SQL Editor, then reload this page.</p>
        </div>
      ) : (
        <>
          <div className="card" style={{ padding: 20, marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <p style={H2}>What you like</p>
              {!editingPrefs && <button onClick={() => setEditingPrefs(true)} style={BTN}>Edit</button>}
            </div>
            {!editingPrefs ? (
              <div style={{ marginTop: 10 }}>
                <Chips words={prefs.likes} />
                <p style={{ ...SUB, marginTop: 8 }}>
                  {[
                    prefs.avoid.length ? `Not: ${prefs.avoid.join(', ')}` : null,
                    prefs.region,
                    prefs.min_prize > 0 ? `Prizes over ${money(prefs.min_prize)}` : null,
                    prefs.allow_purchase ? 'Purchase-to-enter OK' : 'No purchase needed',
                    prefs.allow_social ? null : 'No social media entries',
                    prefs.active ? 'Searched weekly' : 'Weekly search off',
                  ].filter(Boolean).join(' · ')}
                </p>
              </div>
            ) : (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <span style={LABEL}>Things you like</span>
                  <div style={{ marginTop: 6 }}><Chips words={prefs.likes} onRemove={w => removeFrom('likes', w)} /></div>
                  <input value={likeInput} onChange={e => setLikeInput(e.target.value)} placeholder="Type and press Enter, e.g. camping, Auckland restaurants, Lego"
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTo('likes', likeInput); setLikeInput('') } }} style={{ ...inp, marginTop: 6 }} />
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
                    {IDEAS.filter(i => !prefs.likes.includes(i)).map(i => (
                      <button key={i} type="button" onClick={() => addTo('likes', i)} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 999, border: '1px dashed var(--border)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' }}>+ {i}</button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3" style={{ gap: 12 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Leave out</span>
                    <div><Chips words={prefs.avoid} onRemove={w => removeFrom('avoid', w)} /></div>
                    <input value={avoidInput} onChange={e => setAvoidInput(e.target.value)} placeholder="e.g. alcohol, gambling"
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTo('avoid', avoidInput); setAvoidInput('') } }} style={inp} /></label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Where you are</span>
                    <input maxLength={60} value={prefs.region ?? ''} onChange={e => setPrefs(p => ({ ...p, region: e.target.value }))} placeholder="Optional, e.g. Wellington" style={inp} /></label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Smallest prize worth it (NZD)</span>
                    <input type="number" min="0" step="10" value={prefs.min_prize || ''} onChange={e => setPrefs(p => ({ ...p, min_prize: Number(e.target.value) || 0 }))} placeholder="Any" style={inp} /></label>
                </div>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13 }}>
                  <Check checked={prefs.allow_purchase} onChange={v => setPrefs(p => ({ ...p, allow_purchase: v }))} label="Include ones that need a purchase" />
                  <Check checked={prefs.allow_social} onChange={v => setPrefs(p => ({ ...p, allow_social: v }))} label="Include social media entries" />
                  <Check checked={prefs.active} onChange={v => setPrefs(p => ({ ...p, active: v }))} label="Search every week" />
                </div>
                <p style={{ ...SUB, fontSize: 11 }}>Only your likes and area are searched for. Nothing else about you is sent.</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={async () => { if (await savePrefs()) toast.success('Saved') }} disabled={saving} style={PRIMARY}>{saving ? 'Saving…' : 'Save'}</button>
                  {!hasPrefs && <button onClick={search} disabled={saving || searching} style={BTN}>{searching ? 'Searching…' : 'Save and search now'}</button>}
                  {hasPrefs && <button onClick={() => { setEditingPrefs(false); load() }} style={BTN}>Cancel</button>}
                </div>
              </div>
            )}
          </div>

          <EntryDetailsCard onLoaded={setMe} />

          <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
            {(['new', 'saved', 'entered'] as Tab[]).map(t => (
              <button key={t} onClick={() => setTab(t)} className={`topnav-pill ${tab === t ? 'active' : ''}`}>
                {t === 'new' ? 'To look at' : t === 'saved' ? 'Saved' : 'Entered'} ({count(t)})
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 44 }}>
              <IconGift size={32} style={{ color: 'var(--text3)', marginBottom: 10 }} />
              <p style={{ color: 'var(--text2)', fontSize: 14 }}>
                {tab === 'new' ? (hasPrefs ? 'Nothing new to look at. Fennec searches again each week, or search now.' : 'Add what you like above to start.')
                  : tab === 'saved' ? 'Save competitions you want to enter and you’ll be reminded before they close.' : 'Nothing marked as entered yet.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 14 }}>
              {shown.map(c => <CompCard key={c.id} c={c} usual={me.address} onStatus={s => setStatus(c, s)} onDraw={d => setDraw(c, d)} onEntryEmail={e => setEntryEmail(c, e)} onPhone={v => setPhone(c, { phone_shared: v, phone_stopped_at: null })} />)}
            </div>
          )}

          {textsToStop.length > 0 && (
            <div className="card" style={{ padding: 20, marginTop: 20 }}>
              <p style={H2}>Texts to stop</p>
              <p style={SUB}>These have been drawn and have your phone number. If they send marketing texts, reply <b>STOP</b>; they have to stop within 5 working days. Forward any that don’t, or any scam, free to <b>7726</b>.</p>
              {textsToStop.map(c => (
                <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border)', marginTop: 8, flexWrap: 'wrap' }}>
                  <span style={{ flex: 1, fontSize: 13 }}>{c.title}{c.host ? <span style={{ color: 'var(--text2)' }}> · {c.host}</span> : null}</span>
                  <button onClick={() => setPhone(c, { phone_stopped_at: new Date().toISOString() })} style={BTN}><IconCheck size={12} /> Done</button>
                </div>
              ))}
            </div>
          )}

          <CompEmailsCard address={me.address} myName={me.name} />

          <p style={{ ...SUB, fontSize: 11, marginTop: 18 }}>
            Fennec finds these on the web; it doesn't run them. Read the terms before entering, and never pay a fee or give bank or card details to claim a prize.
          </p>
        </>
      )}
    </div>
  )
}

function CompCard({ c, usual, onStatus, onDraw, onEntryEmail, onPhone }: { c: Comp; usual: string | null; onStatus: (s: Comp['status']) => void; onDraw: (d: string | null) => void; onEntryEmail: (e: string) => void; onPhone: (v: boolean) => void }) {
  const left = c.closes_on ? daysUntil(c.closes_on) : null
  const score = c.worth_score ?? 0
  const scoreColor = score >= 8 ? 'var(--green)' : score >= 5 ? 'var(--primary)' : 'var(--text2)'
  return (
    <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 14 }}>{c.title}</p>
          {c.host && <p style={{ ...SUB, fontSize: 11 }}>{c.host}</p>}
        </div>
        {c.worth_score !== null && (
          <span title="How worth entering, out of 10" style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 13, color: scoreColor, border: `1.5px solid ${scoreColor}`, borderRadius: 8, padding: '2px 7px' }}>{c.worth_score}/10</span>
        )}
      </div>
      {c.prize && <p style={{ fontSize: 13 }}>🎁 {c.prize}{c.prize_value ? <span style={{ color: 'var(--text2)' }}> (about {money(c.prize_value)})</span> : null}</p>}
      {c.why && <p style={{ ...SUB }}>{c.why}</p>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
        {left !== null && <span style={{ padding: '2px 7px', borderRadius: 6, background: left >= 0 && left <= 2 ? 'rgba(245,158,11,0.15)' : 'var(--surface2)', color: left >= 0 && left <= 2 ? '#b77f00' : 'var(--text2)' }}>
          {left < 0 ? 'Closed' : left === 0 ? 'Closes today' : left === 1 ? 'Closes tomorrow' : `Closes in ${left} days`}</span>}
        {c.entry_method && <span style={{ padding: '2px 7px', borderRadius: 6, background: 'var(--surface2)', color: 'var(--text2)' }}>{METHOD[c.entry_method]}</span>}
      </div>
      {c.status === 'entered' && (
        <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6 }}>
          Draw date
          <input type="date" value={c.draw_on ?? ''} onChange={e => onDraw(e.target.value || null)} style={{ ...inp, width: 'auto', padding: '3px 6px', fontSize: 12 }} />
          {!c.draw_on && <span>(from the terms; otherwise taken as 2 weeks after closing)</span>}
        </label>
      )}
      {c.status === 'entered' && (
        <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          Entered with
          <input key={c.entry_email ?? ''} type="email" maxLength={200} defaultValue={c.entry_email ?? ''} placeholder={usual ?? 'the address you used'}
            onBlur={e => onEntryEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            style={{ ...inp, width: 230, padding: '3px 6px', fontSize: 12 }} />
          <span>only if it wasn’t your usual address, e.g. a one-off alias</span>
        </label>
      )}
      {c.status === 'entered' && (
        <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={!!c.phone_shared} onChange={e => onPhone(e.target.checked)} />
          Shared my phone <span>(after the draw you’ll be reminded to reply STOP to their texts)</span>
        </label>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
        <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" style={{ ...PRIMARY, textDecoration: 'none' }}>Open <IconExternalLink size={12} /></a>
        {c.status !== 'saved' && c.status !== 'entered' && <button onClick={() => onStatus('saved')} style={BTN}><IconBookmark size={12} /> Save</button>}
        {c.status !== 'entered' && <button onClick={() => onStatus('entered')} style={BTN}><IconCheck size={12} /> I entered</button>}
        {c.status !== 'skipped' && <button onClick={() => onStatus('skipped')} style={{ ...BTN, color: 'var(--text2)' }}><IconX size={12} /> {c.status === 'entered' ? 'Remove' : 'Skip'}</button>}
      </div>
    </div>
  )
}

function Chips({ words, onRemove }: { words: string[]; onRemove?: (w: string) => void }) {
  if (!words.length) return <span style={{ ...SUB, fontSize: 12 }}>None yet</span>
  return (
    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
      {words.map(w => (
        <span key={w} style={{ fontSize: 12, padding: '3px 9px', borderRadius: 999, background: 'var(--primary-light)', color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {w}{onRemove && <button type="button" onClick={() => onRemove(w)} aria-label={`Remove ${w}`} style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, display: 'inline-flex' }}><IconRemove size={11} /></button>}
        </span>
      ))}
    </div>
  )
}

function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /> {label}
    </label>
  )
}
