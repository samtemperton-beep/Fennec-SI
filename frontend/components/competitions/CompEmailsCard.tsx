'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { IconRefresh, IconMailOff, IconTrash, IconPin, IconTrophy } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'

// Competitions → Promoter emails: who has emailed the +comps address (read
// from Gmail headers by the server), which competition they're from, and,
// once it's drawn, one press to unsubscribe or to ask them to delete your
// details. Nothing is sent or unsubscribed without a press.

const supabase = createClient()
interface Sender {
  id: string; sender: string; name: string | null; domain: string; subject: string | null
  first_seen: string; last_seen: string; one_click: boolean; unsubscribe_url: string | null; unsubscribe_mailto: string | null
  maybe_won: boolean; status: 'active' | 'unsubscribed' | 'kept'; unsubscribed_at: string | null
  to_address?: string | null
  competitions: { id: string; title: string; closes_on: string | null; draw_on: string | null } | null
}
const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }
const BTN: React.CSSProperties = { padding: '5px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }
const PRIMARY: React.CSSProperties = { ...BTN, background: 'var(--primary)', color: 'white', border: 'none' }
const todayNZ = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const nice = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const drawOf = (s: Sender) => s.competitions ? (s.competitions.draw_on ?? (s.competitions.closes_on ? addDays(s.competitions.closes_on, 14) : null)) : null

function deleteRequest(s: Sender, me: { name: string; address: string | null }) {
  const comp = s.competitions?.title ? `the "${s.competitions.title}" competition` : 'one of your competitions'
  const subject = 'Please unsubscribe me and delete my details'
  const body = [
    'Hi,', '',
    `I entered ${comp}${me.address ? ` using ${me.address}` : ''}. Now that it has been drawn, please:`,
    '- remove me from all of your mailing and marketing lists, and',
    '- delete the personal information you hold about me from the entry (name, email, phone, address and date of birth),',
    'and let me know once that has been done.', '',
    'Thanks,', me.name || '',
  ].join('\n')
  return `mailto:${encodeURIComponent(s.sender)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

export function CompEmailsCard({ address, myName }: { address: string | null; myName: string }) {
  const [rows, setRows] = useState<Sender[] | null>(null)
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  const [missing, setMissing] = useState(false)

  async function load() {
    const cols = 'id, sender, name, domain, subject, first_seen, last_seen, one_click, unsubscribe_url, unsubscribe_mailto, maybe_won, status, unsubscribed_at, competitions(id, title, closes_on, draw_on)'
    const get = (c: string) => supabase.from('competition_senders').select(c).order('last_seen', { ascending: false }).limit(300)
    let { data, error } = await get(`${cols}, to_address`)
    if (error && /to_address/.test(error.message)) ({ data, error } = await get(cols)) // before competition_address_migration.sql
    if (error) { if (/competition_senders/.test(error.message)) setMissing(true); else toast.error(error.message); setRows([]); return }
    setRows((data ?? []) as any)
  }
  useEffect(() => { load() }, [])

  async function scan() {
    setScanning(true)
    try {
      const r = await api.scanCompMail()
      toast.success(r.senders ? `${r.senders} sender${r.senders === 1 ? '' : 's'} found${r.newSenders ? `, ${r.newSenders} new` : ''}${r.maybeWon ? `. ${r.maybeWon} might be a win!` : ''}` : `Nothing has been sent to ${r.address} yet.`)
      await load()
    } catch (e: any) { toast.error(e.message) }
    setScanning(false)
  }

  async function mark(s: Sender, status: Sender['status']) {
    const patch = { status, unsubscribed_at: status === 'unsubscribed' ? new Date().toISOString() : null }
    const { error } = await supabase.from('competition_senders').update(patch).eq('id', s.id)
    if (error) return toast.error(error.message)
    setRows(rs => rs!.map(r => r.id === s.id ? { ...r, ...patch } : r))
  }

  async function unsubscribe(s: Sender) {
    setBusy(s.id)
    try {
      const r = await api.unsubscribeSender(s.id)
      if (r.done) { toast.success(`Unsubscribed from ${s.name ?? s.sender}`); setRows(rs => rs!.map(x => x.id === s.id ? { ...x, status: 'unsubscribed', unsubscribed_at: new Date().toISOString() } : x)) }
      else if (r.open) {
        window.open(r.open, '_blank', 'noopener,noreferrer')
        toast(`Their unsubscribe page is open in a new tab. Finish there, and Fennec has marked it done.`)
        await mark(s, 'unsubscribed')
      } else toast.error('They didn’t include an unsubscribe link. Use the unsubscribe link at the bottom of one of their emails, or ask them to delete your details.')
    } catch (e: any) { toast.error(e.message) }
    setBusy(null)
  }

  async function remove(s: Sender) {
    const { error } = await supabase.from('competition_senders').delete().eq('id', s.id)
    if (error) return toast.error(error.message)
    setRows(rs => rs!.filter(r => r.id !== s.id))
  }

  if (missing) return null
  const today = todayNZ()
  const all = rows ?? []
  const active = all.filter(s => s.status === 'active')
  const done = all.filter(s => s.status !== 'active')
  const drawn = (s: Sender) => { const d = drawOf(s); return !!d && d <= today }
  const sorted = [...active].sort((a, b) => Number(b.maybe_won) - Number(a.maybe_won) || Number(drawn(b)) - Number(drawn(a)) || b.last_seen.localeCompare(a.last_seen))
  const ready = active.filter(s => drawn(s) && !s.maybe_won).length

  return (
    <div className="card" style={{ padding: 20, marginTop: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16 }}>Promoter emails</p>
          <p style={SUB}>
            {address ? <>Who has emailed {address}. {ready ? <b>{ready} drawn and ready to unsubscribe.</b> : 'After a draw, unsubscribe here.'} Checked weekly.</> : 'Connect Gmail to see who emails your competitions address.'}
          </p>
        </div>
        {address && <button onClick={scan} disabled={scanning} style={BTN}>{scanning ? <LoadingSpinner size={12} /> : <IconRefresh size={13} />} Check emails</button>}
      </div>

      {rows === null ? <div style={{ padding: 16 }}><LoadingSpinner size={18} /></div> : sorted.length === 0 ? (
        <p style={{ ...SUB, marginTop: 12 }}>{address ? 'No promoter emails yet. Enter with your competitions address and they’ll show up here.' : ''}</p>
      ) : (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column' }}>
          {sorted.map(s => {
            const d = drawOf(s)
            return (
              <div key={s.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 0', borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <p style={{ fontSize: 13, fontWeight: 600 }}>
                    {s.maybe_won && <span style={{ color: '#b77f00', marginRight: 6 }}><IconTrophy size={13} style={{ verticalAlign: -2 }} /> Might be a win</span>}
                    {s.name ?? s.domain} <span style={{ color: 'var(--text3)', fontWeight: 400, fontSize: 11 }}>{s.sender}</span>
                  </p>
                  <p style={{ ...SUB, fontSize: 11 }}>
                    {s.competitions ? s.competitions.title : 'Not matched to a competition'}
                    {d ? (d <= today ? ` · drawn ${nice(d)}${s.competitions?.draw_on ? '' : ' (about)'}` : ` · draw ${nice(d)}${s.competitions?.draw_on ? '' : ' (about)'}`) : ''}
                    {s.subject ? ` · latest: “${s.subject}”` : ''}
                  </p>
                  {s.to_address && s.to_address !== address && /@(duck\.com|mozmail\.com|simplelogin\.|aleeas\.com|slmail\.me|anonaddy\.|addy\.io|privaterelay\.appleid\.com|passmail\.)/.test(s.to_address) && (
                    <p style={{ ...SUB, fontSize: 11 }}>Sent to your alias {s.to_address}. After the draw you can also just turn that alias off in your alias service.</p>
                  )}
                  {s.maybe_won && <p style={{ ...SUB, fontSize: 11, color: '#b77f00' }}>Open the email to check. A real prize never asks for a fee or your bank or card details.</p>}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button onClick={() => unsubscribe(s)} disabled={busy === s.id} style={drawn(s) && !s.maybe_won ? PRIMARY : BTN} title={s.one_click ? 'Unsubscribes straight away' : 'Opens their unsubscribe page'}>
                    {busy === s.id ? <LoadingSpinner size={12} /> : <IconMailOff size={12} />} Unsubscribe
                  </button>
                  <a href={deleteRequest(s, { name: myName, address })} style={{ ...BTN, textDecoration: 'none' }} title="Opens an email to them, ready to send">Ask to delete my details</a>
                  <button onClick={() => mark(s, 'kept')} style={{ ...BTN, color: 'var(--text2)' }} title="Keep getting their emails"><IconPin size={12} /> Keep</button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {done.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <button onClick={() => setShowDone(v => !v)} style={{ background: 'none', border: 'none', color: 'var(--primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
            {showDone ? 'Hide' : 'Show'} {done.length} unsubscribed or kept
          </button>
          {showDone && done.map(s => (
            <div key={s.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', fontSize: 12, borderTop: '1px solid var(--border)' }}>
              <span style={{ flex: 1 }}>{s.name ?? s.domain} <span style={{ color: 'var(--text3)' }}>{s.sender}</span></span>
              <span style={{ color: 'var(--text2)' }}>{s.status === 'kept' ? 'Kept' : `Unsubscribed${s.unsubscribed_at ? ` ${nice(s.unsubscribed_at.slice(0, 10))}` : ''}`}</span>
              <button onClick={() => mark(s, 'active')} style={BTN}>Undo</button>
              <button onClick={() => remove(s)} style={{ ...BTN, color: 'var(--text2)' }} aria-label="Remove from list"><IconTrash size={12} /></button>
            </div>
          ))}
          {showDone && <p style={{ ...SUB, fontSize: 11, marginTop: 6 }}>If emails keep coming a week after unsubscribing, mark them as spam in Gmail.</p>}
        </div>
      )}
    </div>
  )
}
