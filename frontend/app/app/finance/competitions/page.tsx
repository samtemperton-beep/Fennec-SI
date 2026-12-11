'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { IconGift, IconSearch, IconExternalLink, IconBookmark, IconCheck, IconX, IconX as IconRemove, IconLink, IconTrophy, IconCalendarPlus, IconRepeat, IconShoppingCart } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { EntryDetailsCard } from '@/components/competitions/EntryDetailsCard'
import { CompEmailsCard } from '@/components/competitions/CompEmailsCard'
import { FreebiesCard } from '@/components/competitions/FreebiesCard'
import { ScamCheckCard } from '@/components/competitions/ScamCheckCard'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, money, todayNZ, addDays, niceDate, drawOf, dueAgain, calendarFile, type Comp } from '@/components/competitions/shared'

// Finance → Competitions (deals_migration.sql and the competition_*_migration.sql
// files). What someone likes, and the NZ competitions Fennec finds for them each
// week (plus ones found for people with similar likes, and ones added by link),
// scored for whether they're worth entering, with the odds and whether they're
// at a shop the person already uses. Entry details fill forms through a
// bookmark; daily and weekly competitions get enter-again reminders; wins are
// tracked; promoter emails and texts can be stopped after the draw; and
// freebies (birthday rewards, samples, testing panels, free events) sit here too.

const supabase = createClient()
const daysUntil = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${todayNZ()}T12:00:00Z`)) / 86_400_000)

interface Prefs { likes: string[]; avoid: string[]; region: string | null; min_prize: number; allow_purchase: boolean; allow_social: boolean; active: boolean; last_searched_at: string | null; purchase_if_shop?: boolean }
type Tab = 'new' | 'saved' | 'entered' | 'won'

const DEFAULT_PREFS: Prefs = { likes: [], avoid: [], region: null, min_prize: 0, allow_purchase: false, allow_social: true, active: true, last_searched_at: null, purchase_if_shop: true }
const IDEAS = ['Travel', 'Outdoors & camping', 'Tech & gadgets', 'Food & wine', 'Home & garden', 'Cars', 'Concerts & events', 'Sport', 'Fishing', 'Kids & family', 'Cash prizes', 'Fashion', 'Books', 'Gaming', 'Pets', 'DIY & tools']
const METHOD: Record<NonNullable<Comp['entry_method']>, string> = { form: 'Online form', social: 'Social media', purchase: 'Purchase needed', skill: 'Skill or creative', other: 'Other' }
const ODDS: Record<NonNullable<Comp['odds']>, { label: string; color: string }> = {
  good: { label: 'Good odds', color: 'var(--green)' }, fair: { label: 'Fair odds', color: 'var(--text2)' }, long: { label: 'Long odds', color: '#b77f00' },
}
const pill = (bg: string, color: string): React.CSSProperties => ({ padding: '2px 7px', borderRadius: 6, background: bg, color, display: 'inline-flex', alignItems: 'center', gap: 4 })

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
  const [hasBirthday, setHasBirthday] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [link, setLink] = useState({ url: '', text: '', showText: false })
  const [adding, setAdding] = useState(false)

  async function load() {
    const [p, c, b] = await Promise.all([
      supabase.from('competition_prefs').select('*').maybeSingle(),
      supabase.from('competitions').select('*').order('worth_score', { ascending: false, nullsFirst: false }).limit(500),
      supabase.from('competition_profile').select('birth_date').maybeSingle(),
    ])
    if (p.error || c.error) {
      const msg = (p.error ?? c.error)!.message
      if (/competition/.test(msg)) setNeedsMigration(true); else toast.error(msg)
      setLoading(false); return
    }
    if (p.data) { setPrefs({ ...DEFAULT_PREFS, ...p.data, min_prize: Number(p.data.min_prize ?? 0) }); setHasPrefs(true) }
    else setEditingPrefs(true)
    setComps((c.data ?? []) as Comp[])
    setHasBirthday(!!(b.data as any)?.birth_date)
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
    const row = {
      user_id: user?.id, likes, avoid, region: prefs.region?.trim().slice(0, 60) || null, min_prize: Math.max(0, Number(prefs.min_prize) || 0),
      allow_purchase: prefs.allow_purchase, allow_social: prefs.allow_social, active: prefs.active, updated_at: new Date().toISOString(),
    }
    let { error } = await supabase.from('competition_prefs').upsert({ ...row, purchase_if_shop: prefs.purchase_if_shop !== false }, { onConflict: 'user_id' })
    if (error && /purchase_if_shop/.test(error.message)) ({ error } = await supabase.from('competition_prefs').upsert(row, { onConflict: 'user_id' }))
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

  async function addByLink() {
    setAdding(true)
    try {
      const r = await api.addCompetitionByLink(link.url.trim(), link.showText ? link.text : null)
      toast.success(`Added “${r.title}” to Saved`)
      setLink({ url: '', text: '', showText: false }); setLinkOpen(false); setTab('saved')
      await load()
    } catch (e: any) {
      toast.error(e.message)
      if (/paste/i.test(e.message)) setLink(l => ({ ...l, showText: true }))
    }
    setAdding(false)
  }

  /** Updates a competition; if a column isn't there yet (migration not run), tries the fallbacks in order. */
  async function update(c: Comp, ...patches: Partial<Comp>[]) {
    let error: any = null
    for (const patch of patches) {
      ({ error } = await supabase.from('competitions').update(patch).eq('id', c.id))
      if (!error) { setComps(cs => cs.map(x => x.id === c.id ? { ...x, ...patch } : x)); return true }
      if (!/column|schema cache/i.test(error.message)) break
    }
    toast.error(/column|schema cache/i.test(error?.message ?? '') ? 'One database update needed: run competition_more_migration.sql.' : error?.message)
    return false
  }

  const setStatus = (c: Comp, status: Comp['status']) => status === 'entered'
    ? update(c, { status, entered_on: todayNZ(), last_entered_on: todayNZ(), entries_count: (c.entries_count ?? 0) + 1 }, { status, entered_on: todayNZ() }, { status })
    : update(c, { status })
  const enteredAgain = (c: Comp) => update(c, { last_entered_on: todayNZ(), entries_count: (c.entries_count ?? 1) + 1 })
    .then(ok => { if (ok) toast.success('Nice. Fennec will remind you when you can enter again.') })
  const won = (c: Comp, prize: string, value: number | null) => update(c, { status: 'won', won_prize: prize.trim().slice(0, 240) || c.prize, won_value: value, won_on: todayNZ() })
    .then(ok => { if (ok) { toast.success('Congratulations! 🎉'); setTab('won') } })

  async function setEntryEmail(c: Comp, raw: string) {
    const entry_email = raw.trim().toLowerCase() || null
    if (entry_email === (c.entry_email ?? null)) return
    if (entry_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(entry_email)) { toast.error("That doesn't look like an email address"); return }
    if (await update(c, { entry_email })) toast.success('Saved. Fennec will match emails sent to it to this competition.')
  }

  function downloadCalendar() {
    const items = comps.filter(c => (c.status === 'saved' && c.closes_on && c.closes_on >= today) || (c.status === 'entered' && c.draw_on && c.draw_on >= today))
    if (!items.length) { toast.error('Save some competitions with closing dates first.'); return }
    const url = URL.createObjectURL(new Blob([calendarFile(items)], { type: 'text/calendar' }))
    const a = document.createElement('a'); a.href = url; a.download = 'Fennec competitions.ics'; a.click()
    URL.revokeObjectURL(url)
    toast.success('Open the file to add the dates to your calendar (Google Calendar: Settings → Import).')
  }

  const today = todayNZ()
  const open = useMemo(() => comps.filter(c => !c.closes_on || c.closes_on >= today), [comps, today])
  // Entered ones stay listed after they close, until a month after the draw.
  const monthAgo = addDays(today, -30)
  const enteredList = comps.filter(c => c.status === 'entered' && (!drawOf(c) || drawOf(c)! >= monthAgo))
  const wins = comps.filter(c => c.status === 'won').sort((a, b) => (b.won_on ?? '').localeCompare(a.won_on ?? ''))
  const shown = (tab === 'entered' ? enteredList : tab === 'won' ? wins : open.filter(c => c.status === tab)).sort((a, b) => tab === 'new'
    ? (b.worth_score ?? 0) - (a.worth_score ?? 0)
    : tab === 'won' ? 0 : (a.closes_on ?? '9999').localeCompare(b.closes_on ?? '9999'))
  const again = comps.filter(c => dueAgain(c, today))
  // Drawn competitions that have your number: reply STOP to their texts.
  const textsToStop = comps.filter(c => c.status === 'entered' && c.phone_shared && !c.phone_stopped_at && !!drawOf(c) && drawOf(c)! <= today)
  const count = (t: Tab) => t === 'entered' ? enteredList.length : t === 'won' ? wins.length : open.filter(c => c.status === t).length

  // Wins this year: prizes, their value, and entries made.
  const year = today.slice(0, 4)
  const winsThisYear = wins.filter(c => (c.won_on ?? '').startsWith(year))
  const wonValue = winsThisYear.reduce((s, c) => s + Number(c.won_value ?? 0), 0)
  const entriesThisYear = comps.filter(c => (c.status === 'entered' || c.status === 'won') && (c.entered_on ?? c.found_at).startsWith(year))
    .reduce((s, c) => s + Math.max(1, c.entries_count ?? 1), 0)

  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><LoadingSpinner size={28} /></div>

  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Competitions</h1>
          <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, maxWidth: 620 }}>
            Tell Fennec what you like. Each week it finds NZ competitions open now, scores which are worth your time and the odds, and reminds you before saved ones close. Freebies are further down.
          </p>
        </div>
        {!needsMigration && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={() => setLinkOpen(v => !v)} style={{ ...BTN, padding: '9px 14px', fontSize: 13 }}><IconLink size={14} /> Add by link</button>
            {hasPrefs && (
              <button onClick={search} disabled={searching} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}>
                {searching ? <><LoadingSpinner size={13} /> Searching… (up to a minute)</> : <><IconSearch size={14} /> Find competitions now</>}
              </button>
            )}
          </div>
        )}
      </div>

      {needsMigration ? (
        <div className="card" style={{ padding: 20 }}>
          <p style={H2}>One database update needed</p>
          <p style={{ ...SUB, marginTop: 6 }}>Run deals_migration.sql in the Supabase SQL Editor, then reload this page.</p>
        </div>
      ) : (
        <>
          {linkOpen && (
            <div className="card" style={{ padding: 20, marginBottom: 20 }}>
              <p style={H2}>Add a competition by its link</p>
              <p style={{ ...SUB, marginTop: 4 }}>Seen one on Facebook, the radio or a shop counter? Paste its link and Fennec reads the prize, closing date and how to enter, and saves it.</p>
              <input value={link.url} onChange={e => setLink(l => ({ ...l, url: e.target.value }))} placeholder="https://…" type="url" maxLength={600} style={{ ...inp, marginTop: 10 }}
                onKeyDown={e => { if (e.key === 'Enter' && link.url.trim()) addByLink() }} />
              {link.showText ? (
                <textarea value={link.text} onChange={e => setLink(l => ({ ...l, text: e.target.value }))} rows={5} maxLength={20000} placeholder="Paste the post or page text here (Facebook and Instagram pages need a login, so Fennec can't read them itself)."
                  style={{ ...inp, marginTop: 8, resize: 'vertical', fontFamily: 'inherit' }} />
              ) : (
                <button onClick={() => setLink(l => ({ ...l, showText: true }))} style={{ background: 'none', border: 'none', color: 'var(--primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0, marginTop: 8 }}>
                  It’s a Facebook or Instagram post: paste its text instead
                </button>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button onClick={addByLink} disabled={adding || !link.url.trim()} style={PRIMARY}>{adding ? <><LoadingSpinner size={12} /> Reading…</> : 'Add it'}</button>
                <button onClick={() => setLinkOpen(false)} style={BTN}>Cancel</button>
              </div>
            </div>
          )}

          {again.length > 0 && (
            <div className="card" style={{ padding: 20, marginBottom: 20, borderLeft: '3px solid var(--primary)' }}>
              <p style={{ ...H2, display: 'flex', alignItems: 'center', gap: 6 }}><IconRepeat size={16} /> Enter again today ({again.length})</p>
              <p style={SUB}>These let you enter more than once. Open, use Fennec fill, then press Entered.</p>
              {again.map(c => (
                <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border)', marginTop: 8, flexWrap: 'wrap' }}>
                  <span style={{ flex: 1, fontSize: 13, minWidth: 180 }}>{c.title} <span style={{ color: 'var(--text2)', fontSize: 11 }}>· {c.entry_frequency}{c.closes_on ? ` · closes ${niceDate(c.closes_on)}` : ''} · {c.entries_count ?? 1} entr{(c.entries_count ?? 1) === 1 ? 'y' : 'ies'} so far</span></span>
                  <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" style={{ ...BTN, textDecoration: 'none' }}>Open <IconExternalLink size={12} /></a>
                  <button onClick={() => enteredAgain(c)} style={PRIMARY}><IconCheck size={12} /> Entered</button>
                </div>
              ))}
            </div>
          )}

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
                    prefs.allow_purchase ? 'Purchase-to-enter OK' : prefs.purchase_if_shop !== false ? 'Purchase only at shops you use' : 'No purchase needed',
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
                    <input maxLength={60} value={prefs.region ?? ''} onChange={e => setPrefs(p => ({ ...p, region: e.target.value }))} placeholder="e.g. Tauranga (finds local ones, better odds)" style={inp} /></label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Smallest prize worth it (NZD)</span>
                    <input type="number" min="0" step="10" value={prefs.min_prize || ''} onChange={e => setPrefs(p => ({ ...p, min_prize: Number(e.target.value) || 0 }))} placeholder="Any" style={inp} /></label>
                </div>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13 }}>
                  <Check checked={prefs.allow_purchase} onChange={v => setPrefs(p => ({ ...p, allow_purchase: v }))} label="Include ones that need a purchase" />
                  {!prefs.allow_purchase && <Check checked={prefs.purchase_if_shop !== false} onChange={v => setPrefs(p => ({ ...p, purchase_if_shop: v }))} label="…but yes if it’s a shop I already use" />}
                  <Check checked={prefs.allow_social} onChange={v => setPrefs(p => ({ ...p, allow_social: v }))} label="Include social media entries" />
                  <Check checked={prefs.active} onChange={v => setPrefs(p => ({ ...p, active: v }))} label="Search every week" />
                </div>
                <p style={{ ...SUB, fontSize: 11 }}>
                  Only your likes and area are searched for. Shops you use are worked out from your transactions inside Fennec and never searched for.
                  Competitions found for you are shared, without anything about you, with other Fennec users who like the same things, and theirs with you.
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={async () => { if (await savePrefs()) toast.success('Saved') }} disabled={saving} style={PRIMARY}>{saving ? 'Saving…' : 'Save'}</button>
                  {!hasPrefs && <button onClick={search} disabled={saving || searching} style={BTN}>{searching ? 'Searching…' : 'Save and search now'}</button>}
                  {hasPrefs && <button onClick={() => { setEditingPrefs(false); load() }} style={BTN}>Cancel</button>}
                </div>
              </div>
            )}
          </div>

          <EntryDetailsCard onLoaded={setMe} />

          <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            {(['new', 'saved', 'entered', 'won'] as Tab[]).map(t => (
              <button key={t} onClick={() => setTab(t)} className={`topnav-pill ${tab === t ? 'active' : ''}`}>
                {t === 'new' ? 'To look at' : t === 'saved' ? 'Saved' : t === 'entered' ? 'Entered' : 'Wins'} ({count(t)})
              </button>
            ))}
            <span style={{ flex: 1 }} />
            <button onClick={downloadCalendar} style={BTN} title="Closing dates of saved ones, and draw dates of entered ones"><IconCalendarPlus size={13} /> Add dates to calendar</button>
          </div>

          {tab === 'won' && (
            <div className="card" style={{ padding: 16, marginBottom: 14, display: 'flex', gap: 28, flexWrap: 'wrap' }}>
              <Stat label={`Won in ${year}`} value={String(winsThisYear.length)} />
              <Stat label="Worth about" value={money(wonValue)} />
              <Stat label={`Entries in ${year}`} value={String(entriesThisYear)} />
              <Stat label="Win rate" value={entriesThisYear ? `1 in ${Math.max(1, Math.round(entriesThisYear / Math.max(1, winsThisYear.length)))}` : '–'} />
              <p style={{ ...SUB, fontSize: 11, flexBasis: '100%' }}>Prizes from competitions are generally not taxable for individuals in NZ, unless entering is part of a business.</p>
            </div>
          )}

          {shown.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 44 }}>
              <IconGift size={32} style={{ color: 'var(--text3)', marginBottom: 10 }} />
              <p style={{ color: 'var(--text2)', fontSize: 14 }}>
                {tab === 'new' ? (hasPrefs ? 'Nothing new to look at. Fennec searches again each week, or search now.' : 'Add what you like above to start.')
                  : tab === 'saved' ? 'Save competitions you want to enter and you’ll be reminded before they close.'
                    : tab === 'entered' ? 'Nothing marked as entered yet.' : 'No wins recorded yet. When you win, press “I won” on the competition.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 14 }}>
              {shown.map(c => <CompCard key={c.id} c={c} usual={me.address} onStatus={s => setStatus(c, s)} onDraw={d => update(c, { draw_on: d })}
                onEntryEmail={e => setEntryEmail(c, e)} onPhone={v => update(c, { phone_shared: v, phone_stopped_at: null })}
                onAgain={() => enteredAgain(c)} onWon={(p, v) => won(c, p, v)} onFrequency={f => update(c, { entry_frequency: f })} />)}
            </div>
          )}

          {textsToStop.length > 0 && (
            <div className="card" style={{ padding: 20, marginTop: 20 }}>
              <p style={H2}>Texts to stop</p>
              <p style={SUB}>These have been drawn and have your phone number. If they send marketing texts, reply <b>STOP</b>; they have to stop within 5 working days. Forward any that don’t, or any scam, free to <b>7726</b>.</p>
              {textsToStop.map(c => (
                <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border)', marginTop: 8, flexWrap: 'wrap' }}>
                  <span style={{ flex: 1, fontSize: 13 }}>{c.title}{c.host ? <span style={{ color: 'var(--text2)' }}> · {c.host}</span> : null}</span>
                  <button onClick={() => update(c, { phone_stopped_at: new Date().toISOString() })} style={BTN}><IconCheck size={12} /> Done</button>
                </div>
              ))}
            </div>
          )}

          <CompEmailsCard address={me.address} myName={me.name} />
          <ScamCheckCard />
          <FreebiesCard hasBirthday={hasBirthday} />

          <p style={{ ...SUB, fontSize: 11, marginTop: 18 }}>
            Fennec finds these on the web; it doesn't run them. Read the terms before entering, and never pay a fee or give bank or card details to claim a prize.
          </p>
        </>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div><p style={{ ...LABEL, fontSize: 10 }}>{label}</p><p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>{value}</p></div>
}

function CompCard({ c, usual, onStatus, onDraw, onEntryEmail, onPhone, onAgain, onWon, onFrequency }: {
  c: Comp; usual: string | null; onStatus: (s: Comp['status']) => void; onDraw: (d: string | null) => void; onEntryEmail: (e: string) => void
  onPhone: (v: boolean) => void; onAgain: () => void; onWon: (prize: string, value: number | null) => void; onFrequency: (f: Comp['entry_frequency']) => void
}) {
  const [winning, setWinning] = useState(false)
  const [prize, setPrize] = useState(c.prize ?? '')
  const [value, setValue] = useState(c.prize_value ? String(c.prize_value) : '')
  const left = c.closes_on ? daysUntil(c.closes_on) : null
  const score = c.worth_score ?? 0
  const scoreColor = score >= 8 ? 'var(--green)' : score >= 5 ? 'var(--primary)' : 'var(--text2)'
  const due = dueAgain(c)
  return (
    <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 14 }}>{c.status === 'won' && <IconTrophy size={14} style={{ color: '#b77f00', verticalAlign: -2, marginRight: 4 }} />}{c.title}</p>
          {c.host && <p style={{ ...SUB, fontSize: 11 }}>{c.host}</p>}
        </div>
        {c.worth_score !== null && c.status !== 'won' && (
          <span title="How worth entering, out of 10" style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 13, color: scoreColor, border: `1.5px solid ${scoreColor}`, borderRadius: 8, padding: '2px 7px' }}>{c.worth_score}/10</span>
        )}
      </div>
      {c.status === 'won'
        ? <p style={{ fontSize: 13 }}>🏆 {c.won_prize ?? c.prize}{c.won_value ? <span style={{ color: 'var(--text2)' }}> (about {money(Number(c.won_value))})</span> : null}{c.won_on ? <span style={{ color: 'var(--text2)' }}> · {niceDate(c.won_on)}</span> : null}</p>
        : c.prize && <p style={{ fontSize: 13 }}>🎁 {c.prize}{c.prize_value ? <span style={{ color: 'var(--text2)' }}> (about {money(c.prize_value)})</span> : null}{c.prize_count && c.prize_count > 1 ? <span style={{ color: 'var(--text2)' }}> · {c.prize_count} prizes</span> : null}</p>}
      {c.why && c.status !== 'won' && <p style={{ ...SUB }}>{c.why}</p>}
      {c.status !== 'won' && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
          {left !== null && <span style={pill(left >= 0 && left <= 2 ? 'rgba(245,158,11,0.15)' : 'var(--surface2)', left >= 0 && left <= 2 ? '#b77f00' : 'var(--text2)')}>
            {left < 0 ? 'Closed' : left === 0 ? 'Closes today' : left === 1 ? 'Closes tomorrow' : `Closes in ${left} days`}</span>}
          {c.odds && <span style={pill('var(--surface2)', ODDS[c.odds].color)}>{ODDS[c.odds].label}</span>}
          {c.entry_method && <span style={pill('var(--surface2)', 'var(--text2)')}>{METHOD[c.entry_method]}</span>}
          {c.entry_frequency && c.entry_frequency !== 'once' && <span style={pill('var(--surface2)', 'var(--text2)')}><IconRepeat size={11} /> Enter {c.entry_frequency}</span>}
          {c.shop_match && <span style={pill('rgba(34,197,94,0.12)', 'var(--green)')} title={`${c.shop_count ?? 0} purchases there in the last 90 days`}><IconShoppingCart size={11} /> You shop at {c.shop_match}</span>}
          {c.source === 'pool' && <span style={pill('var(--surface2)', 'var(--text2)')}>From other Fennec users</span>}
          {c.source === 'link' && <span style={pill('var(--surface2)', 'var(--text2)')}>Added by you</span>}
        </div>
      )}
      {c.status === 'entered' && (
        <>
          <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            Draw date
            <input type="date" value={c.draw_on ?? ''} onChange={e => onDraw(e.target.value || null)} style={{ ...inp, width: 'auto', padding: '3px 6px', fontSize: 12 }} />
            {!c.draw_on && <span>(from the terms; otherwise taken as 2 weeks after closing)</span>}
          </label>
          <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            Can enter
            <select value={c.entry_frequency ?? 'once'} onChange={e => onFrequency(e.target.value as Comp['entry_frequency'])} style={{ ...inp, width: 'auto', padding: '3px 6px', fontSize: 12 }}>
              <option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
            </select>
            {(c.entries_count ?? 0) > 1 && <span>{c.entries_count} entries so far</span>}
          </label>
          <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            Entered with
            <input key={c.entry_email ?? ''} type="email" maxLength={200} defaultValue={c.entry_email ?? ''} placeholder={usual ?? 'the address you used'}
              onBlur={e => onEntryEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              style={{ ...inp, width: 230, padding: '3px 6px', fontSize: 12 }} />
            <span>only if it wasn’t your usual address</span>
          </label>
          <label style={{ ...SUB, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={!!c.phone_shared} onChange={e => onPhone(e.target.checked)} />
            Shared my phone <span>(after the draw you’ll be reminded to reply STOP to their texts)</span>
          </label>
        </>
      )}
      {winning && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: 10, borderRadius: 8, background: 'var(--surface2)' }}>
          <input value={prize} onChange={e => setPrize(e.target.value)} placeholder="What you won" maxLength={240} style={{ ...inp, flex: 1, minWidth: 160, padding: '5px 8px', fontSize: 12 }} />
          <input value={value} onChange={e => setValue(e.target.value)} placeholder="Worth $" type="number" min="0" style={{ ...inp, width: 100, padding: '5px 8px', fontSize: 12 }} />
          <button onClick={() => { onWon(prize, value ? Math.max(0, Number(value)) : null); setWinning(false) }} style={PRIMARY}>Save</button>
          <button onClick={() => setWinning(false)} style={BTN}>Cancel</button>
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
        <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" style={{ ...(c.status === 'won' ? BTN : PRIMARY), textDecoration: 'none' }}>Open <IconExternalLink size={12} /></a>
        {c.status !== 'saved' && c.status !== 'entered' && c.status !== 'won' && <button onClick={() => onStatus('saved')} style={BTN}><IconBookmark size={12} /> Save</button>}
        {c.status !== 'entered' && c.status !== 'won' && <button onClick={() => onStatus('entered')} style={BTN}><IconCheck size={12} /> I entered</button>}
        {due && <button onClick={onAgain} style={BTN}><IconRepeat size={12} /> Entered again</button>}
        {c.status === 'entered' && !winning && <button onClick={() => setWinning(true)} style={BTN}><IconTrophy size={12} /> I won</button>}
        {c.status === 'won' && <button onClick={() => onStatus('entered')} style={{ ...BTN, color: 'var(--text2)' }}>Not a win</button>}
        {c.status !== 'skipped' && c.status !== 'won' && <button onClick={() => onStatus('skipped')} style={{ ...BTN, color: 'var(--text2)' }}><IconX size={12} /> {c.status === 'entered' ? 'Remove' : 'Skip'}</button>}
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
