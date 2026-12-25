// Deals: which transactions are groceries, fuel or clothing, and at which store.
// On the Deals pages this runs in the browser on the person's own transactions.
// The monthly savings review uses the server copy (backend/src/services/dealSpend.ts)
// and sends only monthly totals by store to the AI. Keep STORES in step with it.

export type SpendKind = 'grocery' | 'fuel' | 'clothing'

// Bank descriptions are messy ("PAK N SAVE MT MAUNGANUI", "Z ENERGY 2GO"):
// each store has a pattern and the name to show.
const STORES: { kind: SpendKind; name: string; re: RegExp }[] = [
  { kind: 'fuel', name: "Pak'nSave Fuel", re: /(?:pak\s*'?\s*n\s*'?\s*save|paknsave).*fuel/i },
  { kind: 'grocery', name: "Pak'nSave", re: /pak\s*'?\s*n\s*'?\s*save|paknsave/i },
  { kind: 'grocery', name: 'New World', re: /new\s*world/i },
  { kind: 'grocery', name: 'Woolworths', re: /woolworths|countdown/i },
  { kind: 'grocery', name: 'Fresh Choice', re: /fresh\s*choice/i },
  { kind: 'grocery', name: 'Four Square', re: /four\s*square|4\s*square/i },
  { kind: 'grocery', name: 'SuperValue', re: /super\s*value/i },
  { kind: 'grocery', name: 'Costco', re: /costco(?!.*fuel)/i },
  { kind: 'grocery', name: 'Farro', re: /farro/i },
  { kind: 'grocery', name: 'Moore Wilson', re: /moore\s*wilson/i },
  { kind: 'fuel', name: 'Z', re: /\bz\s*energy\b|^z\s|\bz\s+(?:station|2go)/i },
  { kind: 'fuel', name: 'Caltex', re: /caltex/i },
  { kind: 'fuel', name: 'bp', re: /\bbp\b|bp\s*connect|bp\s*2go/i },
  { kind: 'fuel', name: 'Mobil', re: /mobil\b/i },
  { kind: 'fuel', name: 'Gull', re: /\bgull\b/i },
  { kind: 'fuel', name: 'Waitomo', re: /waitomo/i },
  { kind: 'fuel', name: 'NPD', re: /\bnpd\b/i },
  { kind: 'fuel', name: 'Challenge', re: /challenge\s*(?:fuel|petrol|\b)/i },
  { kind: 'fuel', name: 'Allied', re: /allied\s*(?:fuel|petroleum)/i },
  { kind: 'fuel', name: 'Costco Fuel', re: /costco.*fuel/i },
  { kind: 'fuel', name: 'Tasman Fuels', re: /tasman\s*fuel/i },
  { kind: 'clothing', name: 'Farmers', re: /\bfarmers\b(?!\s*market)/i },
  { kind: 'clothing', name: 'Glassons', re: /glassons/i },
  { kind: 'clothing', name: 'Hallenstein', re: /hallenstein/i },
  { kind: 'clothing', name: 'Cotton On', re: /cotton\s*on/i },
  { kind: 'clothing', name: 'H&M', re: /\bh\s*&\s*m\b|hennes/i },
  { kind: 'clothing', name: 'Zara', re: /\bzara\b/i },
  { kind: 'clothing', name: 'Postie', re: /postie/i },
  { kind: 'clothing', name: 'Rebel Sport', re: /rebel\s*sport/i },
  { kind: 'clothing', name: 'Kathmandu', re: /kathmandu/i },
  { kind: 'clothing', name: 'Macpac', re: /macpac/i },
  { kind: 'clothing', name: 'Number One Shoes', re: /number\s*one\s*shoes/i },
  { kind: 'clothing', name: 'Platypus', re: /platypus/i },
  { kind: 'clothing', name: 'Hype DC', re: /hype\s*dc/i },
  { kind: 'clothing', name: 'Jay Jays', re: /jay\s*jays/i },
  { kind: 'clothing', name: 'Max', re: /^max\s|\bmax\s+fashions?/i },
  { kind: 'clothing', name: 'Witchery', re: /witchery/i },
  { kind: 'clothing', name: 'Country Road', re: /country\s*road/i },
  { kind: 'clothing', name: 'Kmart', re: /\bkmart\b/i },
  { kind: 'clothing', name: 'Uniqlo', re: /uniqlo/i },
  { kind: 'clothing', name: 'Torpedo7', re: /torpedo\s*7/i },
  { kind: 'clothing', name: 'Hunting & Fishing', re: /hunting\s*(?:&|and)\s*fishing/i },
  { kind: 'clothing', name: 'The Iconic', re: /the\s*iconic/i },
  { kind: 'clothing', name: 'ASOS', re: /\basos\b/i },
  { kind: 'clothing', name: 'Shein', re: /shein/i },
]

// Shops for Deals → Shopping that aren't groceries, fuel or clothing. Kept apart
// from STORES so clothing totals and the monthly review aren't changed by a new TV.
export type ShopCategory = 'clothing' | 'home' | 'electronics' | 'outdoor'
export const SHOP_LABEL: Record<ShopCategory, string> = { clothing: 'Clothing', home: 'Home', electronics: 'Electronics', outdoor: 'Outdoors' }
export const SHOP_CATEGORIES = Object.keys(SHOP_LABEL) as ShopCategory[]
const SHOPS: { category: ShopCategory; name: string; re: RegExp }[] = [
  { category: 'home', name: 'The Warehouse', re: /\bthe\s*warehouse\b(?!\s*stat)/i },
  { category: 'home', name: 'Briscoes', re: /\bbriscoes?\b/i },
  { category: 'home', name: 'Mitre 10', re: /mitre\s*10/i },
  { category: 'home', name: 'Bunnings', re: /bunnings/i },
  { category: 'home', name: 'Freedom', re: /freedom\s*(?:furniture|nz)/i },
  { category: 'home', name: 'Adairs', re: /\badairs\b/i },
  { category: 'home', name: 'Bed Bath & Beyond', re: /bed\s*bath/i },
  { category: 'home', name: 'IKEA', re: /\bikea\b/i },
  { category: 'electronics', name: 'Noel Leeming', re: /noel\s*leeming/i },
  { category: 'electronics', name: 'JB Hi-Fi', re: /\bjb\s*hi/i },
  { category: 'electronics', name: 'PB Tech', re: /\bpb\s*tech/i },
  { category: 'electronics', name: 'Harvey Norman', re: /harvey\s*norman/i },
  { category: 'outdoor', name: 'Bivouac', re: /bivouac/i },
  { category: 'outdoor', name: 'Burnsco', re: /burnsco/i },
]
// Clothing stores that also sell the other kinds, and shops that sell more than one.
const ALSO: Partial<Record<ShopCategory, string[]>> = {
  clothing: ['The Warehouse'], home: ['Kmart', 'Farmers', 'Harvey Norman'], electronics: ['The Warehouse'],
  outdoor: ['Kathmandu', 'Macpac', 'Torpedo7', 'Hunting & Fishing', 'Rebel Sport', 'Mitre 10', 'Bunnings'],
}
/** Stores to offer for the kinds of shopping chosen. */
export const SHOP_NAMES = (cats: ShopCategory[]) => [...new Set(cats.flatMap(c => [...(c === 'clothing' ? STORE_NAMES('clothing') : SHOPS.filter(s => s.category === c).map(s => s.name)), ...(ALSO[c] ?? [])]))]

export const STORE_NAMES = (k: SpendKind) => STORES.filter(s => s.kind === k).map(s => s.name)

export function classify(description: string | null | undefined, category: string | null | undefined): { kind: SpendKind; store: string } | null {
  const d = description ?? ''
  const hit = STORES.find(s => s.re.test(d))
  if (hit) return { kind: hit.kind, store: hit.name }
  // Anything else in the Groceries category counts as groceries, under its own name.
  if (category === 'Groceries') return { kind: 'grocery', store: tidy(d) }
  return null
}

/** "COUNTDOWN BAYFAIR 4021 TAURANGA" → "Countdown Bayfair" (for stores Fennec doesn't know). */
function tidy(d: string) {
  // Two real words, keeping an & between them ("K & S DAIRY" → "K & S", not "K &").
  const all = d.replace(/[^A-Za-z&' ]+/g, ' ').replace(/\s*&\s*/g, ' & ').trim().split(/\s+/).filter(w => w !== "'")
  const words: string[] = []
  for (const w of all) {
    if (w === '&') { if (words.length) words.push(w); continue }
    if (words.filter(x => x !== '&').length === 2) break
    words.push(w)
  }
  while (words[words.length - 1] === '&') words.pop()
  return words.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') || 'Other'
}

export interface Tx { date: string; description: string | null; amount: number; category: string | null }
export interface SpendSummary {
  byKind: Record<SpendKind, { total: number; perMonth: number; stores: { store: string; total: number; count: number }[]; months: Record<string, number> }>
  /** Home, electronics and outdoor shops, not counted in byKind. */
  shops: { store: string; category: ShopCategory; total: number }[]
  months: string[]
  days: number
}

/** Clothing and the other shops together, for Deals → Shopping. */
export function shopping(s: SpendSummary) {
  const by = SHOP_CATEGORIES.map(category => ({ category, total: (category === 'clothing' ? s.byKind.clothing.total : 0) + s.shops.filter(x => x.category === category).reduce((t, x) => t + x.total, 0) })).filter(x => x.total > 0)
  const total = by.reduce((t, x) => t + x.total, 0)
  const stores = [...s.byKind.clothing.stores, ...s.shops].map(x => ({ store: x.store, total: x.total })).sort((a, b) => b.total - a.total)
  return { by, total, perMonth: total / s.days * 30.44, stores }
}

/** Spending (money out) by kind and store over the transactions given. */
export function summarise(txs: Tx[], from: string, to: string): SpendSummary {
  const days = Math.max(1, Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1)
  const blank = () => ({ total: 0, perMonth: 0, stores: [] as { store: string; total: number; count: number }[], months: {} as Record<string, number> })
  const byKind: SpendSummary['byKind'] = { grocery: blank(), fuel: blank(), clothing: blank() }
  const stores: Record<SpendKind, Map<string, { total: number; count: number }>> = { grocery: new Map(), fuel: new Map(), clothing: new Map() }
  const months = new Set<string>()
  const shops = new Map<string, SpendSummary['shops'][number]>()
  for (const t of txs) {
    if (t.amount >= 0) continue
    const c = classify(t.description, t.category)
    // A shop filed under Groceries by category stays groceries.
    const shop = c ? undefined : SHOPS.find(s => s.re.test(t.description ?? ''))
    if (shop) { const s = shops.get(shop.name) ?? { store: shop.name, category: shop.category, total: 0 }; s.total -= t.amount; shops.set(shop.name, s) }
    if (!c) continue
    const amt = -t.amount
    const m = t.date.slice(0, 7)
    months.add(m)
    const k = byKind[c.kind]
    k.total += amt
    k.months[m] = (k.months[m] ?? 0) + amt
    const s = stores[c.kind].get(c.store) ?? { total: 0, count: 0 }
    s.total += amt; s.count++
    stores[c.kind].set(c.store, s)
  }
  for (const kind of ['grocery', 'fuel', 'clothing'] as SpendKind[]) {
    byKind[kind].stores = [...stores[kind].entries()].map(([store, v]) => ({ store, ...v })).sort((a, b) => b.total - a.total)
    byKind[kind].perMonth = byKind[kind].total / days * 30.44
  }
  return { byKind, shops: [...shops.values()].sort((a, b) => b.total - a.total), months: [...months].sort(), days }
}
