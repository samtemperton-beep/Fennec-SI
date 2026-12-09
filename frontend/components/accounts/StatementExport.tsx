'use client'

import { useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { taxYearOf, taxYearRange, taxYearLabel, todayNZ } from '@/lib/rental'
import { IconDownload, IconFileText } from '@tabler/icons-react'
import { toast } from 'sonner'

// Finance → Accounts → Statements: a statement for one or more accounts over a
// tax year or any dates, from the transactions Fennec has synced. Running
// balances are worked back from the account's current balance, so they're
// only as complete as the synced history (flagged when it starts too late).

const supabase = createClient()
const nzd = new Intl.NumberFormat('en-NZ', { style: 'currency', currency: 'NZD' })
const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const monthStart = (d: string) => `${d.slice(0, 7)}-01`

export interface StatementAccount { id: string; name: string; type: string; current_balance: number; last_synced: string | null; is_business?: boolean; is_rental?: boolean }
interface Tx { account_id: string; date: string; description: string | null; amount: number }
interface Statement {
  account: StatementAccount; from: string; to: string
  opening: number; closing: number; moneyIn: number; moneyOut: number
  rows: (Tx & { balance: number })[]
  historyFrom: string | null
}

type Preset = 'lastTax' | 'thisTax' | 'lastMonth' | 'last3' | 'last12' | 'custom'

function rangeFor(p: Preset, custom: { from: string; to: string }) {
  const today = todayNZ()
  const ty = taxYearOf(today)
  if (p === 'lastTax') return { ...taxYearRange(ty - 1), label: `Tax year ${taxYearLabel(ty - 1)}` }
  if (p === 'thisTax') return { from: taxYearRange(ty).from, to: today, label: `Tax year ${taxYearLabel(ty)} to date` }
  if (p === 'lastMonth') { const end = addDays(monthStart(today), -1); return { from: monthStart(end), to: end, label: 'Last month' } }
  if (p === 'last3') return { from: monthStart(addDays(monthStart(today), -62)), to: addDays(monthStart(today), -1), label: 'Last 3 months' }
  if (p === 'last12') return { from: addDays(today, -365), to: today, label: 'Last 12 months' }
  return { from: custom.from, to: custom.to, label: 'Custom dates' }
}

async function loadTxs(ids: string[], from: string): Promise<Tx[]> {
  // Everything from the start date on: the later rows work out the closing balance.
  const out: Tx[] = []
  for (let page = 0; page < 50; page++) {
    const { data, error } = await supabase.from('fin_transactions').select('account_id, date, description, amount')
      .in('account_id', ids).gte('date', from).order('date').order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as any[]).map(t => ({ ...t, amount: Number(t.amount) })))
    if (!data || data.length < 1000) break
  }
  return out
}

async function firstDates(ids: string[]) {
  const pairs = await Promise.all(ids.map(async id => {
    const { data } = await supabase.from('fin_transactions').select('date').eq('account_id', id).order('date').limit(1).maybeSingle()
    return [id, (data as any)?.date ?? null] as const
  }))
  return new Map(pairs)
}

function build(account: StatementAccount, txs: Tx[], from: string, to: string, historyFrom: string | null): Statement {
  const mine = txs.filter(t => t.account_id === account.id)
  const after = mine.filter(t => t.date > to).reduce((s, t) => s + t.amount, 0)
  const inRange = mine.filter(t => t.date >= from && t.date <= to)
  const closing = Number(account.current_balance) - after
  const net = inRange.reduce((s, t) => s + t.amount, 0)
  const opening = closing - net
  let bal = opening
  const rows = inRange.map(t => ({ ...t, balance: (bal += t.amount) }))
  return {
    account, from, to, opening, closing, rows,
    moneyIn: inRange.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0),
    moneyOut: inRange.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0),
    historyFrom: historyFrom && historyFrom > from ? historyFrom : null,
  }
}

function printPdf(statements: Statement[], label: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
  const { from, to } = statements[0]
  const title = `Statements ${from} to ${to}`
  const sections = statements.map((s, i) => `
    <section${i ? ' class="nb"' : ''}>
      <h1>${esc(s.account.name)}</h1>
      <p class="sub">${esc(s.account.type)}${s.account.is_business ? ' · Business' : s.account.is_rental ? ' · Rental' : ''} · ${esc(fmtDate(s.from))} to ${esc(fmtDate(s.to))}</p>
      ${s.historyFrom ? `<p class="warn">Fennec's history for this account starts ${esc(fmtDate(s.historyFrom))}, so transactions before then are missing and the opening balance is worked out from what is there.</p>` : ''}
      <table class="sum"><tbody>
        <tr><td>Opening balance</td><td>${nzd.format(s.opening)}</td></tr>
        <tr><td>Money in</td><td>${nzd.format(s.moneyIn)}</td></tr>
        <tr><td>Money out</td><td>${nzd.format(s.moneyOut)}</td></tr>
        <tr class="b"><td>Closing balance</td><td>${nzd.format(s.closing)}</td></tr>
      </tbody></table>
      <table class="tx"><thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Balance</th></tr></thead><tbody>
        <tr class="m"><td>${esc(fmtDate(s.from))}</td><td>Opening balance</td><td></td><td>${nzd.format(s.opening)}</td></tr>
        ${s.rows.map(r => `<tr><td>${esc(fmtDate(r.date))}</td><td>${esc(r.description ?? '')}</td><td class="${r.amount < 0 ? '' : 'in'}">${nzd.format(r.amount)}</td><td>${nzd.format(r.balance)}</td></tr>`).join('')}
        <tr class="m"><td>${esc(fmtDate(s.to))}</td><td>Closing balance</td><td></td><td>${nzd.format(s.closing)}</td></tr>
      </tbody></table>
      <p class="sub">${s.rows.length} transaction${s.rows.length === 1 ? '' : 's'}.</p>
    </section>`).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 15mm 13mm; }
    body { font: 10.5px/1.45 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #111; }
    h1 { font-size: 16px; margin: 0 0 2px; } .sub { color: #555; margin: 0 0 8px; }
    .warn { background: #fff4e0; border: 1px solid #f0c36d; padding: 6px 8px; border-radius: 4px; margin: 0 0 8px; }
    .nb { break-before: page; }
    table { width: 100%; border-collapse: collapse; } td, th { padding: 3px 4px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; }
    td:nth-child(n+3), th:nth-child(n+3) { text-align: right; white-space: nowrap; }
    table.sum { max-width: 320px; margin-bottom: 12px; } table.sum td:last-child { text-align: right; } tr.b td { font-weight: 700; }
    table.tx th { font-size: 9.5px; color: #555; } table.tx td:first-child { white-space: nowrap; } tr.m td { font-weight: 600; background: #f6f6f6; }
    td.in { color: #15803d; } tr { break-inside: avoid; }
    footer { margin-top: 14px; color: #666; font-size: 9.5px; }
  </style></head><body>
    ${sections}
    <footer>${esc(label)}. Made ${esc(fmtDate(todayNZ()))} with Fennec from transactions synced from the bank through Akahu; balances are worked back from each account's balance at its last sync. Not an official bank statement: if one is required, download it from the bank.</footer>
  </body></html>`
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const doc = frame.contentWindow!.document
  doc.open(); doc.write(html); doc.close()
  const prevTitle = document.title
  document.title = title // most browsers name the saved PDF after it
  setTimeout(() => {
    frame.contentWindow!.focus(); frame.contentWindow!.print()
    setTimeout(() => { document.title = prevTitle; frame.remove() }, 1000)
  }, 250)
}

function downloadCsv(statements: Statement[]) {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`
  const lines = [['Account', 'Date', 'Description', 'Amount', 'Balance'].join(',')]
  for (const s of statements) {
    lines.push([q(s.account.name), s.from, q('Opening balance'), '', s.opening.toFixed(2)].join(','))
    for (const r of s.rows) lines.push([q(s.account.name), r.date, q(r.description ?? ''), r.amount.toFixed(2), r.balance.toFixed(2)].join(','))
    lines.push([q(s.account.name), s.to, q('Closing balance'), '', s.closing.toFixed(2)].join(','))
  }
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url; a.download = `Statements_${statements[0].from}_to_${statements[0].to}.csv`; a.click()
  URL.revokeObjectURL(url)
}

export function StatementExport({ accounts }: { accounts: StatementAccount[] }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [preset, setPreset] = useState<Preset>('lastTax')
  const [custom, setCustom] = useState(() => ({ from: taxYearRange(taxYearOf(todayNZ()) - 1).from, to: todayNZ() }))
  const [busy, setBusy] = useState(false)
  const range = useMemo(() => rangeFor(preset, custom), [preset, custom])
  const chosen = accounts.filter(a => picked.has(a.id))

  async function make(kind: 'pdf' | 'csv') {
    if (!chosen.length) return toast.error('Choose at least one account.')
    if (!range.from || !range.to || range.from > range.to) return toast.error('Choose a start date before the end date.')
    setBusy(true)
    try {
      const ids = chosen.map(a => a.id)
      const [txs, firsts] = await Promise.all([loadTxs(ids, range.from), firstDates(ids)])
      const statements = chosen.map(a => build(a, txs, range.from, range.to, firsts.get(a.id) ?? null))
      if (kind === 'pdf') printPdf(statements, range.label)
      else downloadCsv(statements)
      const short = statements.filter(s => s.historyFrom)
      if (short.length) toast.warning(`Fennec's history for ${short.map(s => s.account.name).join(', ')} starts after ${fmtDate(range.from)}; the statement notes it.`)
    } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }

  const BTN: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }
  const INPUT: React.CSSProperties = { padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface2, var(--surface))', color: 'var(--text)', fontSize: 13 }

  return (
    <div className="card" style={{ marginBottom: 24, padding: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <p style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}><IconFileText size={16} /> Statements</p>
          <p style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>Download a statement for any account and period, e.g. a tax year for your accountant.</p>
        </div>
        {!open && <button type="button" style={BTN} onClick={() => setOpen(true)}>Make a statement</button>}
      </div>

      {open && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text2)' }}>Accounts</span>
            <button type="button" onClick={() => setPicked(picked.size === accounts.length ? new Set() : new Set(accounts.map(a => a.id)))}
              style={{ background: 'none', border: 'none', color: 'var(--primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
              {picked.size === accounts.length ? 'Clear' : 'Select all'}
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 6, marginBottom: 14 }}>
            {accounts.map(a => (
              <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '6px 8px', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer', background: picked.has(a.id) ? 'var(--primary-light, transparent)' : 'transparent' }}>
                <input type="checkbox" checked={picked.has(a.id)} onChange={() => setPicked(p => { const n = new Set(p); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })} />
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text3)' }}>{a.is_business ? 'Business' : a.is_rental ? 'Rental' : a.type}</span>
              </label>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text2)' }}>Period
              <select value={preset} onChange={e => setPreset(e.target.value as Preset)} style={{ ...INPUT, display: 'block', marginTop: 4 }}>
                <option value="lastTax">Last tax year ({taxYearLabel(taxYearOf(todayNZ()) - 1)})</option>
                <option value="thisTax">This tax year so far ({taxYearLabel(taxYearOf(todayNZ()))})</option>
                <option value="lastMonth">Last month</option>
                <option value="last3">Last 3 months</option>
                <option value="last12">Last 12 months</option>
                <option value="custom">Custom dates</option>
              </select>
            </label>
            {preset === 'custom' ? (
              <>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text2)' }}>From
                  <input type="date" value={custom.from} max={custom.to} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} style={{ ...INPUT, display: 'block', marginTop: 4 }} />
                </label>
                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text2)' }}>To
                  <input type="date" value={custom.to} min={custom.from} max={todayNZ()} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} style={{ ...INPUT, display: 'block', marginTop: 4 }} />
                </label>
              </>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--text2)', paddingBottom: 8 }}>{fmtDate(range.from)} to {fmtDate(range.to)}</span>
            )}
            <span style={{ flex: 1 }} />
            <button type="button" disabled={busy} style={{ ...BTN, background: 'var(--primary)', color: 'white', border: 'none', opacity: busy ? 0.7 : 1 }} onClick={() => make('pdf')} title="Opens the print dialog: choose Save as PDF">
              <IconDownload size={14} /> PDF
            </button>
            <button type="button" disabled={busy} style={{ ...BTN, opacity: busy ? 0.7 : 1 }} onClick={() => make('csv')}><IconDownload size={14} /> CSV</button>
          </div>
          <p style={{ fontSize: 11, color: 'var(--text3)', marginTop: 10, lineHeight: 1.5 }}>
            Each account gets its own pages: opening and closing balance, money in and out, and every transaction with a running balance.
            Made from what Fennec has synced, so it isn&apos;t an official bank statement; most accountants accept it, but a lender or IRD may want the bank&apos;s own.
          </p>
        </div>
      )}
    </div>
  )
}
