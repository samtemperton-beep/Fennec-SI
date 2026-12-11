'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { IconShieldCheck, IconAlertTriangle, IconShieldX, IconHelpCircle } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, BTN, PRIMARY, inp } from './shared'

// Competitions → "Is this win real?": paste a you've-won email or text and
// Fennec says whether it looks genuine, with the signs and what to do.
// Nothing is saved.

type Result = Awaited<ReturnType<typeof api.scamCheck>>
const LOOK: Record<Result['verdict'], { label: string; color: string; icon: typeof IconShieldCheck }> = {
  likely_scam: { label: 'Likely a scam', color: 'var(--red)', icon: IconShieldX },
  suspicious: { label: 'Suspicious', color: '#b77f00', icon: IconAlertTriangle },
  looks_genuine: { label: 'Looks genuine', color: 'var(--green)', icon: IconShieldCheck },
  unsure: { label: 'Hard to tell', color: 'var(--text2)', icon: IconHelpCircle },
}

export function ScamCheckCard() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  async function check() {
    setBusy(true); setResult(null)
    try { setResult(await api.scamCheck(text)) } catch (e: any) { toast.error(e.message) }
    setBusy(false)
  }

  const look = result ? LOOK[result.verdict] : null
  return (
    <div className="card" style={{ padding: 20, marginTop: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <p style={H2}>Is this win real?</p>
          <p style={SUB}>Paste a “you’ve won” email, text or message and Fennec checks it for the signs of a scam.</p>
        </div>
        {!open && <button onClick={() => setOpen(true)} style={BTN}><IconShieldCheck size={13} /> Check a message</button>}
      </div>
      {open && (
        <div style={{ marginTop: 12 }}>
          <textarea value={text} onChange={e => setText(e.target.value)} rows={6} maxLength={6000}
            placeholder="Paste the whole message, including who it’s from and any links (don’t click them)."
            style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button onClick={check} disabled={busy || text.trim().length < 20} style={PRIMARY}>{busy ? <><LoadingSpinner size={12} /> Checking…</> : 'Check it'}</button>
            <button onClick={() => { setOpen(false); setText(''); setResult(null) }} style={BTN}>Close</button>
          </div>
          {result && look && (
            <div style={{ marginTop: 14, padding: 14, borderRadius: 10, border: `1.5px solid ${look.color}` }}>
              <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: look.color }}><look.icon size={16} /> {look.label}</p>
              {result.summary && <p style={{ fontSize: 13, marginTop: 6 }}>{result.summary}</p>}
              {result.signs.length > 0 && <><p style={{ ...SUB, fontWeight: 700, marginTop: 10 }}>What Fennec noticed</p><ul style={{ ...SUB, paddingLeft: 18, marginTop: 4 }}>{result.signs.map((s, i) => <li key={i}>{s}</li>)}</ul></>}
              {result.next_steps.length > 0 && <><p style={{ ...SUB, fontWeight: 700, marginTop: 10 }}>What to do</p><ul style={{ ...SUB, paddingLeft: 18, marginTop: 4 }}>{result.next_steps.map((s, i) => <li key={i}>{s}</li>)}</ul></>}
              <p style={{ ...SUB, fontSize: 11, marginTop: 10 }}>This is a check, not a guarantee. Whatever it says: never pay a fee or give card or bank details to claim a prize, and check on the promoter’s own website rather than through the message’s links.</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
