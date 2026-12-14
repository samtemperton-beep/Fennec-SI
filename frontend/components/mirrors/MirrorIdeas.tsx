'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { IconDice5, IconSparkles, IconArrowRight } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, LABEL, BTN, PRIMARY, inp } from '@/components/deals/shared'
import type { Levers, Setup } from './MirrorsPage'

// Ways to start a mirror: a ready-made type (built from the person's own
// categories), a random mix, or ideas from Fennec. Every one opens in the
// editor first, so it can be tweaked before it's made.

type Cat = Setup['categories'][number]
const FUN = /dining|takeaway|restaurant|eating|cafe|coffee|entertain|shopping|clothing|hobb|travel|holiday|alcohol|liquor|bar|gaming|gambl|beauty|gift/i
const ESSENTIAL = /grocer|supermarket|utilit|power|electric|internet|phone|transport|fuel|petrol|insurance|health|medical|rent|mortgage|rates|childcare|school/i
const NOT_SPENDING = /income|salary|wage|savings|investment|kiwisaver|transfer|interest|withholding|tax|dividend/i

function fun(s: Setup) { return s.categories.filter(c => FUN.test(c.name) && !NOT_SPENDING.test(c.name)) }
function essential(s: Setup) { return s.categories.filter(c => ESSENTIAL.test(c.name) && !NOT_SPENDING.test(c.name)) }
const change = (cats: Cat[], pct: number) => cats.map(c => ({ category_id: c.id, name: c.name, change_pct: pct }))

interface Type { name: string; hint: string; show?: (s: Setup) => boolean; levers: (s: Setup) => Levers }
const TYPES: Type[] = [
  { name: 'Living large', hint: 'Spends 40% more on the fun stuff, saves nothing extra',
    levers: s => ({ spending: change(fun(s), 40), ...(s.kiwisaver ? { kiwisaver: { employee_rate: 3 } } : {}) }) },
  { name: 'Frugal', hint: 'Fun spending down 40%, groceries down 10%, the rest saved at 4.5%',
    levers: s => ({ spending: [...change(fun(s), -40), ...change(essential(s).filter(c => /grocer|supermarket/i.test(c.name)), -10)], spare: { to: 'savings', monthly: 0, rate: 4.5 } }) },
  { name: 'Risky investor', hint: 'Shares swapped for tech-heavy funds, $50 a week more invested, aggressive KiwiSaver',
    levers: s => ({ investments: { replace: true, holdings: [{ symbol: 'QQQ', weight: 70 }, { symbol: 'ARKK', weight: 30 }] }, spare: { to: 'invest', monthly: 217, symbol: 'QQQ' }, ...(s.kiwisaver ? { kiwisaver: { fund: 'aggressive' } } : {}) }) },
  { name: 'Prepper', hint: 'Trims fun spending 20% and builds a rainy-day fund, conservative KiwiSaver',
    levers: s => ({ spending: change(fun(s), -20), spare: { to: 'savings', monthly: 200, rate: 4.5 }, ...(s.kiwisaver ? { kiwisaver: { fund: 'conservative' } } : {}) }) },
  { name: 'Steady investor', hint: 'A world index fund, $50 a week into it, growth KiwiSaver',
    levers: s => ({ investments: { replace: true, holdings: [{ symbol: 'VT', weight: 100 }] }, spare: { to: 'invest', monthly: 217, symbol: 'VT' }, ...(s.kiwisaver ? { kiwisaver: { fund: 'growth' } } : {}) }) },
  { name: 'Mortgage crusher', hint: 'An extra $100 a week on the mortgage', show: s => s.mortgage_rate != null,
    levers: s => ({ spare: { to: 'mortgage', monthly: 433, rate: s.mortgage_rate ?? 6 } }) },
  { name: 'Half the takeaways', hint: 'Dining out halved, the difference in a term deposit',
    levers: s => {
      const cat = s.categories.find(c => /dining|takeaway|restaurant|eating/i.test(c.name))
      return { spending: cat ? [{ category_id: cat.id, name: cat.name, change_pct: -50 }] : [], spare: { to: 'term_deposit', monthly: 0, rate: 4.5 } }
    } },
  { name: 'KiwiSaver max', hint: '10% contributions in a growth fund', show: s => !!s.kiwisaver,
    levers: () => ({ kiwisaver: { fund: 'growth', employee_rate: 10 } }) },
]

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]
const between = (lo: number, hi: number, step: number) => lo + step * Math.floor(Math.random() * ((hi - lo) / step + 1))

/** A random mix of two or three kinds of choice, named like "Thrifty Kea". */
function surprise(s: Setup): { name: string; levers: Levers } {
  const L: Levers = {}
  const kinds = ['spending', 'spare', 'investments', ...(s.kiwisaver ? ['kiwisaver'] : [])].sort(() => Math.random() - 0.5).slice(0, between(2, 3, 1))
  const spendable = s.categories.filter(c => !NOT_SPENDING.test(c.name)).slice(0, 10)
  if (kinds.includes('spending') && spendable.length) {
    L.spending = [...spendable].sort(() => Math.random() - 0.5).slice(0, between(1, Math.min(3, spendable.length), 1))
      .map(c => ({ category_id: c.id, name: c.name, change_pct: pick([-1, -1, 1]) * between(10, 50, 5) }))
  }
  if (kinds.includes('spare')) {
    const to = pick(['savings', 'term_deposit', 'invest', ...(s.mortgage_rate != null ? ['mortgage' as const] : [])] as const)
    L.spare = to === 'invest' ? { to, monthly: between(50, 500, 25), symbol: pick(['VOO', 'VT', 'QQQ', 'USF.NZ']) }
      : { to, monthly: between(50, 500, 25), rate: to === 'mortgage' ? s.mortgage_rate ?? 6 : pick([4, 4.5, 5]) }
  }
  if (kinds.includes('investments')) {
    const funds = ['VOO', 'VT', 'QQQ', 'VXUS', 'SCHD', 'USF.NZ', 'TWF.NZ'].sort(() => Math.random() - 0.5).slice(0, between(1, 2, 1))
    const first = funds.length > 1 ? between(30, 70, 10) : 100
    L.investments = { replace: true, holdings: funds.map((f, i) => ({ symbol: f, weight: i === 0 ? first : 100 - first })) }
  }
  if (kinds.includes('kiwisaver')) L.kiwisaver = { fund: pick(['conservative', 'balanced', 'growth', 'aggressive']), employee_rate: pick([3, 4, 6, 8, 10]) }
  return { name: `${pick(['Thrifty', 'Bold', 'Steady', 'Sunny', 'Curious', 'Lucky', 'Canny', 'Daring'])} ${pick(['Kea', 'Tūī', 'Weka', 'Kiwi', 'Pūkeko', 'Fantail', 'Kākā', 'Fox'])}`, levers: L }
}

export function MirrorIdeas({ setup, describe, onPick, disabled }: {
  setup: Setup
  describe: (l: Levers) => string[]
  onPick: (name: string, levers: Levers) => void
  disabled?: boolean
}) {
  const [wish, setWish] = useState('')
  const [asking, setAsking] = useState(false)
  const [ideas, setIdeas] = useState<{ name: string; why: string; levers: Levers }[] | null>(null)

  async function ask() {
    setAsking(true)
    try { setIdeas((await api.mirrorIdeas(wish.trim() || undefined)).ideas as any) } catch (e: any) { toast.error(e.message) } finally { setAsking(false) }
  }
  const card: React.CSSProperties = { ...BTN, flexDirection: 'column', alignItems: 'flex-start', gap: 3, padding: 12, textAlign: 'left', background: 'var(--surface2)', opacity: disabled ? 0.5 : 1 }

  return (
    <div>
      <p style={{ ...LABEL, marginBottom: 8 }}>Start from a type</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
        {TYPES.filter(t => !t.show || t.show(setup)).map(t => (
          <button key={t.name} disabled={disabled} onClick={() => onPick(t.name, t.levers(setup))} style={card}>
            <span style={{ fontWeight: 700, fontSize: 13 }}>{t.name}</span>
            <span style={{ ...SUB, fontWeight: 400 }}>{t.hint}</span>
          </button>
        ))}
        <button disabled={disabled} onClick={() => { const r = surprise(setup); onPick(r.name, r.levers) }} style={{ ...card, background: 'transparent', borderStyle: 'dashed' }}>
          <span style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}><IconDice5 size={15} /> Surprise me</span>
          <span style={{ ...SUB, fontWeight: 400 }}>A random mix of choices to tweak.</span>
        </button>
      </div>

      <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <p style={{ ...H2, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}><IconSparkles size={16} /> Ask Fennec for ideas</p>
        <p style={{ ...SUB, marginTop: 2 }}>Fennec looks at your spending, shares and KiwiSaver and suggests three mirrors to test. Uses one of today’s AI questions.</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <input value={wish} onChange={e => setWish(e.target.value)} maxLength={200} onKeyDown={e => { if (e.key === 'Enter' && !asking) ask() }}
            placeholder="What do you want to test? (optional, e.g. a house deposit, retiring early)" style={{ ...inp, flex: '1 1 260px' }} />
          <button onClick={ask} disabled={asking || disabled} style={{ ...PRIMARY, padding: '8px 14px', fontSize: 13, opacity: disabled ? 0.5 : 1 }}>
            {asking ? <><LoadingSpinner size={12} /> Thinking…</> : ideas ? 'Ask again' : 'Get ideas'}
          </button>
        </div>
        {ideas && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10, marginTop: 12 }}>
            {ideas.map(i => (
              <div key={i.name} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <p style={{ fontWeight: 700, fontSize: 14 }}>{i.name}</p>
                {i.why && <p style={{ ...SUB, fontSize: 12 }}>{i.why}</p>}
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {describe(i.levers).map(s => <span key={s} style={{ fontSize: 11, padding: '2px 7px', borderRadius: 99, background: 'var(--surface2)', color: 'var(--text2)', fontWeight: 600 }}>{s}</span>)}
                </div>
                <button disabled={disabled} onClick={() => onPick(i.name, i.levers)} style={{ ...BTN, alignSelf: 'flex-start', marginTop: 'auto', opacity: disabled ? 0.5 : 1 }}>Try this <IconArrowRight size={13} /></button>
              </div>
            ))}
          </div>
        )}
        <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>Ideas to test, not advice. Fennec isn’t a licensed financial adviser.</p>
      </div>
    </div>
  )
}
