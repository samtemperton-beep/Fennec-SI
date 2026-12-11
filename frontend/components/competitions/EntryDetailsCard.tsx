'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconCopy, IconBookmarkPlus, IconMail } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { makeBookmarklet, type EntryDetails } from './fillBookmarklet'

// Competitions → Your entry details: saved once, then put into entry forms by
// the "Fennec fill" bookmark, or copied field by field. Entries use the
// person's Gmail with +comps, so promoter mail can be found and unsubscribed.

const supabase = createClient()
const EMPTY: EntryDetails = { first_name: null, last_name: null, email: null, phone: null, street: null, suburb: null, city: null, postcode: null, region: null, birth_date: null }
const FIELDS: { k: keyof EntryDetails; label: string; type?: string; max: number; span?: boolean }[] = [
  { k: 'first_name', label: 'First name', max: 60 }, { k: 'last_name', label: 'Last name', max: 60 },
  { k: 'email', label: 'Email for entries', type: 'email', max: 120, span: true },
  { k: 'phone', label: 'Mobile', type: 'tel', max: 30 }, { k: 'birth_date', label: 'Date of birth (optional)', type: 'date', max: 10 },
  { k: 'street', label: 'Street address', max: 120, span: true },
  { k: 'suburb', label: 'Suburb', max: 60 }, { k: 'city', label: 'Town or city', max: 60 },
  { k: 'postcode', label: 'Postcode', max: 10 }, { k: 'region', label: 'Region', max: 60 },
]
const H2: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16 }
const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }
const LABEL: React.CSSProperties = { fontSize: 11, fontFamily: 'Syne, sans-serif', fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.06em' }
const BTN: React.CSSProperties = { padding: '6px 11px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }
const PRIMARY: React.CSSProperties = { ...BTN, background: 'var(--primary)', color: 'white', border: 'none' }
const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, outline: 'none', width: '100%' }

const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error("Couldn't copy"))

export function EntryDetailsCard({ onLoaded }: { onLoaded?: (x: { address: string | null; name: string }) => void }) {
  const [d, setD] = useState<EntryDetails>(EMPTY)
  const [has, setHas] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [comps, setComps] = useState<string | null>(null)
  const [gmail, setGmail] = useState<boolean | null>(null)
  const [missingTable, setMissingTable] = useState(false)
  const bm = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    (async () => {
      const [{ data, error }, g] = await Promise.all([
        supabase.from('competition_profile').select('*').maybeSingle(),
        api.gmailStatus().catch(() => null),
      ])
      const address = g?.connected && g.email ? g.email.replace(/^([^@+]+)(\+[^@]*)?@/, '$1+comps@').toLowerCase() : null
      setGmail(!!g?.connected); setComps(address)
      onLoaded?.({ address, name: [data?.first_name, data?.last_name].filter(Boolean).join(' ') })
      if (error) { if (/competition_profile/.test(error.message)) setMissingTable(true); else toast.error(error.message); return }
      if (data) { setD({ ...EMPTY, ...data }); setHas(true) }
      else { setD({ ...EMPTY, email: address }); setEditing(true) }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // React won't render a javascript: link, so the bookmark's address is set directly.
  useEffect(() => { if (bm.current && has) bm.current.setAttribute('href', makeBookmarklet(d)) }, [d, has, editing])

  async function save() {
    setSaving(true)
    const clean = Object.fromEntries(FIELDS.map(f => [f.k, (d[f.k] ?? '').toString().trim().slice(0, f.max) || null])) as unknown as EntryDetails
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('competition_profile').upsert({ user_id: user?.id, ...clean, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    setSaving(false)
    if (error) return toast.error(error.message)
    setD(clean); setHas(true); setEditing(false)
    toast.success('Saved. Drag the new Fennec fill button to your bookmarks bar again so it has these details.')
  }

  if (missingTable) return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <p style={H2}>Your entry details</p>
      <p style={{ ...SUB, marginTop: 6 }}>One database update needed: run competition_entry_migration.sql in the Supabase SQL Editor, then reload.</p>
    </div>
  )

  const filled = FIELDS.filter(f => d[f.k])
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <p style={H2}>Your entry details</p>
        {has && !editing && <button onClick={() => setEditing(true)} style={BTN}>Edit</button>}
      </div>

      {/* The competitions address */}
      <div style={{ marginTop: 10, padding: 12, borderRadius: 10, background: 'var(--surface2)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <IconMail size={16} style={{ color: 'var(--primary)' }} />
        {comps ? (
          <>
            <span style={{ fontSize: 13 }}>Enter with <b style={{ fontFamily: 'DM Mono, monospace' }}>{comps}</b></span>
            <button onClick={() => copy(comps, 'Address')} style={BTN}><IconCopy size={12} /> Copy</button>
            <span style={{ ...SUB, flexBasis: '100%' }}>
              It arrives in your normal Gmail, and Fennec can tell which promoters email it so you can unsubscribe after the draw.
              Tip: in Gmail, search <code>to:{comps}</code>, choose <i>Create filter</i>, then <i>Skip the inbox</i> and <i>Apply the label</i> “Competitions”, so it stays out of your inbox.
              A few forms reject the +; use your normal address there.
            </span>
          </>
        ) : (
          <span style={SUB}>
            {gmail === false ? <>Connect Gmail on <Link href="/app/finance/bills" style={{ color: 'var(--primary)', fontWeight: 600 }}>Bills</Link> (read-only) to get a +comps address that Fennec can watch for unsubscribing after draws.</> : 'Checking Gmail…'}
          </span>
        )}
      </div>

      {editing ? (
        <div style={{ marginTop: 14 }}>
          <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 10 }}>
            {FIELDS.map(f => (
              <label key={f.k} className={f.span ? 'md:col-span-2' : ''} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <span style={LABEL}>{f.label}</span>
                <input type={f.type ?? 'text'} maxLength={f.max} value={d[f.k] ?? ''} onChange={e => setD(x => ({ ...x, [f.k]: e.target.value }))} style={inp}
                  autoComplete={f.k === 'email' ? 'off' : undefined} />
              </label>
            ))}
          </div>
          <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Kept in your Fennec account and in the bookmark you make below. Never sent to a competition unless you use the bookmark or copy it.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button onClick={save} disabled={saving} style={PRIMARY}>{saving ? 'Saving…' : 'Save'}</button>
            {has && <button onClick={() => setEditing(false)} style={BTN}>Cancel</button>}
          </div>
        </div>
      ) : has && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <a ref={bm} href="#" onClick={e => { e.preventDefault(); toast('Drag this button to your bookmarks bar, then click it on an entry form.') }}
              style={{ ...PRIMARY, textDecoration: 'none', padding: '9px 14px', fontSize: 13, cursor: 'grab' }}>
              <IconBookmarkPlus size={14} /> Fennec fill
            </a>
            <span style={{ ...SUB, flex: 1, minWidth: 220 }}>
              <b>Drag this button to your bookmarks bar</b> (show it with Ctrl+Shift+B). On a competition page, click it: it fills your details, then you tick the terms and press submit.
              It never ticks boxes or submits for you.
            </span>
          </div>
          <p style={{ ...LABEL, marginTop: 14 }}>Or copy one at a time</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {filled.map(f => {
              const v = f.k === 'birth_date' ? d.birth_date!.split('-').reverse().join('/') : String(d[f.k])
              return <button key={f.k} onClick={() => copy(v, f.label)} style={BTN} title={`Copy ${f.label.toLowerCase()}`}><IconCopy size={11} /> {f.label.replace(' (optional)', '')}</button>
            })}
            {d.street && <button onClick={() => copy([d.street, d.suburb, d.city, d.postcode].filter(Boolean).join(', '), 'Full address')} style={BTN}><IconCopy size={11} /> Full address</button>}
          </div>
          <p style={{ ...SUB, fontSize: 11, marginTop: 10 }}>
            The bookmark can’t reach forms inside a box from another site (Gleam, ViralSweep and similar), or most phone browsers; use the copy buttons there.
            The bookmark holds your details, so don’t make it on a shared computer. After you change your details, drag a fresh one.
          </p>
        </div>
      )}
    </div>
  )
}
