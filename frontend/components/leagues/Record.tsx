'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { api } from '@/lib/api'
import { Avatar } from '@/components/shared/Avatar'
import { H2, SUB, LABEL, inp } from '@/components/deals/shared'
import { CARD, longDate, pct, place, tone, type Person } from './shared'

// Your record over every finished league, and how you've gone against each
// friend. A season is a calendar year, by the date the league ended.

interface Row { user_id: string; rank: number; gain_pct: number; payout: number; weeks_won: number }
interface Game { id: string; name: string; ended: string; entry: number; table: Row[] }
interface Data { me: string; games: Game[]; people: Person[] }

export function Record() {
  const [data, setData] = useState<Data | null>(null)
  const [season, setSeason] = useState('')
  const [all, setAll] = useState(false)
  useEffect(() => { api.leagueRecord().then(d => setData(d as Data), () => { /* the leagues above still work */ }) }, [])
  if (!data?.games.length) return null

  const years = [...new Set(data.games.map(g => g.ended.slice(0, 4)))]
  const games = data.games.filter(g => g.ended.startsWith(season))
  const mine = games.map(g => ({ g, r: g.table.find(r => r.user_id === data.me)! }))
  const sum = (f: (x: (typeof mine)[number]) => number) => mine.reduce((a, x) => a + f(x), 0)
  const wins = mine.filter(x => x.r.rank === 1).length
  const best = Math.min(...mine.map(x => x.r.rank))

  const rivals = data.people.filter(p => p.id !== data.me).map(p => {
    let won = 0, lost = 0, tied = 0
    for (const { g, r } of mine) {
      const them = g.table.find(x => x.user_id === p.id)
      if (them) { if (r.rank < them.rank) won++; else if (r.rank > them.rank) lost++; else tied++ }
    }
    return { p, won, lost, tied, played: won + lost + tied }
  }).filter(x => x.played).sort((a, b) => b.played - a.played || b.won - a.won)

  const stat = (label: string, value: React.ReactNode) => <div key={label}><p style={LABEL}>{label}</p><p style={{ fontWeight: 800, fontSize: 20, marginTop: 3 }}>{value}</p></div>
  const shown = all ? mine : mine.slice(0, 5)
  return (
    <div style={CARD}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <p style={H2}>Your record</p>
        {years.length > 1 && <select aria-label="Season" value={season} onChange={e => setSeason(e.target.value)} style={{ ...inp, width: 'auto' }}><option value="">All seasons</option>{years.map(y => <option key={y} value={y}>{y} season</option>)}</select>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: 14, marginTop: 12 }}>
        {stat('Leagues', mine.length)}
        {stat('Wins', wins)}
        {stat('Best finish', place(best))}
        {stat('Top threes', mine.filter(x => x.r.rank <= 3).length)}
        {stat('Average result', <span style={{ color: tone(sum(x => x.r.gain_pct) / mine.length) }}>{pct(sum(x => x.r.gain_pct) / mine.length)}</span>)}
        {stat('Weeks won', sum(x => x.r.weeks_won))}
      </div>

      <p style={{ ...LABEL, margin: '18px 0 4px' }}>Finished leagues</p>
      {shown.map(({ g, r }) => (
        <Link key={g.id} href={`/app/leagues/${g.id}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '7px 0', borderTop: '1px solid var(--border)', textDecoration: 'none', color: 'var(--text)', fontSize: 13 }}>
          <span style={{ minWidth: 0 }}><b>{g.name}</b> <span style={SUB}>ended {longDate(g.ended)} {g.ended.slice(0, 4)}</span></span>
          <span style={{ whiteSpace: 'nowrap' }}><b>{place(r.rank)}</b> <span style={SUB}>of {g.table.length}</span> <span style={{ color: tone(r.gain_pct), fontWeight: 600 }}>{pct(r.gain_pct)}</span></span>
        </Link>
      ))}
      {mine.length > 5 && !all && <button onClick={() => setAll(true)} style={{ background: 'none', border: 'none', padding: '6px 0', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Show all {mine.length}</button>}

      {rivals.length > 0 && <>
        <p style={{ ...LABEL, margin: '18px 0 4px' }}>You against your friends</p>
        {rivals.slice(0, 10).map(({ p, won, lost, tied }) => (
          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 0', borderTop: '1px solid var(--border)', fontSize: 13 }}>
            <Avatar username={p.name} avatarColor={p.avatarColor} avatarEmoji={p.avatarEmoji} avatarUrl={p.avatarUrl} size={26} />
            <b style={{ flex: 1, minWidth: 0 }}>{p.name}</b>
            <span>{[`ahead ${won}`, `behind ${lost}`, tied ? `level ${tied}` : ''].filter(Boolean).join(' · ')}</span>
          </div>
        ))}
      </>}
    </div>
  )
}
