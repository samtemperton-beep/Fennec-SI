'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { IconTournament, IconPlus, IconX, IconChevronRight } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd } from '@/components/deals/shared'
import { Record as SeasonRecord } from './Record'
import { CARD, TURNS, TITLE, addDays, defaultStart, lengthOf, longDate, pct, place, rulesList, stateText, tone, type Market, type Rules, type State } from './shared'

// Community → Leagues: friends each pick a team of shares with the same pretend
// budget and see whose does best. This page lists yours, makes a new one and
// opens a friend's invite (?join=CODE).

interface Row { id: string; name: string; preset: string; state: State; starts_on: string; ends_on: string; people: number; draft: boolean; my_turn: boolean; unread: number; picked: boolean; mine: { rank: number; gain_pct: number; of: number } | null }
interface Preset { id: string; name: string; desc: string; rules: Rules }
interface Data { leagues: Row[]; presets: Preset[]; today: string; max: number; swap_weeks: number }
interface Invite { id: string; name: string; rules: Rules; starts_on: string; ends_on: string; owner: string | null; people: number; state: State; joined: boolean; full: boolean }

export function LeaguesPage() {
  const params = useSearchParams()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  const code = params.get('join')

  useEffect(() => { api.leagues().then(d => setData(d as Data), (e: Error) => setError(e.message)) }, [])

  if (error) return <div style={CARD}><p style={H2}>Leagues</p><p style={{ ...SUB, marginTop: 6 }}>{error}</p></div>
  if (!data) return <LoadingSpinner />
  const { leagues, presets } = data

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ maxWidth: 620 }}>
          <h1 style={TITLE}><IconTournament size={22} /> Leagues</h1>
          <p style={{ ...SUB, fontSize: 13, marginTop: 4 }}>
            Like fantasy football, with shares. You and your friends each pick a team with the same pretend budget, and real share prices decide who wins.
          </p>
        </div>
        {!making && <button onClick={() => setMaking(true)} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}><IconPlus size={14} /> New league</button>}
      </div>

      {code && <InviteCard code={code} />}
      {making && <NewLeague presets={presets} today={data.today} swapWeeks={data.swap_weeks} onCancel={() => setMaking(false)} />}

      {!leagues.length && !making && !code && (
        <div style={CARD}>
          <p style={H2}>Start your first league</p>
          <p style={{ ...SUB, marginTop: 4 }}>Choose ready-made rules or set your own, send your friends the link, and pick your team before it starts. It takes at least two people.</p>
        </div>
      )}

      {leagues.map(l => (
        <Link key={l.id} href={`/app/leagues/${l.id}`} style={{ ...CARD, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, textDecoration: 'none', color: 'var(--text)' }}>
          <div>
            <p style={H2}>{l.name}</p>
            <p style={{ ...SUB, marginTop: 2 }}>
              {l.state === 'open' && l.draft ? 'Waiting for the draft' : stateText[l.state]} · {l.people} {l.people === 1 ? 'person' : 'people'} · {l.state === 'open' || l.state === 'drafting' || l.state === 'ready' ? `starts ${longDate(l.starts_on)}` : l.state === 'live' ? `ends ${longDate(l.ends_on)}` : l.state === 'waiting' ? 'not enough teams were picked in time' : `ended ${longDate(l.ends_on)}`}
            </p>
            {l.unread > 0 && <p style={{ ...SUB, fontWeight: 700, color: 'var(--primary)', marginTop: 2 }}>{l.unread >= 99 ? '99+' : l.unread} new message{l.unread === 1 ? '' : 's'}</p>}
            {l.my_turn && <p style={{ ...SUB, fontWeight: 700, color: 'var(--text)', marginTop: 2 }}>It’s your turn to pick</p>}
            {l.state === 'open' && !l.draft && !l.picked && <p style={{ ...SUB, fontWeight: 700, color: 'var(--text)', marginTop: 2 }}>You haven’t picked your team yet</p>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {l.mine && <div style={{ textAlign: 'right' }}><p style={{ fontWeight: 800, fontSize: 18 }}>{place(l.mine.rank)} <span style={{ ...SUB, fontWeight: 400 }}>of {l.mine.of}</span></p><p style={{ fontSize: 13, fontWeight: 600, color: tone(l.mine.gain_pct) }}>{pct(l.mine.gain_pct)}</p></div>}
            <IconChevronRight size={18} style={{ color: 'var(--text2)' }} />
          </div>
        </Link>
      ))}

      {leagues.some(l => l.state === 'finished') && <SeasonRecord />}

      <p style={{ ...SUB, fontSize: 11 }}>
        Leagues use pretend money only: nothing is bought, and Fennec doesn’t take, hold or pay out money. They’re a game, not financial advice, and a strategy that wins over a few weeks can be a risky way to invest.
      </p>
    </div>
  )
}

// ── A friend's invite ────────────────────────────────────────────────────────
function InviteCard({ code }: { code: string }) {
  const router = useRouter()
  const [invite, setInvite] = useState<Invite | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.leagueInvite(code).then(d => setInvite(d as Invite), (e: Error) => setError(e.message)) }, [code])

  if (error) return <div style={CARD}><p style={H2}>That invite didn’t open</p><p style={{ ...SUB, marginTop: 4 }}>{error}</p></div>
  if (!invite) return <div style={CARD}><LoadingSpinner /></div>
  const drafted = invite.state === 'drafting' || invite.state === 'ready'
  const started = invite.state !== 'open' && invite.state !== 'waiting'

  async function join() {
    setBusy(true)
    try { const { id } = await api.joinLeague(code); router.push(`/app/leagues/${id}`) }
    catch (e: any) { toast.error(e.message); setBusy(false) }
  }
  return (
    <div style={{ ...CARD, borderLeft: '4px solid var(--primary)' }}>
      <p style={LABEL}>You’re invited</p>
      <p style={{ ...H2, fontSize: 19, marginTop: 4 }}>{invite.name}</p>
      <p style={{ ...SUB, marginTop: 2 }}>{invite.owner ? `Made by ${invite.owner} · ` : ''}{invite.people} {invite.people === 1 ? 'person' : 'people'} so far · {longDate(invite.starts_on)} to {longDate(invite.ends_on)}</p>
      <RuleChips rules={invite.rules} />
      <div style={{ marginTop: 14 }}>
        {invite.joined ? <Link href={`/app/leagues/${invite.id}`} style={{ ...PRIMARY, textDecoration: 'none', padding: '9px 16px', fontSize: 13 }}>Open the league</Link>
          : started ? <p style={SUB}>{drafted ? 'The draft for this league has already begun' : 'This league has already started'}, so nobody new can join.</p>
          : invite.full ? <p style={SUB}>This league is full.</p>
          : <button disabled={busy} onClick={join} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: busy ? 0.6 : 1 }}>Join the league</button>}
      </div>
      {!invite.joined && !started && <p style={{ ...SUB, marginTop: 8 }}>The others will see your username, avatar and league picks. They never see your real shares or money.</p>}
    </div>
  )
}

export function RuleChips({ rules, swapWeeks }: { rules: Rules; swapWeeks?: number }) {
  return (
    <ul style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10, padding: 0, listStyle: 'none' }}>
      {rulesList(rules, swapWeeks).map(r => <li key={r} style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 8, padding: '4px 9px', fontSize: 12 }}>{r}</li>)}
    </ul>
  )
}

// ── Making one ───────────────────────────────────────────────────────────────
const RANKED = [60, 30, 10]

function NewLeague({ presets, today, swapWeeks, onCancel }: { presets: Preset[]; today: string; swapWeeks: number; onCancel: () => void }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [rules, setRules] = useState<Rules>(presets[0].rules)
  const [start, setStart] = useState(defaultStart(today))
  const [split, setSplit] = useState<'winner' | 'ranked' | 'own'>('ranked')
  const [own, setOwn] = useState('50, 30, 20')
  const [busy, setBusy] = useState(false)
  const custom = rules.preset === 'custom'
  const set = (patch: Partial<Rules>) => setRules(r => ({ ...r, ...patch }))
  const payout = split === 'winner' ? [100] : split === 'ranked' ? RANKED : own.split(/[\s,/]+/).filter(Boolean).map(Number)

  function choose(p: Preset) {
    setRules({ ...p.rules, budget: rules.budget, entry: rules.entry, ...(p.rules.draft ? { turn_minutes: rules.turn_minutes ?? p.rules.turn_minutes } : {}) })
    setSplit(p.rules.payout.length === 1 ? 'winner' : 'ranked')
  }
  async function make() {
    if (!name.trim()) { toast.error('Give the league a name'); return }
    setBusy(true)
    try { const { id } = await api.addLeague({ name, rules: { ...rules, payout }, starts_on: start }); router.push(`/app/leagues/${id}`) }
    catch (e: any) { toast.error(e.message); setBusy(false) }
  }
  const number = (label: string, key: 'budget' | 'weeks' | 'min_picks' | 'max_picks' | 'max_weight' | 'swaps' | 'entry', min: number, max: number) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={LABEL}>{label}</span>
      <input type="number" min={min} max={max} value={rules[key] || rules[key] === 0 ? rules[key] : ''} onChange={e => set({ [key]: e.target.value === '' ? NaN : Number(e.target.value) })} style={inp} />
    </label>
  )
  const option = (on: boolean): React.CSSProperties => ({ textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer', color: 'var(--text)', background: on ? 'var(--surface2)' : 'transparent', border: `${on ? 2 : 1}px solid ${on ? 'var(--primary)' : 'var(--border)'}` })
  const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }

  return (
    <div style={CARD}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <p style={H2}>New league</p>
        <button aria-label="Close" style={{ ...BTN, border: 'none' }} onClick={onCancel}><IconX size={15} /></button>
      </div>
      <div style={{ ...grid, marginTop: 10, maxWidth: 560 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={LABEL}>Name</span>
          <input value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="e.g. Friday footy crew" style={inp} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <span style={LABEL}>Starts on</span>
          <input type="date" value={start} min={addDays(today, 1)} max={addDays(today, 60)} onChange={e => setStart(e.target.value)} style={inp} />
        </label>
      </div>

      <p style={{ ...LABEL, margin: '18px 0 6px' }}>Rules</p>
      <div style={grid}>
        {presets.map(p => (
          <button key={p.id} aria-pressed={rules.preset === p.id} onClick={() => choose(p)} style={option(rules.preset === p.id)}>
            <span style={{ fontWeight: 700, fontSize: 14 }}>{p.name}</span> <span style={SUB}>{lengthOf(p.rules.weeks)}</span>
            <span style={{ ...SUB, display: 'block', marginTop: 2 }}>{p.desc}</span>
          </button>
        ))}
        <button aria-pressed={custom} onClick={() => set({ preset: 'custom' })} style={option(custom)}>
          <span style={{ fontWeight: 700, fontSize: 14 }}>Your own rules</span>
          <span style={{ ...SUB, display: 'block', marginTop: 2 }}>Start from the rules you last chose and change anything.</span>
        </button>
      </div>

      {custom && (
        <div style={{ ...grid, marginTop: 14 }}>
          {number('Weeks', 'weeks', 1, 52)}
          {rules.draft ? number('Picks each', 'max_picks', 1, 10) : <>
            {number('Fewest picks', 'min_picks', 1, 20)}
            {number('Most picks', 'max_picks', 1, 20)}
            {number('Most in one pick, %', 'max_weight', 5, 100)}
            {number(`Swaps every ${swapWeeks} weeks`, 'swaps', 0, 20)}
          </>}
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <legend style={{ ...LABEL, marginBottom: 7 }}>Draft</legend>
            <label style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={!!rules.draft} onChange={e => set({ draft: e.target.checked, turn_minutes: rules.turn_minutes ?? 480 })} /> Take turns, no share twice</label>
          </fieldset>
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <legend style={{ ...LABEL, marginBottom: 7 }}>Can pick from</legend>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
              {(['NZX', 'ASX', 'US'] as Market[]).map(m => (
                <label key={m} style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={rules.markets.includes(m)} onChange={e => set({ markets: e.target.checked ? [...rules.markets, m] : rules.markets.filter(x => x !== m) })} /> {m}</label>
              ))}
              <label style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={rules.funds} onChange={e => set({ funds: e.target.checked })} /> Funds</label>
            </div>
          </fieldset>
        </div>
      )}

      {rules.draft && (
        <div style={{ marginTop: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, maxWidth: 270 }}>
            <span style={LABEL}>Time for each turn</span>
            <select value={rules.turn_minutes ?? 480} onChange={e => set({ turn_minutes: Number(e.target.value) })} style={inp}>
              {TURNS.map(([m, t]) => <option key={m} value={m}>{t}{m === 2 ? ' (everyone online together)' : ''}</option>)}
            </select>
          </label>
          <p style={{ ...SUB, marginTop: 6 }}>If someone’s time runs out, Fennec picks for them. The draft has to be done by the start date, so leave a few days for longer turns.</p>
        </div>
      )}

      <p style={{ ...LABEL, margin: '18px 0 6px' }}>Pretend money</p>
      <div style={{ ...grid, maxWidth: 560 }}>
        {number('Budget each, $', 'budget', 1000, 1000000)}
        {number('Into the pot each, $', 'entry', 0, 10000)}
      </div>
      {rules.entry > 0 && (
        <div role="group" aria-label="Payouts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
          {([['winner', 'Winner takes all'], ['ranked', 'Ranked: 60 / 30 / 10'], ['own', 'Your own split']] as const).map(([id, label]) => (
            <button key={id} aria-pressed={split === id} onClick={() => setSplit(id)} style={{ ...option(split === id), padding: '7px 11px', fontSize: 13, fontWeight: 600 }}>{label}</button>
          ))}
          {split === 'own' && <input value={own} onChange={e => setOwn(e.target.value)} aria-label="Percent of the pot for each place, first to last" placeholder="50, 30, 20" style={{ ...inp, width: 150 }} />}
          {split === 'own' && <span style={{ ...SUB, color: payout.reduce((a, b) => a + b, 0) === 100 ? 'var(--text2)' : 'var(--red)' }}>Adds up to {payout.reduce((a, b) => a + (b || 0), 0)}%</span>}
        </div>
      )}
      <p style={{ ...SUB, marginTop: 8 }}>It’s all pretend. {rules.entry > 0 ? `With 5 people the pot would be ${nzd(rules.entry * 5)}.` : 'With no pot, you play for bragging rights.'}</p>

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button disabled={busy} onClick={make} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13, opacity: busy ? 0.6 : 1 }}>Make league</button>
        <button onClick={onCancel} style={{ ...BTN, padding: '9px 14px', fontSize: 13 }}>Cancel</button>
      </div>
      <p style={{ ...SUB, marginTop: 8 }}>You’ll get a link to send your friends. The rules can’t be changed once the league is made.</p>
    </div>
  )
}
