'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { IconArrowLeft, IconCopy, IconShare, IconTournament, IconTrophy, IconX, IconArrowsExchange, IconCheck, IconRefresh, IconChevronDown } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { Avatar } from '@/components/shared/Avatar'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { SharePicker, even, type Holding } from '@/components/shared/SharePicker'
import { MirrorChart } from '@/components/mirrors/MirrorChart'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd } from '@/components/deals/shared'
import { Chat } from './Chat'
import { RealShares } from './RealShares'
import { DraftBoard, DraftRoom, DraftSetup, type Draft } from './DraftRoom'
import { CARD, TITLE, marketOf, addDays, defaultStart, longDate, pct, place, stateText, tone, type Person, type Rules, type State } from './shared'
import { RuleChips } from './LeaguesPage'

// One league: inviting friends and picking a team before it starts, then the
// table, chart, everyone's picks and swaps, and the result at the end.

interface Position { symbol: string; name: string; value: number; weight: number; gain_pct: number | null; waiting: boolean; swapping_to: string | null }
interface Standing { user_id: string; value: number; gain_pct: number; rank: number; payout: number; weeks_won: number; positions: Position[] }
interface Table { as_of: string; pot: number; standings: Standing[]; weeks: { week: number; from: string; to: string; winners: string[]; gain_pct: number }[]; series: { user_id: string; points: { date: string; value: number }[] }[] }
interface League {
  id: string; name: string; rules: Rules; state: State; starts_on: string; ends_on: string; locks_at: string; today: string
  me: string; unnamed: boolean; is_owner: boolean; owner_id: string | null; max_people: number; invite_code: string | null
  people: Person[]; members: { user_id: string; picked: boolean }[]; my_picks: Holding[]
  swaps: { user_id: string; sold: string; bought: string; made_at: string }[]; swaps_left: number; swaps_renew_on: string; swap_weeks: number
  table: Table | null; unpriced: string[]
  draft: Draft | null; wishlist: string[]; pool: number; unread: number
}

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)']

export function LeaguePage({ id }: { id: string }) {
  const router = useRouter()
  const [l, setL] = useState<League | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => api.league(id).then(d => { setL(d as League); setError(null) }, (e: Error) => setError(e.message))
  useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep up with a draft while it's on screen, more often when turns are short.
  // Before it begins, look now and then so everyone sees it start.
  const watching = l?.state === 'drafting' ? ((l.rules.turn_minutes ?? 480) < 60 ? 5_000 : 30_000) : l?.state === 'open' && l.rules.draft ? 30_000 : 0
  useEffect(() => {
    if (!watching) return
    const t = setInterval(() => { if (!document.hidden) load() }, watching)
    return () => clearInterval(t)
  }, [watching, id]) // eslint-disable-line react-hooks/exhaustive-deps

  const back = <Link href="/app/leagues" style={{ ...SUB, display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}><IconArrowLeft size={13} /> All leagues</Link>
  if (error && !l) return <div>{back}<div style={{ ...CARD, marginTop: 10 }}><p style={H2}>Leagues</p><p style={{ ...SUB, marginTop: 6 }}>{error}</p></div></div>
  if (!l) return <LoadingSpinner />

  const drafted = l.state === 'drafting' || l.state === 'ready'
  const before = l.state === 'open' || l.state === 'waiting' || drafted
  async function leave() {
    if (!l) return
    const deleting = before && l.is_owner
    if (!confirm(deleting ? `Delete “${l.name}” for everyone? This can't be undone.` : before || l.state === 'finished' ? `Leave “${l.name}”?` : `Leave “${l.name}”? You'll come off the table and can't rejoin.`)) return
    try { if (deleting) await api.removeLeague(l.id); else await api.leaveLeague(l.id); toast.success(deleting ? 'League deleted' : 'You’ve left the league'); router.push('/app/leagues') }
    catch (e: any) { toast.error(e.message) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        {back}
        <h1 style={{ ...TITLE, marginTop: 8 }}><IconTournament size={22} /> {l.name}</h1>
        <p style={{ ...SUB, fontSize: 13, marginTop: 4 }}>{l.state === 'open' && l.rules.draft ? 'Waiting for the draft' : stateText[l.state]} · {longDate(l.starts_on)} to {longDate(l.ends_on)}</p>
        <RuleChips rules={l.rules} swapWeeks={l.swap_weeks} />
        {l.unnamed && <p style={{ ...SUB, marginTop: 10 }}>The others see you as “Fennec member”. <Link href="/app/settings" style={{ color: 'var(--primary)', fontWeight: 600 }}>Add a username</Link> so they know who you are.</p>}
      </div>

      {l.state === 'drafting' && l.draft ? <DraftRoom l={l} draft={l.draft} reload={load} />
        : l.state === 'ready' && l.draft ? <Ready l={l} draft={l.draft} reload={load} />
        : before ? <Before l={l} reload={load} /> : <Playing l={l} reload={load} />}
      {!before && l.draft && <DraftBoard draft={l.draft} people={l.people} me={l.me} title="How the draft went" />}

      <RealShares leagueId={l.id} teamGain={l.table?.standings.find(s => s.user_id === l.me)?.gain_pct ?? null} />

      <Chat id={l.id} me={l.me} isOwner={l.is_owner} people={l.people} />

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <p style={{ ...SUB, fontSize: 11, maxWidth: 680 }}>
          Pretend money only: nothing is bought, and Fennec doesn’t take, hold or pay out money. Picks count from the close of the next trading day after the league starts{l.rules.swaps > 0 ? ', and swaps go through at the close of the next trading day that opens after you make them' : ''}.
          Scores use share prices alone, with no dividends, fees, tax or exchange-rate moves. Prices can be delayed. This is a game, not financial advice.
        </p>
        {(l.state !== 'drafting' || l.is_owner) && <button style={BTN} onClick={leave}>{before && l.is_owner ? 'Delete league' : 'Leave league'}</button>}
      </div>
    </div>
  )
}

// ── Before the start ─────────────────────────────────────────────────────────
function Before({ l, reload }: { l: League; reload: () => void }) {
  const person = (id: string) => l.people.find(p => p.id === id)
  const link = `${typeof window === 'undefined' ? '' : window.location.origin}/app/leagues?join=${l.invite_code}`
  const [start, setStart] = useState(l.state === 'waiting' ? defaultStart(l.today) : l.starts_on)
  const ready = l.members.filter(m => m.picked).length

  async function copy() {
    try { await navigator.clipboard.writeText(link); toast.success('Link copied') } catch { toast.error('Couldn’t copy. Select the link and copy it instead.') }
  }
  async function share() {
    try { await navigator.share({ title: `Join my league: ${l.name}`, text: `Join “${l.name}” on Fennec. Pick a team of shares with pretend money and see who does best.`, url: link }) } catch { /* closed the share sheet */ }
  }
  async function move() {
    try { await api.updateLeague(l.id, { starts_on: start }); toast.success('Start date changed'); reload() } catch (e: any) { toast.error(e.message) }
  }
  async function remove(p: Person) {
    if (!confirm(`Remove ${p.name} from the league? The invite link will change too.`)) return
    try { await api.removeLeagueMember(l.id, p.id); reload() } catch (e: any) { toast.error(e.message) }
  }

  return (
    <>
      {l.state === 'waiting' && (
        <div style={{ ...CARD, borderLeft: '4px solid #f59e0b' }}>
          <p style={H2}>{l.rules.draft ? 'The start date passed before the draft' : 'The start date passed without two teams'}</p>
          <p style={{ ...SUB, marginTop: 4 }}>{l.is_owner ? 'Choose a new start date below, then give your friends a nudge.' : `${person(l.owner_id ?? '')?.name ?? 'The person who made it'} needs to choose a new start date.`}</p>
        </div>
      )}
      <div style={CARD}>
        <p style={H2}>Invite your friends</p>
        <p style={{ ...SUB, marginTop: 2 }}>Anyone with this link can join until the {l.rules.draft ? 'draft' : 'league'} starts, up to {l.max_people} people. New to Fennec? They can sign up free from the link.</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <input readOnly value={link} onFocus={e => e.target.select()} aria-label="Invite link" style={{ ...inp, flex: '1 1 260px', width: 'auto' }} />
          <button style={PRIMARY} onClick={copy}><IconCopy size={13} /> Copy link</button>
          {typeof navigator !== 'undefined' && 'share' in navigator && <button style={BTN} onClick={share}><IconShare size={13} /> Share</button>}
        </div>
        <p style={{ ...LABEL, margin: '16px 0 8px' }}>Who’s in: {l.members.length}{l.rules.draft ? '' : `, ${ready} with a team`}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {l.members.map(m => {
            const p = person(m.user_id)
            if (!p) return null
            return (
              <div key={m.user_id} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13 }}>
                <Avatar username={p.name} avatarColor={p.avatarColor} avatarEmoji={p.avatarEmoji} avatarUrl={p.avatarUrl} size={28} />
                <span style={{ fontWeight: 600 }}>{p.name}{m.user_id === l.me ? ' (you)' : ''}</span>
                {!l.rules.draft && <span style={{ ...SUB, display: 'inline-flex', alignItems: 'center', gap: 3 }}>{m.picked ? <><IconCheck size={13} style={{ color: 'var(--green)' }} /> Team picked</> : 'Still picking'}</span>}
                {l.is_owner && m.user_id !== l.me && <button aria-label={`Remove ${p.name}`} style={{ ...BTN, border: 'none', padding: 4 }} onClick={() => remove(p)}><IconX size={13} /></button>}
              </div>
            )
          })}
        </div>
        {l.is_owner && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Starts on</span>
              <input type="date" value={start} min={addDays(l.today, 1)} max={addDays(l.today, 60)} onChange={e => setStart(e.target.value)} style={{ ...inp, width: 170 }} /></label>
            {start !== l.starts_on && <button style={PRIMARY} onClick={move}>Change start date</button>}
          </div>
        )}
      </div>
      {l.rules.draft ? <DraftSetup l={l} reload={reload} /> : <TeamPicker l={l} onSaved={reload} />}
    </>
  )
}

/** The draft is done and the league hasn't begun. */
function Ready({ l, draft, reload }: { l: League; draft: Draft; reload: () => void }) {
  const [start, setStart] = useState(l.starts_on)
  async function move() {
    try { await api.updateLeague(l.id, { starts_on: start }); toast.success('Start date changed'); reload() } catch (e: any) { toast.error(e.message) }
  }
  return (
    <>
      <div style={CARD}>
        <p style={H2}>The draft is done</p>
        <p style={{ ...SUB, marginTop: 2 }}>The league starts on {longDate(l.starts_on)}, with equal money in each pick. Your team:</p>
        <ul style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0 0', padding: 0, listStyle: 'none' }}>{l.my_picks.map(p => <li key={p.symbol} style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '4px 9px', fontSize: 12, fontWeight: 600 }}>{p.symbol}</li>)}</ul>
        {l.is_owner && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Starts on</span>
              <input type="date" value={start} min={addDays(l.today, 1)} max={addDays(l.today, 60)} onChange={e => setStart(e.target.value)} style={{ ...inp, width: 170 }} /></label>
            {start !== l.starts_on && <button style={PRIMARY} onClick={move}>Change start date</button>}
          </div>
        )}
      </div>
      <DraftBoard draft={draft} people={l.people} me={l.me} title="Everyone’s picks" />
    </>
  )
}

function TeamPicker({ l, onSaved }: { l: League; onSaved: () => void }) {
  const r = l.rules
  const [picks, setPicks] = useState<Holding[]>(l.my_picks)
  const [touched, setTouched] = useState(l.my_picks.length > 0)
  const [editing, setEditing] = useState(!l.my_picks.length)
  const [busy, setBusy] = useState(false)
  const total = Math.round(picks.reduce((a, h) => a + h.weight, 0) * 10) / 10
  const symbols = picks.map(p => p.symbol)

  // Until the % are changed by hand, adding or removing one keeps the split even.
  const setList = (s: string[]) => setPicks(touched ? s.map(x => picks.find(h => h.symbol === x) ?? { symbol: x, weight: 0 }) : even(s))
  const tooBig = picks.filter(p => p.weight > r.max_weight)
  const problem = picks.length < r.min_picks ? `Add ${r.min_picks - picks.length} more pick${r.min_picks - picks.length === 1 ? '' : 's'}.`
    : tooBig.length ? `The most in one pick is ${r.max_weight}%, so lower ${tooBig.map(p => p.symbol).join(' and ')}.`
    : Math.abs(total - 100) > 0.5 ? `Your team adds up to ${total}%. It needs to be 100%.` : null

  async function save() {
    if (problem) { toast.error(problem); return }
    setBusy(true)
    try { await api.saveLeagueTeam(l.id, picks); toast.success('Team saved'); setEditing(false); onSaved() } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }
  const lock = new Date(l.locks_at).toLocaleString('en-NZ', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Pacific/Auckland' })

  if (!editing) return (
    <div style={CARD}>
      <p style={H2}>Your team is in</p>
      <p style={{ ...SUB, marginTop: 2 }}>{l.state === 'open' ? `You can change it until midnight as ${lock} begins. ` : ''}Nobody else can see your picks until the league starts.</p>
      <ul style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0 12px', padding: 0, listStyle: 'none' }}>{l.my_picks.map(p => <li key={p.symbol} style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '4px 9px', fontSize: 12, fontWeight: 600 }}>{p.symbol} {p.weight}%</li>)}</ul>
      <button style={BTN} onClick={() => { setPicks(l.my_picks); setTouched(true); setEditing(true) }}>Change my team</button>
    </div>
  )
  return (
    <div style={CARD}>
      <p style={H2}>{l.my_picks.length ? 'Change your team' : 'Pick your team'}</p>
      <p style={{ ...SUB, marginTop: 2, marginBottom: 12 }}>
        Spread your pretend {nzd(r.budget)} over {r.min_picks === r.max_picks ? r.min_picks : `${r.min_picks} to ${r.max_picks}`} picks, with up to {r.max_weight}% in each. Your picks stay hidden from the others until the league starts.
      </p>
      <SharePicker chosen={symbols} room={r.max_picks - picks.length} fullMessage={`This league allows up to ${r.max_picks} picks`} allow={s => r.markets.includes(marketOf(s))} onAdd={s => setList([...symbols, s])} />
      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <p style={{ fontWeight: 700, fontSize: 14 }}>Your team: {picks.length} pick{picks.length === 1 ? '' : 's'}</p>
          {picks.length > 1 && <button style={BTN} onClick={() => { setTouched(false); setPicks(even(symbols)) }}>Split evenly</button>}
        </div>
        {picks.map((h, i) => (
          <div key={h.symbol} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span style={{ fontWeight: 700, width: 100 }}>{h.symbol}</span>
            <input type="number" min={1} max={r.max_weight} step={0.1} value={h.weight || ''} aria-label={`${h.symbol} share of your budget, percent`}
              onChange={e => { setTouched(true); setPicks(picks.map((x, j) => (j === i ? { ...x, weight: Math.max(0, Math.min(100, Number(e.target.value))) } : x))) }} style={{ ...inp, width: 90 }} /> %
            <span style={{ ...SUB, width: 70 }}>{nzd(r.budget * h.weight / 100)}</span>
            <button aria-label={`Remove ${h.symbol}`} style={{ ...BTN, border: 'none' }} onClick={() => setList(symbols.filter(s => s !== h.symbol))}><IconX size={13} /></button>
          </div>
        ))}
        {problem && <p style={SUB}>{problem}</p>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button disabled={busy || !!problem} onClick={save} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: busy || problem ? 0.5 : 1 }}>{busy ? 'Checking prices…' : 'Save my team'}</button>
        {l.my_picks.length > 0 && <button style={{ ...BTN, padding: '9px 14px', fontSize: 13 }} onClick={() => setEditing(false)}>Cancel</button>}
      </div>
    </div>
  )
}

// ── Running and finished ─────────────────────────────────────────────────────
function Playing({ l, reload }: { l: League; reload: () => void }) {
  const router = useRouter()
  const [open, setOpen] = useState<string | null>(l.me)
  const [swapping, setSwapping] = useState(false)
  const [again, setAgain] = useState<string | null>(null)
  const t = l.table!
  const person = (id: string): Person => l.people.find(p => p.id === id) ?? { id, name: 'Former member' }
  const label = (id: string) => (id === l.me ? 'You' : person(id).name)
  const mine = t.standings.find(s => s.user_id === l.me)
  const done = l.state === 'finished'
  const winners = t.standings.filter(s => s.rank === 1)
  const noTeam = l.members.filter(m => !m.picked).map(m => label(m.user_id))

  // The chart fits five: you and the leaders. Lines keep the order people joined, so colours don't move with rank.
  const chosen = new Set([...(mine ? [l.me] : []), ...t.standings.map(s => s.user_id)].filter((x, i, a) => a.indexOf(x) === i).slice(0, COLORS.length))
  const series = t.series.filter(s => chosen.has(s.user_id)).map((s, i) => ({ id: s.user_id, name: label(s.user_id), color: COLORS[i], points: s.points.map(p => ({ date: p.date, delta: Math.round((p.value - l.rules.budget) * 100) / 100 })) }))
  const lastWeek = t.weeks[t.weeks.length - 1]
  const today = (id: string) => { const p = t.series.find(s => s.user_id === id)?.points ?? []; return l.state === 'live' && p.length > 1 ? (p[p.length - 1].value / p[p.length - 2].value - 1) * 100 : null }
  const starting = t.standings.length > 0 && t.standings.every(s => s.positions.every(p => p.waiting))

  async function rematch() {
    try { const { id } = await api.rematchLeague(l.id, again!); toast.success('Rematch made. Everyone’s been sent an invite.'); router.push(`/app/leagues/${id}`) } catch (e: any) { toast.error(e.message) }
  }

  return (
    <>
      {done && (
        <div style={{ ...CARD, borderLeft: '4px solid #f59e0b' }}>
          <p style={{ ...H2, fontSize: 19, display: 'flex', gap: 8, alignItems: 'center' }}><IconTrophy size={20} style={{ color: '#f59e0b' }} />
            {winners.length === 1 ? (winners[0].user_id === l.me ? 'You won!' : `${label(winners[0].user_id)} won`) : `A tie: ${winners.map(w => label(w.user_id)).join(' and ')}`}</p>
          <p style={{ ...SUB, fontSize: 13, marginTop: 4 }}>
            Finished on {pct(winners[0]?.gain_pct ?? 0)}.{mine && mine.rank > 1 ? ` You came ${place(mine.rank)} with ${pct(mine.gain_pct)}.` : ''}{mine && mine.payout > 0 ? ` Your share of the pretend pot: ${nzd(mine.payout, mine.payout % 1 !== 0)}.` : ''}
          </p>
          <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {again == null ? <button style={PRIMARY} onClick={() => setAgain(defaultStart(l.today))}><IconRefresh size={13} /> Rematch</button> : <>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}><span style={LABEL}>Starts on</span><input type="date" value={again} min={addDays(l.today, 1)} max={addDays(l.today, 60)} onChange={e => setAgain(e.target.value)} style={{ ...inp, width: 170 }} /></label>
              <button style={PRIMARY} onClick={rematch}>Make it and invite everyone</button>
              <button style={BTN} onClick={() => setAgain(null)}>Cancel</button></>}
          </div>
        </div>
      )}
      {l.state === 'finishing' && <div style={CARD}><p style={H2}>That’s time!</p><p style={{ ...SUB, marginTop: 4 }}>The last closing prices are still coming in, so the places below could change. The final result should be here soon.</p></div>}
      {starting && <div style={CARD}><p style={H2}>Teams are locked in</p><p style={{ ...SUB, marginTop: 4 }}>Everyone starts level. Scores begin to move once each market has had its first close: NZX and ASX shares this evening on a trading day, US shares the next morning.</p></div>}

      <div style={CARD}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
          <p style={H2}>{done ? 'Final table' : 'The table'}</p>
          {t.pot > 0 && <p style={SUB}>Pretend pot: <b style={{ color: 'var(--text)' }}>{nzd(t.pot)}</b></p>}
        </div>
        {t.standings.map(s => {
          const p = person(s.user_id)
          const shown = open === s.user_id
          return (
            <div key={s.user_id} style={{ borderTop: '1px solid var(--border)', background: s.user_id === l.me ? 'var(--surface2)' : undefined }}>
              <button aria-expanded={shown} onClick={() => setOpen(shown ? null : s.user_id)} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: '10px 8px', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text)', textAlign: 'left' }}>
                <span style={{ fontWeight: 800, fontSize: 15, width: 34, fontVariantNumeric: 'tabular-nums' }}>{place(s.rank)}</span>
                <Avatar username={p.name} avatarColor={p.avatarColor} avatarEmoji={p.avatarEmoji} avatarUrl={p.avatarUrl} size={32} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>{label(s.user_id)}</span>
                  <span style={{ ...SUB, display: 'block' }}>{[s.weeks_won ? `Manager of the week${s.weeks_won > 1 ? ` ×${s.weeks_won}` : ''}` : null, s.payout > 0 ? `${done ? 'Won' : 'In line for'} ${nzd(s.payout, s.payout % 1 !== 0)}` : null].filter(Boolean).join(' · ') || (shown ? 'Hide picks' : 'See picks')}</span>
                </span>
                <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  <span style={{ fontWeight: 800, fontSize: 15, color: tone(s.gain_pct), display: 'block' }}>{pct(s.gain_pct)}</span>
                  <span style={SUB}>{nzd(s.value)}{today(s.user_id) != null && ` · today ${pct(today(s.user_id)!)}`}</span>
                </span>
                <IconChevronDown size={16} style={{ color: 'var(--text2)', flexShrink: 0, transform: shown ? 'rotate(180deg)' : undefined }} />
              </button>
              {shown && <Picks s={s} swaps={l.swaps.filter(x => x.user_id === s.user_id)} />}
            </div>
          )
        })}
        {noTeam.length > 0 && <p style={{ ...SUB, marginTop: 8 }}>Didn’t pick a team in time: {noTeam.join(', ')}</p>}
        {l.unpriced.length > 0 && <p style={{ ...SUB, marginTop: 8 }}>No prices just now for {l.unpriced.join(', ')}, so {l.unpriced.length === 1 ? 'it’s' : 'they’re'} counted as cash until they’re back.</p>}
      </div>

      {l.state === 'live' && mine && l.rules.swaps > 0 && (
        <div style={CARD}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div><p style={H2}>Swaps</p><p style={{ ...SUB, marginTop: 2 }}>{l.swaps_left} left.{l.swaps_renew_on <= l.ends_on ? ` You get ${l.rules.swaps} again on ${longDate(l.swaps_renew_on)}; unused ones don’t carry over.` : ''}</p></div>
            {l.swaps_left > 0 && !swapping && <button style={PRIMARY} onClick={() => setSwapping(true)}><IconArrowsExchange size={13} /> Make a swap</button>}
          </div>
          {swapping && <SwapForm l={l} positions={mine.positions} onDone={() => { setSwapping(false); reload() }} onCancel={() => setSwapping(false)} />}
        </div>
      )}

      {series.length > 0 && series[0].points.length > 1 && (
        <div style={CARD}>
          <p style={H2}>{done ? 'How it played out' : 'So far'}</p>
          <p style={{ ...SUB, marginTop: 2, marginBottom: 12 }}>How far each team is above or below its starting {nzd(l.rules.budget)}.{t.standings.length > series.length ? ` The chart shows ${mine ? 'you and the leaders' : 'the leaders'}.` : ''}</p>
          <MirrorChart series={series} baseline="Starting money" label="How far each team is above or below its starting money over the league" />
        </div>
      )}

      {lastWeek && (
        <div style={CARD}>
          <p style={H2}>Manager of the week</p>
          {[...t.weeks].reverse().slice(0, 8).map(w => (
            <p key={w.week} style={{ fontSize: 13, marginTop: 6 }}><span style={{ ...SUB, display: 'inline-block', width: 70 }}>Week {w.week}</span> <b>{w.winners.map(label).join(' and ')}</b> <span style={{ color: tone(w.gain_pct), fontWeight: 600 }}>{pct(w.gain_pct)}</span></p>
          ))}
        </div>
      )}
    </>
  )
}

function Picks({ s, swaps }: { s: Standing; swaps: League['swaps'] }) {
  return (
    <div style={{ padding: '0 8px 12px 52px' }}>
      {[...s.positions].sort((a, b) => b.value - a.value).map((p, i) => (
        <div key={`${p.symbol}${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '3px 0' }}>
          <span style={{ minWidth: 0 }}><b>{p.symbol}</b> <span style={SUB}>{p.name !== p.symbol ? `${p.name} · ` : ''}{p.weight}%{p.swapping_to ? ` · swapping to ${p.swapping_to} at the next close` : p.waiting ? ' · starts counting at the next close' : ''}</span></span>
          <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{nzd(p.value)} {p.gain_pct != null && <span style={{ color: tone(p.gain_pct), fontWeight: 600 }}>{pct(p.gain_pct)}</span>}</span>
        </div>
      ))}
      {swaps.length > 0 && <p style={{ ...SUB, marginTop: 6 }}>Swaps: {swaps.map(x => `${x.sold} for ${x.bought} (${new Date(x.made_at).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'Pacific/Auckland' })})`).join(', ')}</p>}
    </div>
  )
}

function SwapForm({ l, positions, onDone, onCancel }: { l: League; positions: Position[]; onDone: () => void; onCancel: () => void }) {
  const have = positions.map(p => p.swapping_to ?? p.symbol)
  const [sold, setSold] = useState('')
  const [bought, setBought] = useState('')
  const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true)
    try { await api.leagueSwap(l.id, sold, bought); toast.success(`${sold} will be swapped for ${bought}`); onDone() } catch (e: any) { toast.error(e.message); setBusy(false) }
  }
  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 5, maxWidth: 280, marginBottom: 14 }}>
        <span style={LABEL}>Swap out</span>
        <select value={sold} onChange={e => setSold(e.target.value)} style={inp}><option value="">Choose a pick…</option>{have.map(s => <option key={s}>{s}</option>)}</select>
      </label>
      {bought
        ? <p style={{ fontSize: 13 }}><span style={LABEL}>Swap in</span> <b>{bought}</b> <button style={{ ...BTN, marginLeft: 8 }} onClick={() => setBought('')}>Choose another</button></p>
        : <SharePicker single chosen={have} room={1} allow={s => l.rules.markets.includes(marketOf(s))} onAdd={setBought} />}
      {sold && bought && <p style={{ ...SUB, marginTop: 10 }}>All the money you have in {sold} moves to {bought} at the close of the next trading day that opens from now. Everyone will see it, and it can’t be undone.</p>}
      {l.today >= addDays(l.ends_on, -4) && <p style={{ ...SUB, marginTop: 6, fontWeight: 700, color: 'var(--text)' }}>The league ends on {longDate(l.ends_on)}, so a swap made now might not go through in time.</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button disabled={busy || !sold || !bought} onClick={go} style={{ ...PRIMARY, opacity: busy || !sold || !bought ? 0.5 : 1 }}>Make the swap</button>
        <button style={BTN} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}
