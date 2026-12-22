'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { IconFlag, IconSend, IconTrash } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { Avatar } from '@/components/shared/Avatar'
import { H2, SUB, BTN, PRIMARY, inp } from '@/components/deals/shared'
import { CARD, type Person } from './shared'

// The league's chat, only for the people in it. Looks for new messages while
// it's on screen, which is also what marks them as read.

interface Message { id: string; user_id: string; body: string; created_at: string }
const EVERY = 15_000
const LIMIT = 500

export function Chat({ id, me, isOwner, people }: { id: string; me: string; isOwner: boolean; people: Person[] }) {
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const newest = messages?.[messages.length - 1]?.id

  const load = useCallback(() => api.leagueChat(id).then(d => { setMessages((d as { messages: Message[] }).messages); setError(null) }, (e: Error) => setError(e.message)), [id])
  useEffect(() => {
    // Only once it's been scrolled to, so opening the league doesn't mark messages as read unseen.
    let visible = false
    const seen = new IntersectionObserver(([e]) => { const was = visible; visible = e.isIntersecting; if (visible && !was) load() })
    if (card.current) seen.observe(card.current)
    const t = setInterval(() => { if (visible && !document.hidden) load() }, EVERY)
    if (window.location.hash === '#chat') card.current?.scrollIntoView({ block: 'center' })
    return () => { seen.disconnect(); clearInterval(t) }
  }, [load])
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight }, [newest])

  async function send() {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    try { setMessages((await api.sendLeagueChat(id, body) as { messages: Message[] }).messages); setText('') } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }
  async function remove(m: Message) {
    if (!confirm('Delete this message for everyone?')) return
    try { await api.removeLeagueChat(id, m.id); setMessages(x => x?.filter(y => y.id !== m.id) ?? null) } catch (e: any) { toast.error(e.message) }
  }
  async function report(m: Message) {
    if (!confirm('Report this message to Fennec?')) return
    try { await api.reportLeagueChat(id, m.id); toast.success('Reported. Thanks for letting us know.') } catch (e: any) { toast.error(e.message) }
  }
  const when = (iso: string) => {
    const d = new Date(iso)
    const time = d.toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit' })
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short' })}, ${time}`
  }
  const icon: React.CSSProperties = { ...BTN, border: 'none', padding: 4, color: 'var(--text2)' }

  return (
    <div id="chat" ref={card} style={CARD}>
      <p style={H2}>Chat</p>
      <p style={{ ...SUB, marginTop: 2 }}>Only people in this league can see it.</p>
      <div ref={list} role="log" aria-label="League chat" tabIndex={0} style={{ maxHeight: 360, overflowY: 'auto', margin: '12px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error && !messages && <p style={SUB}>{error}</p>}
        {!messages && !error && <p style={SUB}>Loading…</p>}
        {messages?.length === 0 && <p style={SUB}>Nothing here yet. Say hello, or tell them who’s going to win.</p>}
        {messages?.map(m => {
          const p = people.find(x => x.id === m.user_id)
          const mine = m.user_id === me
          return (
            <div key={m.id} style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
              <Avatar username={p?.name ?? '?'} avatarColor={p?.avatarColor} avatarEmoji={p?.avatarEmoji} avatarUrl={p?.avatarUrl} size={28} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: 13 }}><b>{mine ? 'You' : p?.name ?? 'Former member'}</b> <span style={{ ...SUB, fontSize: 11 }}>{when(m.created_at)}</span></p>
                <p style={{ fontSize: 14, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.body}</p>
              </div>
              {!mine && <button aria-label="Report this message" title="Report" style={icon} onClick={() => report(m)}><IconFlag size={13} /></button>}
              {(mine || isOwner) && <button aria-label="Delete this message" title="Delete" style={icon} onClick={() => remove(m)}><IconTrash size={13} /></button>}
            </div>
          )
        })}
      </div>
      <form onSubmit={e => { e.preventDefault(); send() }} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <textarea value={text} rows={1} maxLength={LIMIT} onChange={e => setText(e.target.value)} placeholder="Write a message" aria-label="Write a message"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} style={{ ...inp, flex: 1, resize: 'vertical', minHeight: 38, fontFamily: 'inherit' }} />
        <button type="submit" disabled={busy || !text.trim()} style={{ ...PRIMARY, padding: '10px 14px', opacity: busy || !text.trim() ? 0.5 : 1 }}><IconSend size={14} /> Send</button>
      </form>
      {text.length > LIMIT - 100 && <p style={{ ...SUB, marginTop: 4 }}>{LIMIT - text.length} characters left</p>}
    </div>
  )
}
