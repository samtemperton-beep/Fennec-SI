'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { IconPlus, IconTrash, IconExternalLink } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { useDealSpend } from '@/components/deals/useDealSpend'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate, todayNZ } from '@/components/deals/shared'
import { PROGRAMMES, LOYALTY_CHECKED, suggestions } from '@/lib/loyalty'
import type { SpendKind } from '@/lib/dealSpend'

// Deals → Loyalty: the person's programmes, points and expiry dates (no card
// numbers), and programmes worth joining based on where they already spend.
// No programme offers a way to connect, so points are entered by hand;
// Fennec reminds two weeks before points expire.

const supabase = createClient()
interface Card { id: string; program: string; points: number | null; points_label: string | null; expires_on: string | null; note: string | null }
const EMPTY = { program: '', points: '', points_label: 'points', expires_on: '', note: '' }

export default function LoyaltyPage() {
  const spend = useDealSpend(180)
  const [cards, setCards] = useState<Card[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [form, setForm] = useState<typeof EMPTY | null>(null)
  const [editId, setEditId] = useState<string | null>(null)

  async function load() {
    const { data, error } = await supabase.from('loyalty_cards').select('*').order('program')
    if (error) { if (/loyalty_cards/.test(error.message)) setMissing(true); else toast.error(error.message); setCards([]); return }
    setCards((data ?? []) as Card[])
  }
  useEffect(() => { load() }, [])

  async function save() {
    if (!form?.program.trim()) return toast.error('Choose or type a programme')
    const { data: { user } } = await supabase.auth.getUser()
    const row = {
      user_id: user?.id, program: form.program.trim().slice(0, 80), points: form.points ? Math.max(0, Number(form.points)) : null,
      points_label: form.points_label.trim().slice(0, 30) || null, expires_on: form.expires_on || null, note: form.note.trim().slice(0, 200) || null,
    }
    const { error } = editId
      ? await supabase.from('loyalty_cards').update(row).eq('id', editId)
      : await supabase.from('loyalty_cards').insert(row)
    if (error) return toast.error(/duplicate|unique/i.test(error.message) ? 'That programme is already in your wallet.' : error.message)
    setForm(null); setEditId(null); load()
  }

  async function remove(c: Card) {
    const { error } = await supabase.from('loyalty_cards').delete().eq('id', c.id)
    if (error) return toast.error(error.message)
    load()
  }

  const byStore = new Map<string, number>()
  if (spend) for (const k of ['grocery', 'fuel', 'clothing'] as SpendKind[]) for (const s of spend.byKind[k].stores) byStore.set(s.store, (byStore.get(s.store) ?? 0) + s.total)
  const ideas = spend ? suggestions(byStore, (cards ?? []).map(c => c.program)) : []
  const today = todayNZ()
  const soon = (d: string | null) => !!d && d >= today && d <= new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10)

  if (missing) return (
    <div style={{ padding: 28 }}><div className="card" style={{ padding: 20 }}><p style={H2}>One database update needed</p><p style={{ ...SUB, marginTop: 6 }}>Run deals_local_migration.sql in the Supabase SQL Editor, then reload.</p></div></div>
  )

  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Loyalty</h1>
          <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, maxWidth: 620 }}>
            Your programmes, points and when they expire, and ones worth joining based on where you already spend. Fennec reminds you two weeks before points expire.
          </p>
        </div>
        {!form && <button onClick={() => { setForm({ ...EMPTY }); setEditId(null) }} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}><IconPlus size={14} /> Add a programme</button>}
      </div>

      {form && (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <p style={H2}>{editId ? 'Update' : 'Add a programme'}</p>
          <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 10, marginTop: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Programme</span>
              <input list="programmes" value={form.program} onChange={e => setForm(f => f && ({ ...f, program: e.target.value }))} placeholder="Choose or type" maxLength={80} style={inp} />
              <datalist id="programmes">{PROGRAMMES.map(p => <option key={p.name} value={p.name} />)}</datalist></label>
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: 1 }}><span style={LABEL}>Balance (optional)</span>
                <input type="number" min="0" value={form.points} onChange={e => setForm(f => f && ({ ...f, points: e.target.value }))} style={inp} /></label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, width: 120 }}><span style={LABEL}>Of</span>
                <input value={form.points_label} onChange={e => setForm(f => f && ({ ...f, points_label: e.target.value }))} placeholder="points, $" maxLength={30} style={inp} /></label>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Points or vouchers expire (optional)</span>
              <input type="date" value={form.expires_on} onChange={e => setForm(f => f && ({ ...f, expires_on: e.target.value }))} style={inp} /></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Note (optional)</span>
              <input value={form.note} onChange={e => setForm(f => f && ({ ...f, note: e.target.value }))} maxLength={200} placeholder="e.g. $15 voucher at 2,000 points" style={inp} /></label>
          </div>
          <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Don’t add card numbers or passwords; Fennec only needs the name, balance and expiry.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button onClick={save} style={PRIMARY}>Save</button>
            <button onClick={() => { setForm(null); setEditId(null) }} style={BTN}>Cancel</button>
          </div>
        </div>
      )}

      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <p style={H2}>Your wallet</p>
        {cards === null ? <LoadingSpinner size={16} /> : cards.length === 0 ? (
          <p style={{ ...SUB, marginTop: 6 }}>No programmes yet. Add the ones you’re in, to keep their points and expiry dates in one place.</p>
        ) : cards.map((c, i) => {
          const p = PROGRAMMES.find(x => x.name === c.program)
          const spent = p ? p.stores.reduce((t, s) => t + (byStore.get(s) ?? 0), 0) : 0
          return (
            <div key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 0', borderTop: i ? '1px solid var(--border)' : 'none', marginTop: i ? 0 : 8, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <p style={{ fontWeight: 700, fontSize: 13 }}>{c.program}</p>
                <p style={{ ...SUB, fontSize: 11 }}>
                  {[c.points !== null ? `${Number(c.points).toLocaleString('en-NZ')} ${c.points_label ?? 'points'}` : null,
                    c.expires_on ? `expire ${niceDate(c.expires_on)}` : null, c.note,
                    spent ? `you spent ${nzd(spent)} there in 6 months` : null].filter(Boolean).join(' · ')}
                </p>
                {soon(c.expires_on) && <p style={{ ...SUB, fontSize: 11, color: '#b77f00', fontWeight: 700 }}>Expiring soon: use them before {niceDate(c.expires_on!)}.</p>}
              </div>
              <button onClick={() => { setEditId(c.id); setForm({ program: c.program, points: c.points !== null ? String(c.points) : '', points_label: c.points_label ?? '', expires_on: c.expires_on ?? '', note: c.note ?? '' }) }} style={BTN}>Update</button>
              <button onClick={() => remove(c)} style={{ ...BTN, color: 'var(--text2)' }} aria-label={`Remove ${c.program}`}><IconTrash size={12} /></button>
            </div>
          )
        })}
      </div>

      <div className="card" style={{ padding: 20 }}>
        <p style={H2}>Worth joining</p>
        <p style={SUB}>Programmes for stores you already spend at, from your last six months of transactions.</p>
        {!spend ? <LoadingSpinner size={16} /> : ideas.length === 0 ? (
          <p style={{ ...SUB, marginTop: 8 }}>Nothing to suggest: you’re in the programmes for the stores you use most, or Fennec hasn’t seen enough spending yet.</p>
        ) : ideas.map((p, i) => (
          <div key={p.name} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 0', borderTop: i ? '1px solid var(--border)' : 'none', marginTop: i ? 0 : 8, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <p style={{ fontWeight: 700, fontSize: 13 }}>{p.name} <span style={{ ...SUB, fontWeight: 400 }}>· you spent {nzd(p.spend)} there</span></p>
              <p style={SUB}>{p.what}</p>
            </div>
            <a href={p.url} target="_blank" rel="noopener noreferrer" style={{ ...BTN, textDecoration: 'none' }}>Their site <IconExternalLink size={12} /></a>
            <button onClick={() => { setEditId(null); setForm({ ...EMPTY, program: p.name }) }} style={BTN}>I’ve joined</button>
          </div>
        ))}
        <p style={{ ...SUB, fontSize: 11, marginTop: 10 }}>
          Programmes change often (New World’s Clubcard is becoming Club+ and losing its fuel discount; AA Smartfuel has ended), so check each one’s current terms before joining. Last checked {LOYALTY_CHECKED}.
          Joining usually means marketing emails: use your competitions address.
        </p>
      </div>
    </div>
  )
}
