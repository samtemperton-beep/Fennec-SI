'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconBuildingCommunity, IconEdit, IconPlus, IconDownload, IconAlertTriangle } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { askFennec } from '@/lib/askFennec'
import { SubTabs, PROPERTY_TABS } from '@/components/shared/SubTabs'
import { PropertyForm, EMPTY_PROPERTY, type PropertyDraft, type HomeLoanFill } from '@/components/rental/PropertyForm'
import { CoverageChart } from '@/components/rental/CoverageChart'
import { RentalTransactions } from '@/components/rental/RentalTransactions'
import { AgentStatements } from '@/components/rental/AgentStatements'
import {
  ensureRentalCategories, totals, months, rentStatus, interestFor, interestDeductiblePct, monthlyRent,
  taxYearOf, taxYearRange, taxYearLabel, todayNZ, nzd, roleOf, TAX_LINES,
  loanInterest, withAgentStatements, type RentalProperty, type RentalAccount, type RentalTx, type RentalCategory, type LoanTx, type AgentStatement,
} from '@/lib/rental'

const supabase = createClient()
const pct = (n: number) => `${Math.round(n)}%`
const pct1 = (n: number) => `${n.toFixed(1)}%`
const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const addYears = (d: string, n: number) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`

const H2: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16, marginBottom: 4 }
const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="card" style={{ padding: 16 }}>
      <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: tone === 'good' ? 'var(--green)' : tone === 'bad' ? 'var(--red)' : 'var(--text)' }}>{value}</div>
      {note && <div style={{ fontSize: 11, color: 'var(--text2)', marginTop: 2 }}>{note}</div>}
    </div>
  )
}

export default function RentalPage() {
  const [loading, setLoading] = useState(true)
  const [userId, setUserId] = useState<string | null>(null)
  const [props, setProps] = useState<RentalProperty[]>([])
  const [accounts, setAccounts] = useState<RentalAccount[]>([])
  const [cats, setCats] = useState<RentalCategory[]>([])
  const [txs, setTxs] = useState<RentalTx[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = useState<'view' | 'edit' | 'add'>('view')
  const [saving, setSaving] = useState(false)
  const [taxYear, setTaxYear] = useState<number>(() => taxYearOf(todayNZ()) - 1)
  const [interestDraft, setInterestDraft] = useState('')
  const [homeLoan, setHomeLoan] = useState<HomeLoanFill | null>(null)
  const [loanTxs, setLoanTxs] = useState<Record<string, LoanTx[]>>({})
  const [statements, setStatements] = useState<AgentStatement[]>([])

  async function load() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setLoading(false); return }
    setUserId(user.id)
    const [{ data: p, error }, { data: a }, { data: hl }] = await Promise.all([
      supabase.from('rental_properties').select('*').order('created_at'),
      supabase.from('fin_accounts').select('id, name, type, rental_property_id, is_business, current_balance').order('name'),
      supabase.from('home_loan').select('balance, interest_rate, start_date, rv, market_estimate, purchase_price').eq('user_id', user.id).maybeSingle(),
    ])
    setHomeLoan((hl as HomeLoanFill) ?? null)
    if (error) { toast.error(/rental_properties/.test(error.message) ? 'Rental needs a database update first (rental_migration.sql).' : error.message); setLoading(false); return }
    const list = (p ?? []).map((x: any) => ({ ...x, interest_by_year: x.interest_by_year ?? {} })) as RentalProperty[]
    setProps(list)
    setAccounts((a ?? []) as RentalAccount[])
    setSelected(s => (s && list.some(x => x.id === s) ? s : list[0]?.id ?? null))
    if (!list.length) setMode('add')
    if (list.length) setCats(await ensureRentalCategories(supabase, user.id))
    // Property manager statements (agent_statements_migration.sql); none until it's run.
    if (list.length) {
      const { data: st } = await supabase.from('rental_agent_statements').select('*').order('period_end', { ascending: false })
      setStatements(((st ?? []) as any[]).map(s => ({ ...s, items: Array.isArray(s.items) ? s.items : [],
        ...Object.fromEntries(['rent', 'fees', 'expenses', 'utilities', 'other_income', 'paid_to_owner'].map(k => [k, Number(s[k]) || 0])) })))
    } else setStatements([])
    const linked = (a ?? []).filter((x: any) => x.rental_property_id).map((x: any) => x.id)
    if (linked.length) {
      const since = taxYearRange(taxYearOf(todayNZ()) - 3).from
      const { data: t } = await supabase.from('fin_transactions')
        .select('id, date, description, amount, category_id, account_id')
        .in('account_id', linked).gte('date', since).order('date', { ascending: false }).limit(5000)
      setTxs(((t ?? []) as any[]).map(x => ({ ...x, amount: Number(x.amount) })))
    } else setTxs([])
    // Loan accounts chosen for a property: interest charges, for the tax summary.
    const loanIds = [...new Set(list.map(x => x.loan_account_id).filter(Boolean))] as string[]
    if (loanIds.length) {
      const since = taxYearRange(taxYearOf(todayNZ()) - 3).from
      const { data: lt } = await supabase.from('fin_transactions').select('account_id, date, description, amount')
        .in('account_id', loanIds).gte('date', since).limit(5000)
      const by: Record<string, LoanTx[]> = {}
      for (const t of (lt ?? []) as any[]) (by[t.account_id] ??= []).push({ date: t.date, description: t.description, amount: Number(t.amount) })
      setLoanTxs(by)
    } else setLoanTxs({})
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  const property = props.find(p => p.id === selected) ?? null
  const catMap = useMemo(() => new Map(cats.map(c => [c.id, c])), [cats])
  const propAccounts = accounts.filter(a => a.rental_property_id === property?.id)
  const propTxs = useMemo(() => {
    const ids = new Set(propAccounts.map(a => a.id))
    return txs.filter(t => ids.has(t.account_id))
  }, [txs, propAccounts])
  // The bank transactions with agent statements worked in, for every figure.
  const merged = useMemo(() => property ? withAgentStatements(property, propTxs, statements, cats) : { txs: propTxs, replaced: new Set<string>(), missing: [], estimated: [] },
    [property, propTxs, statements, cats])
  const figTxs = merged.txs

  // ── Saving ───────────────────────────────────────────────────────────────

  async function saveProperty(draft: PropertyDraft) {
    if (!userId) return
    const { name, value, value_note, purchase_price, purchase_date, loan_balance, interest_rate, rent_amount, rent_frequency, ownership_pct, new_build } = draft
    const d = { name, value, value_note, purchase_price, purchase_date, loan_balance, interest_rate, rent_amount, rent_frequency, ownership_pct, new_build }
    setSaving(true)
    if (mode === 'add') {
      const { data, error } = await supabase.from('rental_properties').insert({ ...d, user_id: userId }).select('id').single()
      if (error) toast.error(error.message)
      else { toast.success(`${d.name} added. Now link the account you use for it.`); setSelected((data as any).id); setMode('view'); await load() }
    } else if (property) {
      const { error } = await supabase.from('rental_properties').update({ ...d, updated_at: new Date().toISOString() }).eq('id', property.id)
      if (error) toast.error(error.message)
      else { toast.success('Saved'); setMode('view'); await load() }
    }
    setSaving(false)
  }

  /** Clears categories from the other kind of account, so the right ones can be picked. */
  async function clearCategories(accountId: string, toRental: boolean) {
    const rentalIds = cats.map(c => c.id)
    let q = supabase.from('fin_transactions').update({ category_id: null, category_source: null, shared_match_id: null }).eq('account_id', accountId)
    q = toRental
      ? (rentalIds.length ? q.not('category_id', 'is', null).not('category_id', 'in', `(${rentalIds.join(',')})`) : q.not('category_id', 'is', null))
      : q.in('category_id', rentalIds.length ? rentalIds : ['00000000-0000-0000-0000-000000000000'])
    const { error } = await q
    if (error) toast.error(error.message)
  }

  async function setLoanAccount(accountId: string) {
    if (!property) return
    const { error } = await supabase.from('rental_properties').update({ loan_account_id: accountId || null }).eq('id', property.id)
    if (error) { toast.error(/loan_account_id/.test(error.message) ? 'This needs a database update first (rental_loan_migration.sql).' : error.message); return }
    toast.success(accountId ? "Loan linked. Fennec reads its balance and interest; it stays on your Home Loan page too." : 'Loan unlinked')
    await load()
  }

  async function linkAccount(a: RentalAccount, on: boolean) {
    if (!property) return
    const { error } = await supabase.from('fin_accounts').update({ rental_property_id: on ? property.id : null }).eq('id', a.id)
    if (error) { toast.error(error.message); return }
    await clearCategories(a.id, on)
    toast.success(on ? `${a.name} is now part of ${property.name}. Its transactions are out of your household budget.` : `${a.name} is back in household.`)
    await load()
  }

  async function removeProperty() {
    if (!property) return
    for (const a of propAccounts) {
      await clearCategories(a.id, false)
      await supabase.from('fin_accounts').update({ rental_property_id: null }).eq('id', a.id)
    }
    const { error } = await supabase.from('rental_properties').delete().eq('id', property.id)
    if (error) { toast.error(error.message); return }
    toast.success(`${property.name} removed`)
    setSelected(null); setMode('view')
    await load()
  }

  async function saveInterest(yearEnd: number) {
    if (!property) return
    const v = interestDraft.trim() === '' ? null : Number(interestDraft.replace(/[$,\s]/g, ''))
    if (v !== null && (!Number.isFinite(v) || v < 0)) { toast.error('Enter the interest as a number.'); return }
    const next = { ...property.interest_by_year }
    if (v === null) delete next[String(yearEnd)]; else next[String(yearEnd)] = v
    const { error } = await supabase.from('rental_properties').update({ interest_by_year: next }).eq('id', property.id)
    if (error) { toast.error(error.message); return }
    setProps(ps => ps.map(p => p.id === property.id ? { ...p, interest_by_year: next } : p))
    setInterestDraft('')
    toast.success('Interest saved')
  }

  // Every transaction in the tax year with its IR3R group, for the CSV and the PDF.
  function yearRows(yearEnd: number) {
    const { from, to } = taxYearRange(yearEnd)
    const replacedRows = propTxs.filter(t => merged.replaced.has(t.id))
    const rows = [...figTxs, ...replacedRows].filter(t => t.date >= from && t.date <= to).sort((a, b) => a.date.localeCompare(b.date))
    return rows.map(t => {
      const c = t.category_id ? catMap.get(t.category_id) : undefined
      const { role, line } = roleOf(c)
      const group = merged.replaced.has(t.id) ? 'Ignored (paid out by the property manager; their statement lines are used, or the fee estimate)' : !c ? 'Uncategorised' : role === 'rent' || role === 'other_income' ? 'Rental income' : role === 'mortgage' ? 'Not deductible (principal and interest; use the interest figure)' : role === 'capital' ? 'Not deductible (capital)' : role === 'transfer' ? (c.name === 'Personal (not rental)' ? 'Ignored (personal, not rental)' : 'Ignored (transfer)') : role === 'passthrough' ? 'Tenant utilities (paid and paid back; only the difference is in Other expenses or income)' : line ?? 'Other expenses'
      return { date: t.date, description: (t.description ?? '') + (t.synthetic === 'estimate' ? ' [estimate]' : ''), amount: t.amount, category: c?.name ?? '', group }
    })
  }

  // A printable report (summary, then transactions by IR3R group) in a hidden
  // frame; the browser's print dialog saves it as a PDF.
  function exportPdf(yearEnd: number, summary: TaxSummary) {
    if (!property) return
    const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))
    const money = (n: number) => nzd.format(n)
    const rows = yearRows(yearEnd)
    const order = ['Rental income', ...TAX_LINES.map(String)]
    const groups = [...new Set(rows.map(r => r.group))].sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b)
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b)
    })
    const title = `${property.name} rental summary ${taxYearLabel(yearEnd)}`
    const sumRows = [
      `<tr class="b"><td>Rental income</td><td>${money(summary.income)}</td></tr>`,
      ...summary.lines.map(l => `<tr><td>${esc(l.label)}</td><td>${money(l.amount)}</td></tr>`),
      `<tr class="b"><td>Total expenses</td><td>${money(summary.expenses)}</td></tr>`,
      `<tr class="b"><td>${summary.net >= 0 ? 'Net rental income' : 'Rental loss'}</td><td>${money(Math.abs(summary.net))}</td></tr>`,
      summary.shareLine ? `<tr><td>${esc(summary.shareLine.label)}</td><td>${esc(summary.shareLine.value)}</td></tr>` : '',
    ].join('')
    const detail = groups.map(g => {
      const rs = rows.filter(r => r.group === g)
      const total = rs.reduce((s, r) => s + r.amount, 0)
      return `<h3>${esc(g)} <span>${rs.length} item${rs.length === 1 ? '' : 's'} · ${money(total)}</span></h3>
        <table class="tx"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Amount</th></tr></thead><tbody>
        ${rs.map(r => `<tr><td>${esc(fmtDate(r.date))}</td><td>${esc(r.description)}</td><td>${esc(r.category)}</td><td>${money(r.amount)}</td></tr>`).join('')}
        </tbody></table>`
    }).join('')
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      @page { size: A4; margin: 16mm 14mm; }
      body { font: 11px/1.45 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #111; }
      h1 { font-size: 18px; margin: 0 0 2px; } h2 { font-size: 13px; margin: 18px 0 6px; }
      h3 { font-size: 11.5px; margin: 14px 0 4px; break-after: avoid; } h3 span { font-weight: 400; color: #555; }
      p { margin: 0 0 6px; color: #444; }
      table { width: 100%; border-collapse: collapse; } td, th { padding: 3px 4px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; }
      td:last-child, th:last-child { text-align: right; white-space: nowrap; }
      table.sum { max-width: 420px; } tr.b td { font-weight: 700; }
      table.tx th { font-size: 10px; color: #555; } table.tx td:first-child { white-space: nowrap; }
      tr { break-inside: avoid; }
    </style></head><body>
      <h1>${esc(property.name)}: rental summary</h1>
      <p>Tax year ${esc(taxYearLabel(yearEnd))} (1 April ${yearEnd - 1} to 31 March ${yearEnd}), grouped like the IR3R rental schedule. Prepared ${esc(fmtDate(todayNZ()))} with Fennec.</p>
      <h2>Summary</h2><table class="sum"><tbody>${sumRows}</tbody></table>
      ${summary.notes.map(n => `<p>${esc(n)}</p>`).join('')}
      <h2>Transactions by IR3R line</h2>
      <p>Bank transactions on the property's accounts, with property manager statement lines in place of the net amounts they paid out.</p>
      ${detail || '<p>No transactions in this year.</p>'}
      <p style="margin-top:14px">General information to help with the IR3, not tax advice.</p>
    </body></html>`
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    document.body.appendChild(frame)
    const doc = frame.contentWindow!.document
    doc.open(); doc.write(html); doc.close()
    // The saved PDF is named after the page title in most browsers.
    const prevTitle = document.title
    document.title = title
    setTimeout(() => {
      frame.contentWindow!.focus(); frame.contentWindow!.print()
      setTimeout(() => { document.title = prevTitle; frame.remove() }, 1000)
    }, 250)
  }

  function exportCsv(yearEnd: number) {
    if (!property) return
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`
    const lines = [['Date', 'Description', 'Amount', 'Category', 'IR3R group'].join(',')]
    for (const r of yearRows(yearEnd)) lines.push([r.date, q(r.description), r.amount.toFixed(2), q(r.category), q(r.group)].join(','))
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `${property.name.replace(/[^\w-]+/g, '_')}_${taxYearLabel(yearEnd)}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  // ── Figures ──────────────────────────────────────────────────────────────

  const today = todayNZ()
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`
  const last12 = useMemo(() => totals(figTxs.filter(t => t.date >= yearAgo), catMap), [figTxs, catMap, yearAgo])
  const chart = useMemo(() => months(figTxs, catMap, 12, today), [figTxs, catMap, today])
  const status = property ? rentStatus(property, figTxs, catMap, today) : null
  const monthsOfData = figTxs.length ? Math.min(12, Math.max(1, Math.round((Date.parse(today) - Date.parse(figTxs[figTxs.length - 1].date)) / (30.4 * 86_400_000)))) : 0

  const rentIn = last12.rent + last12.otherIncome
  const mortgageOut = last12.mortgage + last12.interest
  const allOut = mortgageOut + last12.expenses
  const net = rentIn - allOut
  const perMonth = monthsOfData ? net / monthsOfData : 0

  if (loading) return <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}><LoadingSpinner /></div>

  // Loans are chosen in "Loan for this property" instead, so repayments aren't counted twice.
  const linkable = accounts.filter(a => !a.is_business && (a.type !== 'LOAN' || a.rental_property_id === property?.id) && (!a.rental_property_id || a.rental_property_id === property?.id))
  const loanOptions = accounts.filter(a => a.type === 'LOAN' && !a.is_business && !a.rental_property_id)
  const loanAccount = property?.loan_account_id ? accounts.find(a => a.id === property.loan_account_id) ?? null : null
  // The property with the live loan balance, when a loan account is chosen.
  const effective = property && loanAccount && loanAccount.current_balance != null
    ? { ...property, loan_balance: Math.abs(Number(loanAccount.current_balance)) }
    : property
  const years = (() => {
    const cur = taxYearOf(today)
    const oldest = figTxs.length ? taxYearOf(figTxs[figTxs.length - 1].date) : cur - 1
    const out: number[] = []
    for (let y = cur; y >= Math.max(oldest, cur - 3); y--) out.push(y)
    return out
  })()

  return (
    <div style={{ padding: 'clamp(16px, 4vw, 28px)', maxWidth: 960 }}>
      <SubTabs tabs={PROPERTY_TABS} label="Property" />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
        <IconBuildingCommunity size={24} style={{ color: 'var(--primary)' }} />
        <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>Rental</h1>
      </div>
      <p style={{ ...SUB, marginBottom: 18, maxWidth: 680 }}>
        How your rental is doing: rent in against the mortgage and other costs, yield and equity, and a tax-year summary for your IR3.
        Accounts you link here are kept out of your household budget.
      </p>

      {/* Property tabs */}
      {props.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 18 }}>
          {props.map(p => (
            <button key={p.id} type="button" onClick={() => { setSelected(p.id); setMode('view') }}
              style={{ padding: '7px 14px', borderRadius: 999, border: '1px solid var(--border)', background: p.id === selected && mode !== 'add' ? 'var(--primary)' : 'transparent', color: p.id === selected && mode !== 'add' ? 'white' : 'var(--text)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
              {p.name}
            </button>
          ))}
          <button type="button" onClick={() => setMode('add')}
            style={{ padding: '7px 12px', borderRadius: 999, border: '1px dashed var(--border)', background: 'transparent', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
            <IconPlus size={14} /> Add property
          </button>
        </div>
      )}

      {mode === 'add' && (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <h2 style={H2}>{props.length ? 'Add another property' : 'Add your rental property'}</h2>
          <p style={{ ...SUB, marginBottom: 14 }}>Only the name is needed now; the rest makes the figures more useful and can be filled in later.</p>
          <PropertyForm initial={EMPTY_PROPERTY} homeLoan={homeLoan} onSave={saveProperty} saving={saving} onCancel={props.length ? () => setMode('view') : undefined} />
        </div>
      )}

      {property && mode !== 'add' && (
        <>
          {mode === 'edit' ? (
            <div className="card" style={{ padding: 20, marginBottom: 20 }}>
              <h2 style={{ ...H2, marginBottom: 12 }}>Edit {property.name}</h2>
              <PropertyForm initial={property} homeLoan={homeLoan} onSave={saveProperty} saving={saving} onCancel={() => setMode('view')} onDelete={removeProperty} />
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
              <div style={SUB}>
                {property.rent_amount ? <>Expected rent {nzd.format(property.rent_amount)} {property.rent_frequency === 'weekly' ? 'a week' : property.rent_frequency === 'fortnightly' ? 'a fortnight' : 'a month'}</> : 'No expected rent set'}
                {property.ownership_pct < 100 ? ` · You own ${property.ownership_pct}%` : ''}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={() => askFennec(`How is ${property.name} doing? Is the rent covering the mortgage and costs, and what could improve it?`)}
                  style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Ask Fennec</button>
                <button type="button" onClick={() => setMode('edit')}
                  style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <IconEdit size={14} /> Edit details
                </button>
              </div>
            </div>
          )}

          {/* Accounts */}
          <div className="card" style={{ padding: 20, marginBottom: 20 }}>
            <h2 style={H2}>Accounts for {property.name}</h2>
            <p style={{ ...SUB, marginBottom: 12 }}>
              Tick the account(s) you use for this property, like the one rent goes into and the mortgage comes out of. Their transactions move here, out of your household budget and spending.
            </p>
            {linkable.length === 0 ? (
              <p style={SUB}>No accounts yet. <Link href="/app/settings" style={{ color: 'var(--primary)' }}>Connect your bank</Link> or add one on <Link href="/app/finance/accounts" style={{ color: 'var(--primary)' }}>Accounts</Link>.</p>
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                {linkable.map(a => (
                  <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer', padding: '6px 0' }}>
                    <input type="checkbox" checked={a.rental_property_id === property.id} onChange={e => linkAccount(a, e.target.checked)} />
                    <span style={{ fontWeight: a.rental_property_id === property.id ? 600 : 400 }}>{a.name}</span>
                    <span style={{ fontSize: 11, color: 'var(--text2)' }}>{a.type}</span>
                  </label>
                ))}
              </div>
            )}
            {loanOptions.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Loan for this property</label>
                <p style={{ ...SUB, marginBottom: 8 }}>
                  Fennec reads it for the live loan balance and the interest your bank actually charged, for the tax summary. It isn&apos;t moved here, so repayments aren&apos;t counted twice and your Home Loan page keeps working.
                </p>
                <select value={property.loan_account_id ?? ''} onChange={e => setLoanAccount(e.target.value)} aria-label="Loan for this property"
                  style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface2, var(--surface))', color: 'var(--text)', fontSize: 13, maxWidth: '100%' }}>
                  <option value="">None</option>
                  {loanOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                {loanAccount && loanAccount.current_balance != null && (
                  <span style={{ ...SUB, marginLeft: 10 }}>Balance {nzd.format(Math.abs(Number(loanAccount.current_balance)))}</span>
                )}
              </div>
            )}
          </div>

          {propAccounts.length > 0 && (
            <>
              {/* Coverage */}
              {status?.late && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 14px', borderRadius: 10, border: '1px solid rgba(240,84,84,0.35)', background: 'rgba(240,84,84,0.08)', marginBottom: 16, fontSize: 13, lineHeight: 1.55 }}>
                  <IconAlertTriangle size={18} style={{ color: 'var(--red)', flexShrink: 0, marginTop: 1 }} />
                  <span><strong>Rent looks {status.daysLate} day{status.daysLate === 1 ? '' : 's'} late.</strong> The last payment was {fmtDate(status.last!)} and the next was due about {fmtDate(status.due!)}. Banks can take a day or two to share it, so check with your tenant or property manager if it doesn&apos;t turn up.</span>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 12 }}>
                <Tile label="Rent in (12 months)" value={nzd.format(rentIn)} note={status?.last ? `Last rent ${fmtDate(status.last)}` : 'No rent found yet'} />
                <Tile label="Mortgage" value={nzd.format(mortgageOut)} note={mortgageOut > 0 ? `Rent covers ${pct(rentIn / mortgageOut * 100)}` : 'Categorise repayments'} />
                <Tile label="Other costs" value={nzd.format(last12.expenses)} note="Rates, insurance, repairs and more" />
                <Tile label={net >= 0 ? 'Left over' : 'You topped up'} value={nzd.format(Math.abs(net))}
                  note={monthsOfData ? `About ${nzd.format(Math.abs(perMonth))} a month` : undefined} tone={net >= 0 ? 'good' : 'bad'} />
              </div>

              <div className="card" style={{ padding: 20, marginBottom: 20 }}>
                <h2 style={H2}>Is the rent covering it?</h2>
                <p style={{ ...SUB, marginBottom: 10 }}>
                  {allOut > 0
                    ? <>Over the last {monthsOfData < 12 ? `${monthsOfData} month${monthsOfData === 1 ? '' : 's'}` : '12 months'}, rent covered <strong style={{ color: 'var(--text)' }}>{mortgageOut > 0 ? pct(rentIn / mortgageOut * 100) : '–'}</strong> of the mortgage and <strong style={{ color: 'var(--text)' }}>{pct(rentIn / allOut * 100)}</strong> of all costs.{net < 0 ? ` The gap came from you, about ${nzd.format(-perMonth)} a month.` : ` About ${nzd.format(perMonth)} a month was left over.`}</>
                    : 'Categorise the transactions below to see how the rent compares with the mortgage and costs.'}
                  {last12.utilitiesPaid > 0 && <> Tenant utilities: you paid {nzd.format(last12.utilitiesPaid)} and got back {nzd.format(last12.utilitiesBack)}{last12.utilitiesPaid - last12.utilitiesBack > 1 ? `, so ${nzd.format(last12.utilitiesPaid - last12.utilitiesBack)} is still to come back or counted as a cost` : ''}.</>}
                  {last12.uncategorisedCount > 0 && <> <strong style={{ color: 'var(--text)' }}>{last12.uncategorisedCount} transaction{last12.uncategorisedCount === 1 ? '' : 's'}</strong> still need{last12.uncategorisedCount === 1 ? 's' : ''} a category, so these figures aren&apos;t complete.</>}
                </p>
                <CoverageChart data={chart} />
              </div>

              {/* Property manager */}
              <AgentStatements property={property} statements={statements} missing={merged.missing} estimated={merged.estimated} onChanged={load} />

              {/* Yield and equity */}
              <YieldCard property={effective!} liveLoan={!!loanAccount} rentIn={rentIn} costs={last12.expenses} monthsOfData={monthsOfData} today={today} onEdit={() => setMode('edit')} />

              {/* Tax year */}
              <TaxCard property={effective!} loanTxs={property.loan_account_id ? loanTxs[property.loan_account_id] ?? [] : []} txs={figTxs} catMap={catMap} years={years} year={taxYear} setYear={setTaxYear}
                interestDraft={interestDraft} setInterestDraft={setInterestDraft} saveInterest={saveInterest} exportCsv={exportCsv} exportPdf={exportPdf} />

              {/* Transactions */}
              <div className="card" style={{ padding: 20, marginBottom: 20 }}>
                <h2 style={H2}>Transactions</h2>
                <p style={{ ...SUB, marginBottom: 12 }}>Give each one a rental category. Suggestions are guesses from the description and your expected rent; check them before accepting.</p>
                <RentalTransactions property={property} txs={propTxs} cats={cats} accountIds={propAccounts.map(a => a.id)}
                  onChanged={u => setTxs(prev => prev.map(t => (t.id in u ? { ...t, category_id: u[t.id] } : t)))} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

function YieldCard({ property: p, liveLoan, rentIn, costs, monthsOfData, today, onEdit }: { property: RentalProperty; liveLoan: boolean; rentIn: number; costs: number; monthsOfData: number; today: string; onEdit: () => void }) {
  // A full year of actual rent if there is one; otherwise the expected rent.
  const annualRent = monthsOfData >= 12 ? rentIn : monthsOfData >= 3 ? rentIn / monthsOfData * 12 : monthlyRent(p) * 12
  const annualCosts = monthsOfData >= 3 ? costs / Math.min(12, monthsOfData) * 12 : 0
  const value = p.value ?? 0
  const loan = p.loan_balance ?? 0
  const brightLineEnd = p.purchase_date ? addYears(p.purchase_date, 2) : null
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <h2 style={H2}>Yield and equity</h2>
      {!value ? (
        <p style={SUB}>Add the property&apos;s value (a recent CV or estimate) to see yield, equity and LVR. <button type="button" onClick={onEdit} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--primary)', fontWeight: 600, cursor: 'pointer', fontSize: 12 }}>Add it</button></p>
      ) : (
        <>
          <p style={{ ...SUB, marginBottom: 12 }}>Value {nzd.format(value)}{p.value_note ? ` (${p.value_note})` : ''}. Rent is {monthsOfData >= 12 ? 'the last 12 months' : monthsOfData >= 3 ? `the last ${monthsOfData} months, scaled to a year` : 'your expected rent for a year'}.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
            <Stat label="Gross yield" value={annualRent ? pct1(annualRent / value * 100) : '–'} note="Rent ÷ value" />
            <Stat label="Net yield" value={annualRent && monthsOfData >= 3 ? pct1((annualRent - annualCosts) / value * 100) : '–'} note="After costs, before the mortgage" />
            <Stat label="Equity" value={loan ? nzd.format(value - loan) : '–'} note={loan ? `Loan ${nzd.format(loan)}${liveLoan ? ' (live)' : ''}` : 'Add the loan balance'} />
            <Stat label="LVR" value={loan ? pct((loan / value) * 100) : '–'} note="Loan ÷ value" />
            {p.purchase_price ? <Stat label="Since you bought" value={`${value >= p.purchase_price ? '+' : '−'}${nzd.format(Math.abs(value - p.purchase_price))}`} note={`Paid ${nzd.format(p.purchase_price)}`} /> : null}
          </div>
        </>
      )}
      {brightLineEnd && today < brightLineEnd && (
        <p style={{ ...SUB, marginTop: 12 }}>
          Bright-line: selling before {fmtDate(brightLineEnd)} (two years after you bought) can make the gain taxable. General information; check with an accountant before selling.
        </p>
      )}
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 8 }}>
      <div style={{ fontSize: 11, color: 'var(--text2)' }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 700, marginTop: 2 }}>{value}</div>
      {note && <div style={{ fontSize: 11, color: 'var(--text2)', marginTop: 2 }}>{note}</div>}
    </div>
  )
}

interface TaxSummary {
  income: number; expenses: number; net: number
  lines: { label: string; amount: number }[]
  shareLine: { label: string; value: string } | null
  notes: string[]
}

function TaxCard({ property: p, loanTxs, txs, catMap, years, year, setYear, interestDraft, setInterestDraft, saveInterest, exportCsv, exportPdf }: {
  property: RentalProperty; loanTxs: LoanTx[]; txs: RentalTx[]; catMap: Map<string, RentalCategory>; years: number[]; year: number; setYear: (y: number) => void
  interestDraft: string; setInterestDraft: (s: string) => void; saveInterest: (y: number) => void; exportCsv: (y: number) => void
  exportPdf: (y: number, s: TaxSummary) => void
}) {
  const { from, to } = taxYearRange(year)
  const inYear = txs.filter(t => t.date >= from && t.date <= to)
  const t = totals(inYear, catMap)
  const interest = interestFor(p, year, t, loanInterest(loanTxs, year))
  const deductPct = interestDeductiblePct(year, p.new_build)
  const share = p.ownership_pct / 100
  const income = t.rent + t.otherIncome
  const lines = TAX_LINES.map(l => {
    if (l !== 'Interest') return { line: l, amount: Math.max(0, t.byLine[l] ?? 0) }
    return { line: l, amount: Math.round(interest.amount * (deductPct ?? 100) / 100) }
  })
  const expenses = lines.reduce((s, l) => s + l.amount, 0)
  const net = income - expenses
  const inProgress = year === taxYearOf(todayNZ())
  const interestNote = (l: string) => l !== 'Interest' ? '' : ` (${interest.source === 'entered' ? 'from your bank' : interest.source === 'loan' ? 'from your loan account' : interest.source === 'transactions' ? 'from transactions' : interest.source === 'estimate' ? 'estimate' : 'not entered'}${deductPct !== null && deductPct < 100 ? `, ${deductPct}% deductible` : ''}${deductPct === null ? ', mixed rules this year' : ''})`
  const pdf = () => exportPdf(year, {
    income, expenses, net,
    lines: lines.map(l => ({ label: l.line + interestNote(l.line), amount: l.amount })),
    shareLine: share < 1 ? { label: `Your ${p.ownership_pct}% share`, value: `${net < 0 ? '−' : ''}${nzd.format(Math.abs(net * share))}` } : null,
    notes: [
      inProgress ? 'This tax year is still going; figures are to date.' : '',
      t.uncategorisedCount > 0 ? `${t.uncategorisedCount} uncategorised transaction${t.uncategorisedCount === 1 ? ' is' : 's are'} not counted in the summary (listed under Uncategorised below).` : '',
      `Not included: mortgage repayments (${nzd.format(t.mortgage)}, principal plus interest) and improvements (${nzd.format(t.capital)}, capital rather than an expense).`,
      `Interest: ${deductPct === null ? 'the deductibility rules changed during this year.' : deductPct === 100 ? 'fully deductible this year.' : `${deductPct}% deductible this year for loans from before 27 March 2021.`}${interest.source === 'estimate' ? ' The interest figure is an estimate; the bank\'s annual interest statement has the exact amount.' : ''}`,
    ].filter(Boolean),
  })
  const ROW: React.CSSProperties ={ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }

  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
        <h2 style={{ ...H2, marginBottom: 0 }}>Tax year summary</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <select value={year} onChange={e => setYear(Number(e.target.value))} aria-label="Tax year"
            style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface2, var(--surface))', color: 'var(--text)', fontSize: 13 }}>
            {years.map(y => <option key={y} value={y}>{taxYearLabel(y)}{y === taxYearOf(todayNZ()) ? ' (so far)' : ''}</option>)}
          </select>
          <button type="button" onClick={() => exportCsv(year)}
            style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
            <IconDownload size={14} /> CSV
          </button>
          <button type="button" onClick={pdf} title="Opens the print dialog: choose Save as PDF"
            style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
            <IconDownload size={14} /> PDF
          </button>
        </div>
      </div>
      <p style={{ ...SUB, marginBottom: 12 }}>
        1 April {year - 1} to 31 March {year}, grouped like the IR3R rental schedule{share < 1 ? `, with your ${p.ownership_pct}% share at the bottom` : ''}.
        {inProgress ? ' This year is still going.' : ''} {t.uncategorisedCount > 0 && <strong style={{ color: 'var(--text)' }}>{t.uncategorisedCount} uncategorised transaction{t.uncategorisedCount === 1 ? '' : 's'} aren&apos;t counted.</strong>}
      </p>

      <div style={{ ...ROW, fontWeight: 600 }}><span>Rental income</span><span>{nzd.format(income)}</span></div>
      {lines.map(l => (
        <div key={l.line} style={ROW}>
          <span style={{ color: 'var(--text2)' }}>
            {l.line}
            {l.line === 'Interest' && <> ({interest.source === 'entered' ? 'from your bank' : interest.source === 'loan' ? 'from your loan account' : interest.source === 'transactions' ? 'from transactions' : interest.source === 'estimate' ? 'estimate' : 'not entered'}{deductPct !== null && deductPct < 100 ? `, ${deductPct}% deductible` : ''}{deductPct === null ? ', mixed rules this year' : ''})</>}
          </span>
          <span>{nzd.format(l.amount)}</span>
        </div>
      ))}
      <div style={{ ...ROW, fontWeight: 600 }}><span>Total expenses</span><span>{nzd.format(expenses)}</span></div>
      <div style={{ ...ROW, fontWeight: 700, borderBottom: 'none' }}>
        <span>{net >= 0 ? 'Net rental income' : 'Rental loss'}</span><span style={{ color: net >= 0 ? 'var(--text)' : 'var(--red)' }}>{nzd.format(Math.abs(net))}</span>
      </div>
      {share < 1 && <div style={{ ...ROW, borderBottom: 'none', color: 'var(--text2)' }}><span>Your {p.ownership_pct}% share</span><span>{net < 0 ? '−' : ''}{nzd.format(Math.abs(net * share))}</span></div>}

      <div style={{ marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--surface2, transparent)', border: '1px solid var(--border)' }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Mortgage interest for {taxYearLabel(year)}</div>
        <p style={{ ...SUB, marginBottom: 8 }}>
          Your repayments mix interest and principal, and only interest can be claimed. Your bank&apos;s annual interest statement has the exact figure.
          {interest.source === 'estimate' && <> Until you enter it, Fennec estimates {nzd.format(interest.amount)} from your loan balance and rate.</>}
          {interest.source === 'loan' && <> Fennec added up {nzd.format(interest.amount)} of interest charges on your loan account this year.{interest.partialFrom ? <> Its history only starts {fmtDate(interest.partialFrom)}, so earlier interest is missing: enter the full figure from your statement.</> : ' Check it against your statement; entering a figure here replaces it.'}</>}
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input inputMode="decimal" value={interestDraft} onChange={e => setInterestDraft(e.target.value)}
            placeholder={interest.source === 'entered' ? `Saved: ${interest.amount}` : 'Interest charged, e.g. 26400'}
            style={{ flex: '1 1 160px', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
          <button type="button" onClick={() => saveInterest(year)} style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: 'var(--primary)', color: 'white', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Save</button>
        </div>
      </div>

      <p style={{ ...SUB, marginTop: 12 }}>
        Not included: mortgage repayments ({nzd.format(t.mortgage)}, which are principal plus interest) and improvements ({nzd.format(t.capital)}, capital rather than an expense).
        {net < 0 && ' A rental loss can\'t reduce tax on your other income; it carries forward to future rental income.'}
        {' '}Interest: {deductPct === null ? 'the rules changed during this year, so ask your accountant.' : deductPct === 100 ? 'fully deductible this year.' : `${deductPct}% deductible this year for loans from before 27 March 2021.`}
        {' '}General information to help you or your accountant with the IR3, not tax advice.
      </p>
    </div>
  )
}
