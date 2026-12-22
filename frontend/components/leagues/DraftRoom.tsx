'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { IconArrowUp, IconX } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { Avatar } from '@/components/shared/Avatar'
import { SharePicker } from '@/components/shared/SharePicker'
import { H2, SUB, LABEL, BTN, PRIMARY } from '@/components/deals/shared'
import { CARD, longDate, marketOf, turnText, type Person, type Rules } from './shared'

// Draft mode: take turns picking, and once a share is gone nobody else can have
// it. The server decides whose turn it is and picks when time runs out
// (backend/src/services/leagueDraft.ts); this shows it.

export interface Draft {
  done: boolean; order: string[]; turns: string[]
  picks: { n: number; user_id: string; symbol: string; auto: boolean }[]
  now: { n: number; user_id: string; deadline: string } | null
}
interface L { id: string; rules: Rules; me: string; is_owner: boolean; owner_id: string | null; starts_on: string; state: string; people: Person[]; members: { user_id: string }[]; wishlist: string[]; pool: number }

const nameOf = (people: Person[], id: string, me: string) => (id === me ? 'You' : people.find(p => p.id === id)?.name ?? 'Former member')

// ── Before the draft ─────────────────────────────────────────────────────────
export function DraftSetup({ l, reload }: { l: L; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const n = l.members.length
  const tooMany = n * l.rules.max_picks > l.pool
  const owner = l.people.find(p => p.id === l.owner_id)?.name ?? 'The person who made the league'

  async function begin() {
    if (!confirm(`Start the draft with ${n} people? Nobody else can join after this.`)) return
    setBusy(true)
    try { await api.startLeagueDraft(l.id); reload() } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }
  return (
    <>
      <div style={CARD}>
        <p style={H2}>The draft</p>
        <p style={{ ...SUB, marginTop: 2 }}>
          The order is drawn at random and turns round each time, so whoever picks last goes first in the next round. You each pick {l.rules.max_picks}, one at a time, with {turnText(l.rules.turn_minutes)} a turn. Once a share is taken, it’s gone. Everyone can see the picks.
        </p>
        {l.state === 'open' && (l.is_owner ? (
          <div style={{ marginTop: 12 }}>
            <button disabled={busy || n < 2 || tooMany} onClick={begin} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: busy || n < 2 || tooMany ? 0.5 : 1 }}>Start the draft</button>
            <p style={{ ...SUB, marginTop: 6 }}>{n < 2 ? 'You need at least one friend to join first.' : tooMany ? 'There are too many people for this many picks each.' : `Start it once everyone’s here, and before ${longDate(l.starts_on)}. Picks still to come when the league starts are made by Fennec.`}</p>
          </div>
        ) : <p style={{ ...SUB, marginTop: 8, fontWeight: 600, color: 'var(--text)' }}>{owner} starts the draft once everyone’s here.</p>)}
      </div>
      <WishList l={l} taken={[]} />
    </>
  )
}

// ── While it's on ────────────────────────────────────────────────────────────
export function DraftRoom({ l, draft, reload }: { l: L; draft: Draft; reload: () => void }) {
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const taken = draft.picks.map(p => p.symbol)
  const mine = draft.now?.user_id === l.me
  const gone = !!choice && taken.includes(choice)
  const left = l.wishlist.filter(s => !taken.includes(s))
  const next = draft.now ? draft.turns.findIndex((id, i) => i >= draft.now!.n && id === l.me) - draft.now.n : -1

  async function pick() {
    if (!draft.now) return
    setBusy(true)
    try { await api.leagueDraftPick(l.id, draft.now.n, choice); toast.success(`${choice} is yours`); setChoice('') } catch (e: any) { toast.error(e.message) }
    reload()
    setBusy(false)
  }
  return (
    <>
      {draft.now && (
        <div aria-live="polite" style={{ ...CARD, borderLeft: `4px solid ${mine ? 'var(--primary)' : 'var(--border)'}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <p style={{ ...H2, fontSize: 19 }}>{mine ? 'Your turn to pick' : `${nameOf(l.people, draft.now.user_id, l.me)} is picking`}</p>
              <p style={{ ...SUB, marginTop: 2 }}>Pick {draft.now.n + 1} of {draft.turns.length}{!mine && next > 0 ? ` · you’re up in ${next} pick${next === 1 ? '' : 's'}` : !mine && next < 0 ? ' · you’ve made all your picks' : ''}</p>
            </div>
            <Countdown to={draft.now.deadline} onEnd={reload} />
          </div>
          {mine && (
            <div style={{ borderTop: '1px solid var(--border)', marginTop: 14, paddingTop: 14 }}>
              {choice ? (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button disabled={busy || gone} onClick={pick} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: busy || gone ? 0.5 : 1 }}>{busy ? 'Checking…' : `Pick ${choice}`}</button>
                  <button style={{ ...BTN, padding: '9px 14px', fontSize: 13 }} onClick={() => setChoice('')}>Choose another</button>
                  <span style={SUB}>{gone ? 'Someone else has this one.' : 'You can’t change it afterwards.'}</span>
                </div>
              ) : <>
                {left.length > 0 && (
                  <div style={{ marginBottom: 14 }}>
                    <p style={{ ...LABEL, marginBottom: 6 }}>Still free on your wish list</p>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{left.map(s => <button key={s} style={{ ...BTN, border: '1px solid var(--border)' }} onClick={() => setChoice(s)}>{s}</button>)}</div>
                  </div>
                )}
                <SharePicker single chosen={taken} room={1} takenLabel="Taken" allow={s => l.rules.markets.includes(marketOf(s))} onAdd={setChoice} />
              </>}
            </div>
          )}
        </div>
      )}
      <DraftBoard draft={draft} people={l.people} me={l.me} title="Picks so far" />
      <WishList l={l} taken={taken} />
    </>
  )
}

function Countdown({ to, onEnd }: { to: string; onEnd: () => void }) {
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    let told = false
    const tick = () => {
      const ms = Date.parse(to) - Date.now()
      setLeft(Math.max(0, ms))
      if (ms <= -500 && !told) { told = true; onEnd() } // the server makes the pick when asked
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [to]) // eslint-disable-line react-hooks/exhaustive-deps
  if (left == null) return null
  const s = Math.ceil(left / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  return (
    <div style={{ textAlign: 'right' }}>
      <p role="timer" aria-live="off" style={{ fontWeight: 800, fontSize: 22, fontVariantNumeric: 'tabular-nums', color: s <= 30 ? 'var(--red)' : 'var(--text)' }}>{h ? `${h}h ${m}m` : `${m}:${String(s % 60).padStart(2, '0')}`}</p>
      <p style={SUB}>left for this pick</p>
    </div>
  )
}

/** Everyone's picks, one row each, in the order drawn. */
export function DraftBoard({ draft, people, me, title }: { draft: Draft; people: Person[]; me: string; title: string }) {
  const rounds = Array.from({ length: draft.turns.length / draft.order.length }, (_, i) => i)
  const cell: React.CSSProperties = { padding: '7px 8px', fontSize: 12, whiteSpace: 'nowrap', textAlign: 'left', borderTop: '1px solid var(--border)' }
  return (
    <div style={CARD}>
      <p style={H2}>{title}</p>
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr><th style={{ ...cell, ...SUB, borderTop: 'none' }}>Order</th>{rounds.map(r => <th key={r} style={{ ...cell, ...SUB, borderTop: 'none' }}>Round {r + 1}</th>)}</tr></thead>
          <tbody>
            {draft.order.map(id => {
              const p = people.find(x => x.id === id)
              return (
                <tr key={id} style={{ background: id === me ? 'var(--surface2)' : undefined }}>
                  <th scope="row" style={{ ...cell, fontWeight: 600 }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}><Avatar username={p?.name ?? '?'} avatarColor={p?.avatarColor} avatarEmoji={p?.avatarEmoji} avatarUrl={p?.avatarUrl} size={22} />{nameOf(people, id, me)}</span></th>
                  {rounds.map(r => {
                    const n = draft.turns.findIndex((x, i) => x === id && Math.floor(i / draft.order.length) === r)
                    const pick = draft.picks.find(x => x.n === n)
                    return <td key={r} style={{ ...cell, fontWeight: pick ? 700 : 400 }}>{pick ? <>{pick.symbol}{pick.auto && <span style={{ ...SUB, fontSize: 11, fontWeight: 400 }}> by Fennec</span>}</> : draft.now?.n === n ? <span style={{ color: 'var(--primary)', fontWeight: 700 }}>Picking…</span> : <span style={SUB}>–</span>}</td>
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Private: what Fennec picks from, top first, if your time runs out. */
function WishList({ l, taken }: { l: L; taken: string[] }) {
  const [list, setList] = useState(l.wishlist)
  async function save(next: string[]) {
    const was = list
    setList(next)
    try { await api.saveLeagueWishlist(l.id, next) } catch (e: any) { setList(was); toast.error(e.message) }
  }
  return (
    <div style={CARD}>
      <p style={H2}>Your wish list</p>
      <p style={{ ...SUB, marginTop: 2, marginBottom: 12 }}>If your time runs out, Fennec picks the first one here that’s still free. With nothing left on it, you get a well-known share at random. Only you can see this.</p>
      {list.length > 0 && (
        <ol style={{ margin: '0 0 14px', padding: 0, listStyle: 'none' }}>
          {list.map((s, i) => (
            <li key={s} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, padding: '3px 0' }}>
              <span style={{ ...SUB, width: 20 }}>{i + 1}</span>
              <b style={{ width: 90, textDecoration: taken.includes(s) ? 'line-through' : undefined, opacity: taken.includes(s) ? 0.55 : 1 }}>{s}</b>
              {taken.includes(s) && <span style={SUB}>Taken</span>}
              <button aria-label={`Move ${s} up`} disabled={i === 0} style={{ ...BTN, border: 'none', padding: 5, opacity: i === 0 ? 0.3 : 1 }} onClick={() => save(list.map((x, j) => (j === i - 1 ? s : j === i ? list[i - 1] : x)))}><IconArrowUp size={14} /></button>
              <button aria-label={`Remove ${s} from your wish list`} style={{ ...BTN, border: 'none', padding: 5 }} onClick={() => save(list.filter(x => x !== s))}><IconX size={14} /></button>
            </li>
          ))}
        </ol>
      )}
      <SharePicker chosen={[...list, ...taken]} room={30 - list.length} fullMessage="Your wish list can hold 30" allow={s => l.rules.markets.includes(marketOf(s))} onAdd={s => save([...list, s])} />
    </div>
  )
}
