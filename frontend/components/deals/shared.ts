import { createClient } from '@/lib/supabase'
import { toast } from 'sonner'

// Small pieces shared by the Deals pages.

export const H2: React.CSSProperties = { fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: 16 }
export const SUB: React.CSSProperties = { fontSize: 12, color: 'var(--text2)', lineHeight: 1.55 }
export const LABEL: React.CSSProperties = { fontSize: 11, fontFamily: 'Syne, sans-serif', fontWeight: 600, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.06em' }
export const BTN: React.CSSProperties = { padding: '6px 11px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }
export const PRIMARY: React.CSSProperties = { ...BTN, background: 'var(--primary)', color: 'white', border: 'none' }
export const inp: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, outline: 'none', width: '100%' }
export const nzd = (n: number, cents = false) => n.toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 })
export const niceDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' })
export const todayNZ = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })

/** How long a price or sale with no end date is worth believing. Fuel moves fastest. */
export const isOld = (d: { kind: string; valid_until: string | null; found_at: string }) =>
  !d.valid_until && Date.now() - Date.parse(d.found_at) > (d.kind === 'fuel' ? 5 : 10) * 86_400_000
/** Percent off, from the two prices or the words ("30% off"). */
export function percentOff(d: { price: number | null; was_price: number | null; discount: string | null }): number | null {
  if (d.price !== null && d.was_price && d.was_price > d.price) return Math.round((1 - d.price / d.was_price) * 100)
  const m = d.discount?.match(/(\d{1,2})\s?%/)
  return m ? Number(m[1]) : null
}

export type SavingKind = 'grocery' | 'fuel' | 'clothing' | 'loyalty' | 'competition' | 'other'

/** Records a saving. Estimated unless the person typed the exact amount. */
export async function logSaving(kind: SavingKind, amount: number, note: string | null, estimated: boolean, dealId?: string) {
  if (!(amount > 0)) { toast.error('Enter how much you saved'); return false }
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const row = { user_id: user?.id, kind, amount: Math.round(amount * 100) / 100, note: note?.slice(0, 200) || null, estimated, deal_id: dealId ?? null }
  // source comes with deals_review_migration.sql; before it, save without.
  let { error } = await supabase.from('savings_log').insert({ ...row, source: dealId ? 'deal' : 'manual' })
  if (error && /source/.test(error.message)) ({ error } = await supabase.from('savings_log').insert(row))
  if (error) { toast.error(/savings_log/.test(error.message) ? 'Run deals_local_migration.sql first.' : error.message); return false }
  toast.success(`${nzd(amount, true)} added to your savings`)
  return true
}

/** The NZ date (YYYY-MM-DD) of a timestamp. */
export const nzDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })
