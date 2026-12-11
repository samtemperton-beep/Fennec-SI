// Small pieces shared by the Competitions page and its cards.

export const H2: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16 }
export const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }
export const LABEL: React.CSSProperties = { fontSize: 11, fontFamily: 'Syne, sans-serif', fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.06em' }
export const BTN: React.CSSProperties = { padding: '6px 11px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }
export const PRIMARY: React.CSSProperties = { ...BTN, background: 'var(--primary)', color: 'white', border: 'none' }
export const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, outline: 'none', width: '100%' }
export const money = (n: number) => n.toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 0 })
export const todayNZ = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const niceDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export interface Comp {
  id: string; title: string; host: string | null; prize: string | null; prize_value: number | null; closes_on: string | null; url: string
  entry_method: 'form' | 'social' | 'purchase' | 'skill' | 'other' | null; purchase_required: boolean | null
  worth_score: number | null; why: string | null; status: 'new' | 'saved' | 'entered' | 'skipped' | 'won'; found_at: string
  draw_on?: string | null; entered_on?: string | null; entry_email?: string | null
  phone_shared?: boolean; phone_stopped_at?: string | null
  entry_frequency?: 'once' | 'daily' | 'weekly' | null; last_entered_on?: string | null; entries_count?: number
  odds?: 'good' | 'fair' | 'long' | null; prize_count?: number | null; source?: 'search' | 'link' | 'pool'
  shop_match?: string | null; shop_count?: number | null
  won_prize?: string | null; won_value?: number | null; won_on?: string | null
}

/** When it's drawn: the date from the terms, or two weeks after closing. */
export const drawOf = (c: Comp) => c.draw_on ?? (c.closes_on ? addDays(c.closes_on, 14) : null)

/** A daily or weekly competition that can be entered again today. */
export function dueAgain(c: Comp, today = todayNZ()) {
  if (c.status !== 'entered' || !c.entry_frequency || c.entry_frequency === 'once') return false
  if (c.closes_on && c.closes_on < today) return false
  if (!c.last_entered_on) return true
  return c.entry_frequency === 'daily' ? c.last_entered_on < today : c.last_entered_on <= addDays(today, -7)
}

/** Closing (and draw) dates as a calendar file, with a reminder the day before each closes. */
export function calendarFile(comps: Comp[]) {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
  const d = (iso: string) => iso.replace(/-/g, '')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Fennec//Competitions//EN', 'CALSCALE:GREGORIAN']
  for (const c of comps) {
    if (c.status === 'saved' && c.closes_on) {
      lines.push('BEGIN:VEVENT', `UID:close-${c.id}@fennec`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d(c.closes_on)}`, `DTEND;VALUE=DATE:${d(addDays(c.closes_on, 1))}`,
        `SUMMARY:${esc(`Closes: ${c.title}`)}`, `DESCRIPTION:${esc(`${c.prize ?? ''}\n${c.url}`)}`, `URL:${c.url}`,
        'BEGIN:VALARM', 'TRIGGER:-PT12H', 'ACTION:DISPLAY', `DESCRIPTION:${esc(`${c.title} closes tomorrow`)}`, 'END:VALARM', 'END:VEVENT')
    }
    const draw = c.status === 'entered' ? c.draw_on : null
    if (draw) {
      lines.push('BEGIN:VEVENT', `UID:draw-${c.id}@fennec`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d(draw)}`, `DTEND;VALUE=DATE:${d(addDays(draw, 1))}`,
        `SUMMARY:${esc(`Drawn: ${c.title}`)}`, `DESCRIPTION:${esc(c.url)}`, 'END:VEVENT')
    }
  }
  lines.push('END:VCALENDAR')
  return lines.join('\r\n')
}
