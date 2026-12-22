'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

// How far ahead of (or behind) you each mirror is, over time. One axis, in
// dollars; your own line is the zero line. Colours follow the mirror (its
// place in your list), never its rank. Lines are named at their ends and in
// the legend; hovering shows every value on that date.

export interface ChartSeries { id: string; name: string; color: string; points: { date: string; delta: number }[] }

const H = 260
const BASE_PAD = { top: 14, right: 140, bottom: 26, left: 62 }
const money = (n: number) => {
  const a = Math.abs(n)
  const s = a >= 1e6 ? `$${(a / 1e6).toFixed(1)}m` : a >= 10_000 ? `$${Math.round(a / 1000)}k` : a >= 1000 ? `$${(a / 1000).toFixed(1)}k` : `$${Math.round(a)}`
  return n < 0 ? `−${s}` : n > 0 ? `+${s}` : '$0'
}
const full = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n).toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 0 })}`
const dateLabel = (iso: string, withYear = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })

function niceTicks(lo: number, hi: number, count = 4) {
  const span = hi - lo || 1
  const raw = span / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw
  const start = Math.floor(lo / step) * step
  const ticks: number[] = []
  for (let v = start; v <= hi + step * 0.001; v += step) ticks.push(Math.round(v * 100) / 100)
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step)
  return ticks
}

/** `baseline` names the zero line (you, by default); `label` describes the chart for screen readers. */
export function MirrorChart({ series, baseline = 'You', label = 'How far ahead or behind you each mirror is, over time' }: { series: ChartSeries[]; baseline?: string; label?: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(720)
  const [hover, setHover] = useState<number | null>(null)
  // On narrow screens the names move from the line ends to a legend above.
  const narrow = w < 520
  const PAD = narrow ? { ...BASE_PAD, right: 16 } : BASE_PAD
  useEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(e => setW(Math.max(320, e[0].contentRect.width)))
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [])

  const dates = series[0]?.points.map(p => p.date) ?? []
  const { ticks, y, x } = useMemo(() => {
    const vals = [0, ...series.flatMap(s => s.points.map(p => p.delta))]
    const ticks = niceTicks(Math.min(...vals), Math.max(...vals))
    const lo = ticks[0], hi = ticks[ticks.length - 1]
    const plotW = w - PAD.left - PAD.right, plotH = H - PAD.top - PAD.bottom
    const t0 = Date.parse(dates[0] ?? ''), t1 = Date.parse(dates[dates.length - 1] ?? '')
    const x = (d: string) => PAD.left + (t1 > t0 ? ((Date.parse(d) - t0) / (t1 - t0)) * plotW : 0)
    const y = (v: number) => PAD.top + (hi > lo ? (1 - (v - lo) / (hi - lo)) * plotH : plotH / 2)
    return { ticks, y, x }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, w, dates, narrow])

  if (dates.length < 2) return null

  // End labels, pushed apart so they never overlap.
  const ends = [{ id: 'you', name: baseline, color: 'var(--text2)', v: 0 }, ...series.map(s => ({ id: s.id, name: s.name, color: s.color, v: s.points[s.points.length - 1].delta }))]
    .map(e => ({ ...e, ly: y(e.v) }))
    .sort((a, b) => a.ly - b.ly)
  for (let i = 1; i < ends.length; i++) if (ends[i].ly - ends[i - 1].ly < 15) ends[i].ly = ends[i - 1].ly + 15
  const overflow = ends.length ? ends[ends.length - 1].ly - (H - PAD.bottom) : 0
  if (overflow > 0) for (const e of ends) e.ly -= overflow

  const spansYears = dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4)
  // First and last dates always; others only where there's room (about 7px a character).
  const labelW = (d: string, i: number) => dateLabel(d, spansYears && (i === 0 || i === dates.length - 1)).length * 7
  const last = dates.length - 1
  const xLabels: string[] = [dates[0]]
  let edge = x(dates[0]) + labelW(dates[0], 0)
  const lastStart = x(dates[last]) - labelW(dates[last], last)
  for (let i = 1; i < last; i++) {
    const half = labelW(dates[i], i) / 2
    if (x(dates[i]) - half > edge + 10 && x(dates[i]) + half < lastStart - 10) { xLabels.push(dates[i]); edge = x(dates[i]) + half }
  }
  if (last > 0) xLabels.push(dates[last])

  function move(e: React.PointerEvent<SVGRectElement>) {
    const r = (e.target as SVGRectElement).getBoundingClientRect()
    const px = e.clientX - r.left + PAD.left
    let best = 0
    for (let i = 1; i < dates.length; i++) if (Math.abs(x(dates[i]) - px) < Math.abs(x(dates[best]) - px)) best = i
    setHover(best)
  }

  const hx = hover != null ? x(dates[hover]) : 0
  const tipLeft = hx + 12 + 190 > w ? hx - 12 - 190 : hx + 12

  return (
    <div ref={wrap} style={{ position: 'relative', width: '100%' }}>
      {narrow && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 12, marginBottom: 6 }}>
          <span><span style={{ color: 'var(--text2)' }}>- -</span> {baseline}</span>
          {series.map(s => <span key={s.id}><span style={{ color: s.color }}>●</span> {s.name}</span>)}
        </div>
      )}
      <svg width={w} height={H} role="img" aria-label={label} style={{ display: 'block', overflow: 'visible' }}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={PAD.left} x2={w - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text2)">{money(t)}</text>
          </g>
        ))}
        {xLabels.map(d => (
          <text key={d} x={x(d)} y={H - 6} textAnchor={d === dates[0] ? 'start' : d === dates[dates.length - 1] ? 'end' : 'middle'} fontSize={11} fill="var(--text2)">{dateLabel(d, spansYears && (d === dates[0] || d === dates[dates.length - 1]))}</text>
        ))}
        {/* You: the zero line */}
        <line x1={PAD.left} x2={w - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--text2)" strokeWidth={2} strokeDasharray="5 4" />
        {series.map(s => (
          <polyline key={s.id} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
            points={s.points.map(p => `${x(p.date)},${y(p.delta)}`).join(' ')} />
        ))}
        {series.map(s => {
          const p = s.points[s.points.length - 1]
          return <circle key={s.id} cx={x(p.date)} cy={y(p.delta)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
        })}
        {!narrow && ends.map(e => (
          <text key={e.id} x={w - PAD.right + 10} y={e.ly + 4} fontSize={12} fontWeight={600} fill="var(--text)">
            <tspan fill={e.color}>●</tspan> {e.name.length > 16 ? e.name.slice(0, 15) + '…' : e.name}
          </text>
        ))}
        {hover != null && (
          <g pointerEvents="none">
            <line x1={hx} x2={hx} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--text3)" strokeWidth={1} />
            {series.map(s => <circle key={s.id} cx={hx} cy={y(s.points[hover].delta)} r={5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
          </g>
        )}
        <rect x={PAD.left - 10} y={0} width={w - PAD.left - PAD.right + 20} height={H} fill="transparent"
          onPointerMove={move} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover != null && (
        <div style={{ position: 'absolute', top: PAD.top, left: tipLeft, width: 190, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--sh)', padding: '8px 10px', fontSize: 12, pointerEvents: 'none' }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{dateLabel(dates[hover], true)}</div>
          {series.map(s => (
            <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><span style={{ color: s.color }}>●</span> {s.name}</span>
              <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{full(s.points[hover].delta)}</span>
            </div>
          ))}
          <div style={{ color: 'var(--text2)', marginTop: 4 }}>compared with {baseline === 'You' ? 'you' : baseline.toLowerCase()}</div>
        </div>
      )}
    </div>
  )
}
