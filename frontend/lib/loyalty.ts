// Deals → Loyalty: well-known NZ programmes and the stores they cover, so
// Fennec can suggest ones that fit where someone already spends. Programmes
// change often (Clubcard becoming Club+, AA Smartfuel ending), so each one says
// to check its current terms. Checked December 2026.

export const LOYALTY_CHECKED = 'December 2026'

export interface Programme {
  name: string
  /** Store names from lib/spending.ts that it covers. */
  stores: string[]
  what: string
  url: string
}

export const PROGRAMMES: Programme[] = [
  { name: 'Woolworths Everyday Rewards', stores: ['Woolworths', 'bp'], what: 'Points on Woolworths shopping that turn into vouchers, and fuel discounts at bp (6c/L, more on discount days).', url: 'https://www.everyday-rewards.co.nz/' },
  { name: 'New World Club+', stores: ['New World'], what: "Foodstuffs' member programme replacing Clubcard: member prices and rewards. Clubcard's fuel discount at Z and Caltex is being dropped.", url: 'https://www.newworld.co.nz/' },
  { name: "Pak'nSave Club+", stores: ["Pak'nSave"], what: "Check whether Foodstuffs' Club+ member pricing applies at your Pak'nSave.", url: 'https://www.paknsave.co.nz/' },
  { name: 'Z app', stores: ['Z', 'Caltex'], what: 'Check the Z app for current fuel offers and partner discounts.', url: 'https://www.z.co.nz/' },
  { name: 'Mobil Smiles', stores: ['Mobil'], what: 'Points on fuel and shop purchases at Mobil.', url: 'https://www.mobil.co.nz/' },
  { name: 'Farmers Club', stores: ['Farmers'], what: 'Member offers and points at Farmers.', url: 'https://www.farmers.co.nz/' },
  { name: 'Kathmandu Summit Club', stores: ['Kathmandu'], what: 'Member rewards and sale access at Kathmandu.', url: 'https://www.kathmandu.co.nz/' },
  { name: 'Rebel Sport Rebel Active', stores: ['Rebel Sport'], what: 'Member points and offers at Rebel Sport.', url: 'https://www.rebelsport.co.nz/' },
  { name: 'Airpoints', stores: [], what: 'Air New Zealand points, earned at many partners and with some credit cards.', url: 'https://www.airnewzealand.co.nz/airpoints' },
  { name: 'AA Membership', stores: [], what: 'Roadside help plus member discounts at partners.', url: 'https://www.aa.co.nz/' },
]

/** Programmes that cover stores the person spends at but isn't in yet, biggest spend first. */
export function suggestions(spendByStore: Map<string, number>, joined: string[]) {
  const have = new Set(joined.map(j => j.toLowerCase()))
  return PROGRAMMES
    .filter(p => !have.has(p.name.toLowerCase()) && p.stores.some(s => spendByStore.has(s)))
    .map(p => ({ ...p, spend: p.stores.reduce((s, st) => s + (spendByStore.get(st) ?? 0), 0) }))
    .sort((a, b) => b.spend - a.spend)
}
