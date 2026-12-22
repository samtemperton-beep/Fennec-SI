'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconEyeOff, IconPlus, IconTournament, IconX } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { fmtMoney } from '@/lib/utils'
import { H2, SUB, LABEL, BTN, PRIMARY, inp } from '@/components/deals/shared'
import { CARD, pct, tone } from './shared'

// Real shares you've marked as belonging to a league. Only you see them, and
// they don't touch the score. On a league's page it shows that league; on the
// Portfolio page, all of them. Worked out in backend/src/services/leagueReal.ts.

interface RealHolding { symbol: string; name: string; currency: string; shares: number; paid: number | null; ambiguous: boolean }
interface Mark {
  league_id: string; symbol: string; name: string; currency: string; set_shares: number | null; set_paid: number | null
  shares: number; owned: number; paid: number | null; value: number; gain: number | null; gain_pct: number | null
  value_nzd: number | null; gain_nzd: number | null; ids: number[]
}
interface Data { leagues: { id: string; name: string; finished: boolean; team: string[] }[]; holdings: RealHolding[]; marks: Mark[] }

const count = (n: number) => `${Number(n.toFixed(4))}`
const signed = (n: number, cur: string) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtMoney(Math.abs(n), cur)}`

export function RealShares({ leagueId, teamGain = null, refreshKey, onMarks }: { leagueId?: string; teamGain?: number | null; refreshKey?: string; onMarks?: (m: Record<number, string>) => void }) {
  const [d, setD] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [form, setForm] = useState<{ league: string; symbol: string; shares: string; paid: string; editing: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => api.leagueReal().then(x => {
    const got = x as Data
    setD(got); setFailed(false)
    const by: Record<number, string> = {}
    for (const m of got.marks) for (const id of m.ids) { const name = got.leagues.find(l => l.id === m.league_id)?.name ?? ''; by[id] = by[id] ? `${by[id]}, ${name}` : name }
    onMarks?.(by)
  }, () => setFailed(true))
  useEffect(() => { load() }, [leagueId, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const title = leagueId ? 'Your real shares' : 'League investments'
  if (!d) return failed ? <div style={CARD}><p style={H2}>{title}</p><p style={{ ...SUB, marginTop: 4 }}>Couldn’t load these just now. <button style={BTN} onClick={load}>Try again</button></p></div> : null
  const leagues = leagueId ? d.leagues.filter(l => l.id === leagueId) : d.leagues
  if (leagueId && !leagues.length) return null
  const open = leagueId ? leagues : leagues.filter(l => !l.finished)
  const marks = d.marks.filter(m => leagues.some(l => l.id === m.league_id))

  const isMarked = (league: string, symbol: string) => marks.some(m => m.league_id === league && m.symbol === symbol)
  const free = (league: string) => d.holdings.filter(h => !isMarked(league, h.symbol))
  const team = (league: string) => leagues.find(l => l.id === league)?.team ?? []
  const inTeam = (league: string, symbol: string) => team(league).includes(symbol) && !d.holdings.find(h => h.symbol === symbol)?.ambiguous
  // Shares you already own that are also in your league team: one click to mark.
  const matches = leagueId ? free(leagueId).filter(h => inTeam(leagueId, h.symbol)) : []
  const canAdd = open.some(l => free(l.id).length > 0)

  async function run(what: () => Promise<unknown>, said: string) {
    setBusy(true)
    try { await what(); toast.success(said); setForm(null); await load() } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }
  const mark = (league: string, symbol: string, shares: number | null = null, paid: number | null = null) => run(() => api.markLeagueShares(league, symbol, { shares, paid }), `${symbol} marked as a league investment`)
  const start = () => { const l = open.find(x => free(x.id).length)!; setForm({ league: l.id, symbol: '', shares: '', paid: '', editing: false }) }
  const chosen = form ? d.holdings.find(h => h.symbol === form.symbol) : undefined

  return (
    <div style={CARD}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 260px' }}>
          <p style={{ ...H2, display: 'flex', alignItems: 'center', gap: 6 }}><IconTournament size={17} /> {title}</p>
          <p style={{ ...SUB, marginTop: 2 }}><IconEyeOff size={12} style={{ verticalAlign: '-2px' }} /> Only you can see this. Mark shares you own to follow them alongside {leagueId ? 'this league' : 'a league'}. It doesn’t change your score.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!leagueId && open.length > 0 && <Link href="/app/leagues" style={{ ...BTN, textDecoration: 'none' }}>Go to Leagues</Link>}
          {canAdd && !form && <button style={BTN} onClick={start}><IconPlus size={13} /> Mark shares</button>}
        </div>
      </div>

      {!open.length && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <p style={{ fontSize: 13 }}>{leagues.length ? 'All your leagues have finished.' : 'You’re not in a league yet.'} Make one or join a friend’s, then come back to mark your shares.</p>
          <Link href="/app/leagues" style={{ ...PRIMARY, textDecoration: 'none' }}>Go to Leagues</Link>
        </div>
      )}
      {open.length > 0 && !d.holdings.length && !marks.length && <p style={{ ...SUB, marginTop: 10 }}>There’s nothing in your portfolio yet. <Link href="/app/portfolio" style={{ color: 'var(--primary)', fontWeight: 600 }}>Go to Portfolio</Link></p>}

      {matches.length > 0 && !form && (
        <div style={{ marginTop: 12 }}>
          <p style={LABEL}>You own these, and they’re in your league team</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {matches.map(h => <button key={h.symbol} disabled={busy} style={BTN} onClick={() => mark(leagueId!, h.symbol)}><IconPlus size={12} /> Mark {count(h.shares)} {h.symbol}</button>)}
          </div>
        </div>
      )}

      {form && (
        <form style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }} onSubmit={e => { e.preventDefault(); mark(form.league, form.symbol, form.shares ? Number(form.shares) : null, form.paid ? Number(form.paid) : null) }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {!leagueId && !form.editing && <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 180px' }}><span style={LABEL}>League</span>
              <select value={form.league} onChange={e => setForm({ ...form, league: e.target.value, symbol: '' })} style={inp}>{open.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
            {form.editing ? <p style={{ fontWeight: 700, fontSize: 14, paddingBottom: 9 }}>{form.symbol}</p>
              : <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 200px' }}><span style={LABEL}>Share</span>
                <select required value={form.symbol} onChange={e => setForm({ ...form, symbol: e.target.value, shares: '', paid: '' })} style={inp}><option value="">Choose from your portfolio…</option>{free(form.league).map(h => <option key={h.symbol} value={h.symbol}>{h.symbol}{h.name !== h.symbol ? ` · ${h.name}` : ''}{inTeam(form.league, h.symbol) ? ' (in your team)' : ''}</option>)}</select></label>}
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 120px' }}><span style={LABEL}>How many</span>
              <input type="number" min={0} step="any" max={chosen?.shares} value={form.shares} placeholder={chosen ? `All ${count(chosen.shares)}` : 'All'} onChange={e => setForm({ ...form, shares: e.target.value })} style={inp} /></label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 140px' }}><span style={LABEL}>Paid each{chosen ? ` (${chosen.currency})` : ''}</span>
              <input type="number" min={0} step="any" value={form.paid} placeholder={chosen?.paid != null ? chosen.paid.toFixed(2) : 'From your portfolio'} onChange={e => setForm({ ...form, paid: e.target.value })} style={inp} /></label>
          </div>
          <p style={{ ...SUB, marginTop: 8 }}>Leave these blank to count the whole holding at the price in your portfolio. If you bought some before and some for the league, enter just the league ones.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="submit" disabled={busy || !form.symbol} style={{ ...PRIMARY, opacity: busy || !form.symbol ? 0.5 : 1 }}>{form.editing ? 'Save' : 'Mark as league investment'}</button>
            <button type="button" style={BTN} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      {leagues.map(l => {
        const mine = marks.filter(m => m.league_id === l.id)
        if (!mine.length) return null
        const held = mine.filter(m => m.shares > 0)
        const value = held.some(m => m.value_nzd == null) ? null : held.reduce((a, m) => a + m.value_nzd!, 0)
        // Shares with no buy price are left out of the gain.
        const known = held.filter(m => m.gain != null)
        const gain = known.length && known.every(m => m.gain_nzd != null) ? known.reduce((a, m) => a + m.gain_nzd!, 0) : null
        const cost = gain == null ? 0 : known.reduce((a, m) => a + m.value_nzd!, 0) - gain
        const gainPct = gain != null && cost > 0 ? gain / cost * 100 : null
        return (
          <div key={l.id} style={{ marginTop: 14 }}>
            {!leagueId && <p style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}><Link href={`/app/leagues/${l.id}`} style={{ color: 'inherit' }}>{l.name}</Link>{l.finished && <span style={SUB}> · Finished</span>}</p>}
            {mine.map(m => (
              <div key={m.symbol} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '6px 10px', borderTop: '1px solid var(--border)', padding: '8px 0', fontSize: 13 }}>
                <span style={{ flex: '1 1 150px', minWidth: 0 }}>
                  <b>{m.symbol}</b> {inTeam(l.id, m.symbol) && <span style={{ ...SUB, color: 'var(--primary)', fontWeight: 600 }}>in your team</span>}
                  <span style={{ ...SUB, display: 'block' }}>
                    {m.shares > 0 ? <>{count(m.shares)}{m.shares < m.owned ? ` of ${count(m.owned)}` : ''} shares{m.paid != null ? `, paid ${fmtMoney(m.paid, m.currency)} each` : ''}{m.set_shares != null && m.set_shares > m.owned + 1e-6 ? `. You marked ${count(m.set_shares)}, but hold ${count(m.owned)} now` : ''}</> : 'Not in your portfolio any more, so it isn’t counted'}
                  </span>
                </span>
                {m.shares > 0 && <span style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  <span style={{ fontWeight: 700, display: 'block' }}>{fmtMoney(m.value, m.currency)}</span>
                  {m.gain != null && <span style={{ color: tone(m.gain_pct ?? m.gain), fontSize: 12, fontWeight: 600 }}>{signed(m.gain, m.currency)}{m.gain_pct != null && ` (${pct(m.gain_pct)})`}</span>}
                </span>}
                {m.shares > 0 && <button disabled={busy} style={{ ...BTN, padding: '4px 8px' }} aria-label={`Change ${m.symbol}`} onClick={() => setForm({ league: l.id, symbol: m.symbol, shares: m.set_shares != null ? String(m.set_shares) : '', paid: m.set_paid != null ? String(m.set_paid) : '', editing: true })}>Change</button>}
                <button disabled={busy} style={{ ...BTN, border: 'none', padding: 4 }} aria-label={`Unmark ${m.symbol}`} title="Unmark (stays in your portfolio)" onClick={() => run(() => api.unmarkLeagueShares(l.id, m.symbol), `${m.symbol} unmarked. It’s still in your portfolio.`)}><IconX size={14} /></button>
              </div>
            ))}
            {held.length > 0 && value != null && (
              <p style={{ borderTop: '1px solid var(--border)', paddingTop: 8, fontSize: 13 }}>
                <b>{fmtMoney(value, 'NZD')}</b> <span style={SUB}>in NZD</span>
                {gain != null && <> · <span style={{ color: tone(gainPct ?? gain), fontWeight: 700 }}>{signed(gain, 'NZD')}{gainPct != null && ` (${pct(gainPct)})`}</span> <span style={SUB}>since you bought</span></>}
                {teamGain != null && leagueId && <span style={SUB}> · your league team is on {pct(teamGain)} since the start</span>}
              </p>
            )}
          </div>
        )
      })}
      {marks.length > 0 && <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Prices can be delayed. Leaves out dividends, fees, tax and exchange-rate moves; NZD uses today’s rate.</p>}
    </div>
  )
}
