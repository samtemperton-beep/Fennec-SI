'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconCheck, IconX, IconHandFinger } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { SUB, LABEL, BTN, PRIMARY, nzd, todayNZ } from '@/components/deals/shared'

// "Make it real": turns a mirror's choices into things you can actually do.
// Spending changes become monthly budgets and spare money becomes a savings
// goal (both saved here, on your own Budget and Goals). Shares and KiwiSaver
// changes are listed for you to do yourself: Fennec never buys, sells or moves money.

const supabase = createClient()

interface Levers {
  investments?: { replace: boolean; holdings: { symbol: string; weight: number }[] }
  spending?: { category_id: string; name: string; change_pct: number }[]
  spare?: { to: 'cash' | 'savings' | 'term_deposit' | 'mortgage' | 'invest'; monthly: number; rate?: number; symbol?: string }
  kiwisaver?: { fund?: string; employee_rate?: number; voluntary_monthly?: number }
}
interface Props {
  mirror: { name: string; levers: Levers }
  categories: { id: string; name: string; monthly: number }[]
  funds: Record<string, string>
  onClose: () => void
}

const GOAL_NAME: Record<string, (m: string, sym?: string) => string> = {
  savings: m => `Savings (${m})`,
  term_deposit: m => `Term deposit (${m})`,
  mortgage: () => 'Extra mortgage payments',
  invest: (m, sym) => `Investing${sym ? ` in ${sym}` : ''} (${m})`,
}

export function MakeItReal({ mirror, categories, funds, onClose }: Props) {
  const L = mirror.levers ?? {}
  const [budgets, setBudgets] = useState<Record<string, number | null> | null>(null)
  const [on, setOn] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ budgets: number; goal: boolean } | null>(null)

  const usual = new Map(categories.map(c => [c.id, c.monthly]))
  const budgetRows = (L.spending ?? [])
    .filter(s => usual.has(s.category_id) && s.change_pct !== 0)
    .map(s => {
      const now = usual.get(s.category_id)!
      return { ...s, usual: now, target: Math.max(0, Math.round(now * (1 + s.change_pct / 100))) }
    })
  const freed = budgetRows.reduce((t, r) => t + Math.max(0, r.usual - r.target), 0)
  const spare = L.spare && L.spare.to !== 'cash' ? L.spare : null
  const monthly = spare ? Math.round(spare.monthly + freed) : 0
  const goal = spare && monthly > 0 ? { name: GOAL_NAME[spare.to](mirror.name, spare.symbol).slice(0, 80), monthly, target: monthly * 12 } : null

  const todo: string[] = []
  if (L.investments?.replace && L.investments.holdings.length) {
    const h = L.investments.holdings
    todo.push(`Move your shares into ${h.map(x => `${x.symbol}${h.length > 1 ? ` (${x.weight}%)` : ''}`).join(', ')} through your broker or investment app. Think about fees, tax and timing first.`)
  }
  if (spare?.to === 'invest' && monthly > 0) todo.push(`Set up a regular ${nzd(monthly)} a month investment${spare.symbol ? ` in ${spare.symbol}` : ''} with your investment app.`)
  if (spare && spare.to !== 'invest' && monthly > 0) {
    todo.push(spare.to === 'mortgage'
      ? `Ask your bank to add ${nzd(monthly)} a month to your mortgage repayments.`
      : `Set up an automatic payment of ${nzd(monthly)} a month into ${spare.to === 'term_deposit' ? 'a term deposit' : 'a savings account'}${spare.rate ? ` (the mirror assumed ${spare.rate}%)` : ''}.`)
  }
  const ks = L.kiwisaver
  if (ks?.fund) todo.push(`Switch your KiwiSaver to a ${funds[ks.fund] ?? ks.fund} fund with your provider.`)
  if (ks?.employee_rate != null) todo.push(`Ask your employer to change your KiwiSaver contribution to ${ks.employee_rate}%.`)
  if (ks?.voluntary_monthly) todo.push(`Set up a voluntary KiwiSaver payment of ${nzd(ks.voluntary_monthly)} a month.`)

  useEffect(() => {
    const ids = budgetRows.map(r => r.category_id)
    const init: Record<string, boolean> = { goal: !!goal }
    for (const r of budgetRows) init[r.category_id] = true
    setOn(init)
    if (!ids.length) { setBudgets({}); return }
    supabase.from('fin_categories').select('id, monthly_budget').in('id', ids).then(({ data }) => {
      setBudgets(Object.fromEntries((data ?? []).map(c => [c.id, c.monthly_budget == null ? null : Number(c.monthly_budget)])))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mirror.name])

  async function apply() {
    setBusy(true)
    try {
      const picked = budgetRows.filter(r => on[r.category_id])
      const results = await Promise.all(picked.map(r => supabase.from('fin_categories').update({ monthly_budget: r.target }).eq('id', r.category_id)))
      const failed = results.find(r => r.error)
      if (failed?.error) throw new Error(failed.error.message)
      let madeGoal = false
      if (goal && on.goal) {
        const d = new Date(`${todayNZ()}T12:00:00Z`)
        d.setUTCFullYear(d.getUTCFullYear() + 1)
        const { error } = await supabase.from('fin_goals').insert({
          name: goal.name, target_amount: goal.target, monthly_contribution: goal.monthly, target_date: d.toISOString().slice(0, 10), owner: 'me',
        })
        if (error) throw new Error(error.message)
        madeGoal = true
      }
      setDone({ budgets: picked.length, goal: madeGoal })
      toast.success('Done: your targets are set')
    } catch (e: any) {
      toast.error(e.message)
    } finally { setBusy(false) }
  }

  const anything = budgetRows.length > 0 || !!goal
  const chosen = budgetRows.some(r => on[r.category_id]) || (!!goal && on.goal)
  const box: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 0', borderTop: '1px solid var(--border)', fontSize: 13, cursor: 'pointer' }

  return (
    <div style={{ marginTop: 12, padding: 14, borderRadius: 12, background: 'var(--surface2)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div>
          <p style={{ fontWeight: 700, fontSize: 14 }}>Make “{mirror.name}” real</p>
          <p style={{ ...SUB, fontSize: 12, marginTop: 2 }}>Live like this mirror from now on. Fennec can set the targets; the money moves are yours to make.</p>
        </div>
        <button aria-label="Close" style={{ ...BTN, border: 'none' }} onClick={onClose}><IconX size={15} /></button>
      </div>

      {done ? (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--green)' }}><IconCheck size={15} />
            {[done.budgets ? `${done.budgets} budget${done.budgets > 1 ? 's' : ''} set` : '', done.goal ? 'goal added' : ''].filter(Boolean).join(' and ')}.
          </p>
          <p style={{ ...SUB, marginTop: 4 }}>
            {done.budgets > 0 && <Link href="/app/finance/budget" style={{ color: 'var(--primary)', fontWeight: 600 }}>See your budget</Link>}
            {done.budgets > 0 && done.goal && ' · '}
            {done.goal && <Link href="/app/finance/savings/goals" style={{ color: 'var(--primary)', fontWeight: 600 }}>See your goal</Link>}
          </p>
        </div>
      ) : anything && (
        <div style={{ marginTop: 10 }}>
          <p style={{ ...LABEL, fontSize: 10, marginBottom: 2 }}>Fennec will set</p>
          {budgetRows.map(r => {
            const now = budgets?.[r.category_id]
            return (
              <label key={r.category_id} style={box}>
                <input type="checkbox" checked={!!on[r.category_id]} onChange={e => setOn(o => ({ ...o, [r.category_id]: e.target.checked }))} style={{ marginTop: 3 }} />
                <span><b>{r.name}</b> budget of <b>{nzd(r.target)}</b> a month
                  <span style={{ color: 'var(--text2)' }}> · you usually spend {nzd(r.usual)}{budgets && (now ? `, budget now ${nzd(now)}` : ', no budget yet')}</span>
                </span>
              </label>
            )
          })}
          {goal && (
            <label style={box}>
              <input type="checkbox" checked={!!on.goal} onChange={e => setOn(o => ({ ...o, goal: e.target.checked }))} style={{ marginTop: 3 }} />
              <span>A goal, <b>{goal.name}</b>: {nzd(goal.monthly)} a month, {nzd(goal.target)} in a year
                {freed > 0 && <span style={{ color: 'var(--text2)' }}> · includes the {nzd(Math.round(freed))} a month the budgets free up</span>}
              </span>
            </label>
          )}
          <button style={{ ...PRIMARY, padding: '8px 14px', fontSize: 13, marginTop: 8, opacity: chosen ? 1 : 0.5 }} disabled={busy || !chosen} onClick={apply}>
            {busy ? 'Setting…' : 'Set these targets'}
          </button>
        </div>
      )}

      {todo.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <p style={{ ...LABEL, fontSize: 10, marginBottom: 2, display: 'flex', alignItems: 'center', gap: 4 }}><IconHandFinger size={12} /> For you to do</p>
          {todo.map(t => <p key={t} style={{ fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--border)' }}>{t}</p>)}
        </div>
      )}
      {!anything && !todo.length && <p style={{ ...SUB, marginTop: 10 }}>This mirror has no choices that differ from you yet.</p>}
      <p style={{ ...SUB, fontSize: 11, marginTop: 10 }}>
        A mirror shows what would have happened, not what will. This isn’t financial advice and Fennec isn’t a licensed financial adviser;
        for big moves like switching investments or KiwiSaver funds, consider talking to one.
      </p>
    </div>
  )
}
