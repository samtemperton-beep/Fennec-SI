// Matches someone's grocery list to Stats NZ items ("milk" → "Milk - standard
// homogenised, 2 litres"). A server copy of matchItem in
// frontend/components/deals/PriceBenchmarks.tsx; keep the two in step.

interface Item { name: string; price: number; year_ago: number | null; usual?: number | null }

// Things people list that Stats NZ prices under another name, or doesn't price at all.
const ALIAS: Record<string, string | null> = {
  mince: 'beef - mince', 'beef mince': 'beef - mince', chicken: 'chicken breast', steak: 'beef steak - blade', cereal: 'breakfast biscuits', weetbix: 'breakfast biscuits',
  pasta: null, 'toilet paper': null, nappies: null, 'laundry powder': null, 'dog food': null, 'cat food': null, detergent: null,
}

/** The Stats NZ item that best fits something on someone's list ("milk" → "Milk - standard homogenised, 2 litres"), or null. */
export function matchItem(staple: string, items: Item[]) {
  const key = staple.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (key in ALIAS) { const a = ALIAS[key]; return a ? items.find(i => i.name.toLowerCase().startsWith(a)) ?? null : null }
  const words = key.split(' ').filter(w => w.length >= 3)
  if (!words.length) return null
  let best: { item: Item; score: number } | null = null
  for (const item of items) {
    const name = item.name.toLowerCase()
    if (/takeaway|hot |each$|poured|sauce|bars?,|powder/.test(name)) continue // prepared food and look-alikes
    const head = name.split(/[,-]/)[0].trim()
    let score = 0, inHead = false
    for (const w of words) {
      const stem = w.replace(/(es|s)$/, '')
      if (head === stem || head === w) { score += 4; inHead = true }
      else if (head.startsWith(stem)) { score += 3; inHead = true }
      else if (new RegExp(`\\b${stem}`).test(head)) { score += 2; inHead = true }
      else if (new RegExp(`\\b${stem}`).test(name)) score += 1
    }
    if (!inHead) continue // the item must be the thing itself, not something with it in
    if (/standard|white|dozen|regular|mild/.test(name)) score += 0.5 // the everyday version
    if (!best || score > best.score) best = { item, score }
  }
  return best?.item ?? null
}

/** Cheaper or dearer than its average over the 12 months before (8% either way), or null. Same rule as the page. */
export function priceSignal(item: Item): 'cheaper' | 'dearer' | null {
  if (!item.usual) return null
  if (item.price <= item.usual * 0.92) return 'cheaper'
  if (item.price >= item.usual * 1.08) return 'dearer'
  return null
}
