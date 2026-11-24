'use client'

import { LIFE_HEALTH_BUNDLES, BUNDLES_CHECKED, bundleFor, KIND_LABEL, type Policy } from '@/lib/insurance'
import { askFennec } from '@/lib/askFennec'

// Finance → Insurance: discounts for holding life and health cover together,
// and a note that the big house and car insurers have dropped theirs.

const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }

export function BundleDiscounts({ policies }: { policies: Policy[] }) {
  const mine = policies.filter(p => p.holder !== 'partner' && (p.kind === 'life' || p.kind === 'health' || p.kind === 'income'))
  const held = new Map<string, string[]>()
  for (const p of mine) {
    const b = bundleFor(p.insurer)
    if (b) held.set(b.insurer, [...(held.get(b.insurer) ?? []), KIND_LABEL[p.kind].toLowerCase()])
  }
  return (
    <div className="card" style={{ padding: 20, marginBottom: 16 }}>
      <h2 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16, marginBottom: 4 }}>Life and health bundle discounts</h2>
      <p style={{ ...SUB, marginBottom: 12 }}>
        Some insurers take money off when you hold life and health cover with them. House, contents and car bundles mostly aren&apos;t worth chasing now: AMI, State, AA and Tower dropped their multi-policy discounts in 2025–26.
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ color: 'var(--text2)', textAlign: 'left', fontSize: 12 }}>
              <th style={{ padding: '6px 6px 6px 0' }}>Insurer</th><th style={{ padding: 6 }}>Discount</th><th style={{ padding: 6 }}>How it works</th>
            </tr>
          </thead>
          <tbody>
            {LIFE_HEALTH_BUNDLES.map(b => (
              <tr key={b.insurer} style={{ borderTop: '1px solid var(--border)', verticalAlign: 'top' }}>
                <td style={{ padding: '8px 6px 8px 0', fontWeight: 600, whiteSpace: 'nowrap' }}>
                  <a href={b.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text)' }}>{b.insurer}</a>
                  {held.has(b.insurer) && <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--primary)' }}>Your {held.get(b.insurer)!.join(' and ')}</div>}
                </td>
                <td style={{ padding: 8, fontWeight: 600, whiteSpace: 'nowrap' }}>{b.discount}</td>
                <td style={{ padding: 8, color: 'var(--text2)', lineHeight: 1.5 }}>{b.how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ ...SUB, marginTop: 10 }}>
        A discount shouldn&apos;t decide it: compare the price for the same cover, and how each insurer treats conditions you already have (a new insurer can exclude them, and stand-down periods start again).
        Work out how much life cover you need with the Life cover tool below, get quotes for that amount (an adviser does this free, paid by the insurer), and put each into Over the years.
        Don&apos;t cancel existing cover until the new policy is accepted in writing.
        Checked {BUNDLES_CHECKED}; terms change, so confirm when you get a quote. General information, not advice.
      </p>
      <button type="button" onClick={() => askFennec(`Help me think about bundling life and health insurance. ${mine.length ? `I have: ${mine.map(p => `${KIND_LABEL[p.kind]} with ${p.insurer}${p.premium_total ? ` (${Math.round(p.premium_total)} a year)` : ''}`).join('; ')}.` : 'I have no life or health cover yet.'} Bundle discounts Fennec lists: ${LIFE_HEALTH_BUNDLES.map(b => `${b.insurer} ${b.discount} (${b.how})`).join('; ')}. What should I weigh up, and what should I ask for in quotes?`)}
        style={{ marginTop: 12, padding: '7px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
        Ask Fennec about this
      </button>
    </div>
  )
}
