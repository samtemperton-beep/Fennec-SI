'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { IconSearch, IconExternalLink, IconBookmark, IconCheck, IconEyeOff, IconX, IconMapPin, IconShare } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { STORE_NAMES, SHOP_NAMES, SHOP_CATEGORIES, SHOP_LABEL, shopping, type ShopCategory } from '@/lib/dealSpend'
import { useDealSpend } from './useDealSpend'
import { usePrices, FuelBenchmark, FoodBenchmark, FuelReports, NearbySupermarkets, NearbyStations } from './PriceBenchmarks'
import { ProductSearch } from './ProductSearch'
import { ShareDealForm, type SharePrefill } from './CommunityDeals'
import { saleOn } from '@/lib/saleDays'
import { AddressInput } from '@/components/shared/AddressInput'
import { H2, SUB, LABEL, BTN, PRIMARY, inp, nzd, niceDate, nzDay, todayNZ, logSaving, isOld, percentOff } from './shared'

// Deals → Groceries, Fuel and Shopping (deals_local_migration.sql). Shopping began
// as Clothing and is still stored as 'clothing'; deals_shopping_migration.sql
// added home, electronics and outdoor gear. What to
// look for, your own spending there (from your transactions, in the browser),
// and what the weekly search found, with Save, Used it (logs an estimated
// saving) and Hide.

const supabase = createClient()
type Kind = 'grocery' | 'fuel' | 'clothing'

interface Prefs {
  area: string | null; grocery_stores: string[]; staples: string[]; fuel_type: '91' | '95' | '98' | 'diesel'; fuel_brands: string[]
  clothing_stores: string[]; clothing_brands: string[]; clothing_for: string | null; shop_categories: ShopCategory[]
  grocery_active: boolean; fuel_active: boolean; clothing_active: boolean
  last_grocery_at: string | null; last_fuel_at: string | null; last_clothing_at: string | null
  grocery_compare: { compare: { store: string; basket_estimate: number | null; items_found: number; note: string | null }[]; tip: string | null } | null
  fuel_summary: { area_average: number | null; discounts: { program: string; offer: string | null; where: string | null; note: string | null }[]; tip: string | null } | null
  clothing_upcoming: { name: string; date: string | null; note: string | null }[] | null
}
interface Deal {
  id: string; kind: Kind; title: string; store: string | null; location: string | null; item: string | null
  price: number | null; was_price: number | null; unit: string | null; discount: string | null; valid_until: string | null
  url: string | null; note: string | null; status: 'new' | 'saved' | 'used' | 'hidden'; found_at: string; category?: ShopCategory | null
}
const EMPTY: Prefs = {
  area: null, grocery_stores: [], staples: [], fuel_type: '91', fuel_brands: [], clothing_stores: [], clothing_brands: [], clothing_for: null, shop_categories: [...SHOP_CATEGORIES],
  grocery_active: true, fuel_active: true, clothing_active: true, last_grocery_at: null, last_fuel_at: null, last_clothing_at: null,
  grocery_compare: null, fuel_summary: null, clothing_upcoming: null,
}
const STAPLE_IDEAS = ['Milk', 'Bread', 'Eggs', 'Butter', 'Cheese', 'Chicken', 'Mince', 'Bananas', 'Apples', 'Potatoes', 'Onions', 'Rice', 'Pasta', 'Coffee', 'Toilet paper', 'Nappies', 'Yoghurt', 'Cereal', 'Laundry powder', 'Dog food']
const COPY: Record<Kind, { title: string; intro: string; empty: string }> = {
  grocery: { title: 'Groceries', intro: 'Each week Fennec checks the specials at your supermarkets for the things you buy, and which of your stores is cheapest for your list.', empty: 'Choose your supermarkets and add your usual items, then search.' },
  fuel: { title: 'Fuel', intro: 'Twice a week Fennec looks for the cheapest fuel near you and the discounts that apply. Prices change daily, so check before you drive across town.', empty: 'Add your town or suburb, then search.' },
  clothing: { title: 'Shopping', intro: 'Each week Fennec finds sales on now for clothing, home, electronics and outdoor gear at the stores and brands you like, and the big sales coming up.', empty: 'Add a few stores or brands you like, then search.' },
}

/** Savings and shared deals only have clothing as a kind; other shopping is 'other'. */
const kindOf = (d: Deal) => (d.kind === 'clothing' && d.category !== 'clothing' && (d.category || d.item) ? 'other' : d.kind)

const chip = (on: boolean): React.CSSProperties => ({ fontSize: 12, padding: '4px 10px', borderRadius: 999, cursor: 'pointer', border: on ? '1px solid var(--primary)' : '1px solid var(--border)', background: on ? 'var(--primary-light)' : 'transparent', color: on ? 'var(--primary)' : 'var(--text)' })

export function LocalDealsPage({ kind }: { kind: Kind }) {
  const [p, setP] = useState<Prefs>(EMPTY)
  const [deals, setDeals] = useState<Deal[]>([])
  const [loading, setLoading] = useState(true)
  const [missing, setMissing] = useState(false)
  const [editing, setEditing] = useState(false)
  const [searching, setSearching] = useState(false)
  const [using, setUsing] = useState<Deal | null>(null)
  const [sharing, setSharing] = useState<SharePrefill | null>(null)
  const [saved, setSaved] = useState('')
  const [word, setWord] = useState('')
  const [only, setOnly] = useState<ShopCategory | null>(null)
  const spend = useDealSpend(90)
  const { prices, reload: reloadPrices } = usePrices()

  async function load() {
    const [a, b, c] = await Promise.all([
      supabase.from('local_deal_prefs').select('*').maybeSingle(),
      supabase.from('local_deals').select('*').eq('kind', kind).neq('status', 'hidden').order('price', { ascending: true, nullsFirst: false }).limit(200),
      supabase.from('competition_prefs').select('region').maybeSingle(),
    ])
    if (a.error || b.error) { if (/local_deal/.test((a.error ?? b.error)!.message)) setMissing(true); else toast.error((a.error ?? b.error)!.message); setLoading(false); return }
    if (a.data) setP({ ...EMPTY, ...a.data })
    else { setP({ ...EMPTY, area: (c.data as any)?.region ?? null }); setEditing(true) }
    setDeals((b.data ?? []) as Deal[])
    setLoading(false)
  }
  useEffect(() => { load() }, [kind]) // eslint-disable-line react-hooks/exhaustive-deps

  // Stores you already spend at, most first, offered as quick picks.
  const shop = spend && kind === 'clothing' ? shopping(spend) : null
  const mine = (shop ?? spend?.byKind[kind])?.stores.map(s => s.store) ?? []
  useEffect(() => {
    if (!editing || !spend) return
    if (kind === 'grocery' && !p.grocery_stores.length) setP(x => ({ ...x, grocery_stores: mine.filter(s => STORE_NAMES('grocery').includes(s)).slice(0, 3) }))
    if (kind === 'fuel' && !p.fuel_brands.length) setP(x => ({ ...x, fuel_brands: mine.filter(s => STORE_NAMES('fuel').includes(s)).slice(0, 3) }))
    if (kind === 'clothing' && !p.clothing_stores.length) setP(x => ({ ...x, clothing_stores: mine.slice(0, 5) }))
  }, [editing, spend]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save(): Promise<boolean> {
    if (kind === 'clothing' && !p.shop_categories.length) { toast.error('Choose at least one thing to look for sales on'); return false }
    const { data: { user } } = await supabase.auth.getUser()
    const row = {
      user_id: user?.id, area: p.area?.trim().slice(0, 80) || null,
      grocery_stores: p.grocery_stores.slice(0, 8), staples: p.staples.slice(0, 40), fuel_type: p.fuel_type, fuel_brands: p.fuel_brands.slice(0, 10),
      clothing_stores: p.clothing_stores.slice(0, 30), clothing_brands: p.clothing_brands.slice(0, 30), clothing_for: p.clothing_for?.trim().slice(0, 80) || null, shop_categories: p.shop_categories,
      [`${kind}_active`]: (p as any)[`${kind}_active`], updated_at: new Date().toISOString(),
    }
    const { error } = await supabase.from('local_deal_prefs').upsert(row, { onConflict: 'user_id' })
    if (error) { toast.error(error.message); return false }
    setEditing(false); reloadPrices(); return true
  }

  async function search() {
    if (editing && !(await save())) return
    setSearching(true)
    try {
      const r = await api.searchLocalDeals(kind)
      toast.success(r.found ? `Found ${r.found}` : 'Nothing found this time. Try again later in the week.')
      await load()
    } catch (e: any) { toast.error(e.message) }
    setSearching(false)
  }

  async function setStatus(d: Deal, status: Deal['status']) {
    const { error } = await supabase.from('local_deals').update({ status }).eq('id', d.id)
    if (error) return toast.error(error.message)
    setDeals(ds => status === 'hidden' ? ds.filter(x => x.id !== d.id) : ds.map(x => x.id === d.id ? { ...x, status } : x))
  }

  async function clearProduct(item: string) {
    const ids = deals.filter(d => d.item?.toLowerCase() === item.toLowerCase() && d.status === 'new').map(d => d.id)
    const { error } = await supabase.from('local_deals').delete().in('id', ids)
    if (error) return toast.error(error.message)
    setDeals(ds => ds.filter(d => !ids.includes(d.id)))
  }

  function startUsing(d: Deal) {
    // A first guess at the saving: the price drop, or for fuel the gap to the area's typical price on a 40 L fill.
    const guess = kind === 'fuel'
      ? (p.fuel_summary?.area_average && d.price ? Math.max(0, (p.fuel_summary.area_average - d.price) * 40) : 0)
      : (d.was_price && d.price ? Math.max(0, d.was_price - d.price) : 0)
    setSaved(guess ? guess.toFixed(2) : ''); setUsing(d)
  }
  async function confirmUsed() {
    if (!using) return
    if (await logSaving(kindOf(using), Number(saved), `${using.title}${using.store ? ` at ${using.store}` : ''}`, true, using.id)) {
      await setStatus(using, 'used'); setUsing(null)
    }
  }

  // Share something the search found with Fennec users nearby.
  const shareFound = (d: Deal) => setSharing({
    kind: kindOf(d), title: d.title, store: [d.store, d.location].filter(Boolean).join(' ').slice(0, 60) || '',
    price: d.price, was_price: d.was_price, unit: d.unit, url: d.url, expires_on: d.valid_until, local_deal_id: d.id,
  })

  const listKey = kind === 'grocery' ? 'staples' : kind === 'clothing' ? 'clothing_brands' : null
  const addWord = (k: 'staples' | 'clothing_brands' | 'clothing_stores', raw: string) => {
    const words = raw.split(',').map(s => s.trim().slice(0, 40)).filter(Boolean)
    setP(x => ({ ...x, [k]: [...new Set([...(x as any)[k], ...words])].slice(0, k === 'staples' ? 40 : 30) }))
  }
  const toggle = (k: 'grocery_stores' | 'fuel_brands' | 'clothing_stores', v: string) =>
    setP(x => ({ ...x, [k]: (x as any)[k].includes(v) ? (x as any)[k].filter((s: string) => s !== v) : [...(x as any)[k], v] }))

  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><LoadingSpinner size={28} /></div>
  if (missing) return (
    <div style={{ padding: 28 }}>
      <div className="card" style={{ padding: 20 }}><p style={H2}>One database update needed</p><p style={{ ...SUB, marginTop: 6 }}>Run deals_local_migration.sql in the Supabase SQL Editor, then reload.</p></div>
    </div>
  )

  const last = (p as any)[`last_${kind}_at`] as string | null
  const today = todayNZ()
  const current = deals.filter(d => !d.valid_until || d.valid_until >= today || d.status === 'used')
  // Shopping deals with an item came from Find a product, and are shown there.
  const live = kind === 'clothing' ? current.filter(d => !d.item) : current
  // Clothing: the biggest discounts first (many sales have no single price). Old finds go last.
  const mineDeals = kind === 'grocery' ? live.filter(d => d.item) : [...live].sort((a, b) => Number(isOld(a)) - Number(isOld(b)) || (kind === 'clothing' ? (percentOff(b) ?? 0) - (percentOff(a) ?? 0) : 0))
  const upcoming = (p.clothing_upcoming ?? []).filter(u => !u.date || u.date > today)
  const sale = kind === 'clothing' ? saleOn(today) : null
  const beforeSale = !!sale && !!last && last < new Date(`${sale.starts}T00:00:00+13:00`).toISOString()
  // Only stores with the same number of items priced can be compared on the total.
  const priced = (p.grocery_compare?.compare ?? []).filter(c => c.basket_estimate !== null)
  const most = Math.max(0, ...priced.map(c => c.items_found))
  const comparable = priced.filter(c => c.items_found === most).sort((a, b) => a.basket_estimate! - b.basket_estimate!)
  const rest = (p.grocery_compare?.compare ?? []).filter(c => !comparable.includes(c)).sort((a, b) => b.items_found - a.items_found)
  const others = kind === 'grocery' ? live.filter(d => !d.item) : []
  // Chosen stores always show, so ones typed in by hand can be taken off again.
  const names = kind === 'clothing' ? SHOP_NAMES(p.shop_categories) : STORE_NAMES(kind)
  const storeChoices = [...new Set([...mine.filter(s => names.includes(s)), ...names, ...(kind === 'clothing' ? p.clothing_stores : [])])]
  const counts = SHOP_CATEGORIES.map(c => ({ c, n: live.filter(d => d.category === c).length })).filter(x => x.n > 0)
  const showing = kind === 'clothing' && only && counts.some(x => x.c === only) ? mineDeals.filter(d => d.category === only) : mineDeals
  const storeKey = kind === 'grocery' ? 'grocery_stores' : kind === 'fuel' ? 'fuel_brands' : 'clothing_stores'
  const stat = shop ?? spend?.byKind[kind]

  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24 }}>{COPY[kind].title}</h1>
          <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: 4, maxWidth: 620 }}>{COPY[kind].intro}</p>
        </div>
        <button onClick={search} disabled={searching} style={{ ...PRIMARY, padding: '9px 16px', fontSize: 13 }}>
          {searching ? <><LoadingSpinner size={13} /> Searching… ({kind === 'clothing' ? 'can take two minutes' : 'up to a minute'})</> : <><IconSearch size={14} /> {kind === 'clothing' ? 'Search sales now' : 'Search now'}</>}
        </button>
      </div>

      {/* Your own spending here */}
      {stat && stat.total > 0 && (
        <div className="card" style={{ padding: 16, marginBottom: 20, display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'center' }}>
          <div><p style={{ ...LABEL, fontSize: 10 }}>You spend about</p><p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 20 }}>{nzd(stat.perMonth)}<span style={{ fontSize: 12, color: 'var(--text2)' }}> a month</span></p></div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <p style={{ ...LABEL, fontSize: 10 }}>Where (last 90 days)</p>
            <p style={{ fontSize: 13 }}>{stat.stores.slice(0, 5).map(s => `${s.store} ${nzd(s.total)}`).join(' · ')}</p>
            {shop && shop.by.length > 1 && <p style={SUB}>{shop.by.map(x => `${SHOP_LABEL[x.category]} ${nzd(x.total)}`).join(' · ')}</p>}
          </div>
        </div>
      )}

      {kind === 'clothing' && (
        <ProductSearch found={current.filter(d => d.item)} onDone={load} onClear={clearProduct}
          grid={ds => <DealGrid deals={ds} kind={kind} onStatus={setStatus} onUse={startUsing} onShare={shareFound} />} />
      )}

      {/* What to look for */}
      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <p style={H2}>{kind === 'clothing' ? 'Weekly sales search' : 'What to look for'}</p>
          {!editing && <button onClick={() => setEditing(true)} style={BTN}>Edit</button>}
        </div>
        {!editing ? (
          <p style={{ ...SUB, marginTop: 8 }}>
            {[p.area ? <span key="a"><IconMapPin size={11} style={{ verticalAlign: -1 }} /> {p.area}</span> : 'No area set',
              ((p as any)[storeKey] as string[]).length ? ((p as any)[storeKey] as string[]).join(', ') : null,
              kind === 'grocery' && p.staples.length ? `${p.staples.length} usual items` : null,
              kind === 'fuel' ? (p.fuel_type === 'diesel' ? 'Diesel' : `${p.fuel_type} petrol`) : null,
              kind === 'clothing' ? p.shop_categories.map(c => SHOP_LABEL[c]).join(', ') : null,
              kind === 'clothing' && p.clothing_brands.length ? `Brands: ${p.clothing_brands.join(', ')}` : null,
              kind === 'clothing' && p.clothing_for && p.shop_categories.includes('clothing') ? `Clothes for ${p.clothing_for}` : null,
              (p as any)[`${kind}_active`] ? (kind === 'fuel' ? 'Searched twice a week' : 'Searched weekly') : 'Background search off',
            ].filter(Boolean).reduce<React.ReactNode[]>((acc, x, i) => (i ? [...acc, ' · ', x] : [x]), [])}
          </p>
        ) : (
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, maxWidth: 360 }}><span style={LABEL}>Your town or suburb</span>
              <AddressInput kind="suburb" value={p.area ?? ''} maxLength={80} onChange={v => setP(x => ({ ...x, area: v }))} onPick={a => setP(x => ({ ...x, area: a.full.slice(0, 80) }))} placeholder="e.g. Mount Maunganui, Tauranga" style={inp} /></label>

            {kind === 'clothing' && (
              <div>
                <span style={LABEL}>Look for sales on</span>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
                  {SHOP_CATEGORIES.map(c => {
                    const on = p.shop_categories.includes(c)
                    return <button key={c} type="button" aria-pressed={on} onClick={() => setP(x => ({ ...x, shop_categories: SHOP_CATEGORIES.filter(k => (k === c ? !on : x.shop_categories.includes(k))) }))} style={chip(on)}>{SHOP_LABEL[c]}</button>
                  })}
                </div>
              </div>
            )}

            <div>
              <span style={LABEL}>{kind === 'grocery' ? 'Your supermarkets' : kind === 'fuel' ? 'Where you usually fill up' : 'Stores you like'}</span>
              {mine.length > 0 && <p style={{ ...SUB, fontSize: 11 }}>Bold ones are where you’ve spent in the last 90 days.</p>}
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
                {storeChoices.map(s => {
                  const on = ((p as any)[storeKey] as string[]).includes(s)
                  return <button key={s} type="button" onClick={() => toggle(storeKey as any, s)}
                    style={{ ...chip(on), fontWeight: mine.includes(s) ? 700 : 400 }}>{s}</button>
                })}
              </div>
              {kind === 'clothing' && (
                <input placeholder="Another store, then Enter" style={{ ...inp, marginTop: 6, maxWidth: 360 }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addWord('clothing_stores', (e.target as HTMLInputElement).value); (e.target as HTMLInputElement).value = '' } }} />
              )}
            </div>

            {kind === 'fuel' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, maxWidth: 200 }}><span style={LABEL}>Fuel</span>
                <select value={p.fuel_type} onChange={e => setP(x => ({ ...x, fuel_type: e.target.value as Prefs['fuel_type'] }))} style={inp}>
                  <option value="91">91 petrol</option><option value="95">95 petrol</option><option value="98">98 petrol</option><option value="diesel">Diesel</option>
                </select></label>
            )}

            {listKey && (
              <div>
                <span style={LABEL}>{kind === 'grocery' ? 'Things you usually buy' : 'Brands you like'}</span>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
                  {((p as any)[listKey] as string[]).map(w => (
                    <span key={w} style={{ fontSize: 12, padding: '3px 9px', borderRadius: 999, background: 'var(--primary-light)', color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {w}<button type="button" onClick={() => setP(x => ({ ...x, [listKey]: (x as any)[listKey].filter((y: string) => y !== w) }))} aria-label={`Remove ${w}`} style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, display: 'inline-flex' }}><IconX size={11} /></button>
                    </span>
                  ))}
                </div>
                <input value={word} onChange={e => setWord(e.target.value)} placeholder={kind === 'grocery' ? 'Type and press Enter, e.g. Anchor milk 2L, free-range eggs' : 'e.g. Nike, Samsung, Weber'}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addWord(listKey as any, word); setWord('') } }} style={{ ...inp, marginTop: 6 }} />
                {kind === 'grocery' && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
                    {STAPLE_IDEAS.filter(i => !p.staples.includes(i)).map(i => (
                      <button key={i} type="button" onClick={() => addWord('staples', i)} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 999, border: '1px dashed var(--border)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' }}>+ {i}</button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {kind === 'clothing' && p.shop_categories.includes('clothing') && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5, maxWidth: 360 }}><span style={LABEL}>Clothes for (optional)</span>
                <input value={p.clothing_for ?? ''} maxLength={80} onChange={e => setP(x => ({ ...x, clothing_for: e.target.value }))} placeholder="e.g. men’s, kids 6–10" style={inp} /></label>
            )}

            <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={(p as any)[`${kind}_active`]} onChange={e => setP(x => ({ ...x, [`${kind}_active`]: e.target.checked }))} />
              {kind === 'fuel' ? 'Search twice a week' : 'Search every week'}
            </label>
            <p style={{ ...SUB, fontSize: 11 }}>Only your area, the stores you pick{kind === 'grocery' ? ' and your list' : kind === 'clothing' ? ' and brands' : ''} are searched for. Your spending stays in Fennec.</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={async () => { if (await save()) toast.success('Saved') }} style={PRIMARY}>Save</button>
              <button onClick={search} disabled={searching} style={BTN}>Save and search now</button>
              <button onClick={() => { setEditing(false); load() }} style={BTN}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {/* The search's summary */}
      {kind === 'fuel' && <FuelBenchmark prices={prices} fuelType={p.fuel_type} />}
      {kind === 'fuel' && <NearbyStations prices={prices} />}
      {kind === 'fuel' && p.area && <FuelReports prices={prices} fuelType={p.fuel_type} areaAverage={p.fuel_summary?.area_average ?? null} onChange={reloadPrices} />}
      {kind === 'grocery' && <NearbySupermarkets prices={prices} />}
      {kind === 'grocery' && <FoodBenchmark prices={prices} staples={p.staples} />}

      {kind === 'grocery' && p.grocery_compare?.compare?.length ? (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <p style={H2}>{comparable.length > 1 ? 'Cheapest for your list this week' : 'What your list costs this week'}</p>
          {p.grocery_compare.tip && <p style={{ ...SUB, marginTop: 4 }}>{p.grocery_compare.tip}</p>}
          <div style={{ marginTop: 10 }}>
            {[...comparable, ...rest].map((c, i) => (
              <div key={c.store} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: i ? '1px solid var(--border)' : 'none', fontSize: 13, alignItems: 'baseline' }}>
                <span style={{ width: 130, fontWeight: i === 0 && comparable.length > 1 ? 700 : 400 }}>{c.store}</span>
                <span style={{ fontFamily: 'DM Mono, monospace', width: 90 }}>{c.basket_estimate !== null ? nzd(c.basket_estimate, true) : '–'}</span>
                <span style={{ ...SUB, flex: 1 }}>{c.items_found} item{c.items_found === 1 ? '' : 's'} priced{comparable.length && !comparable.includes(c) ? ', so the total can’t be compared' : ''}{c.note ? ` · ${c.note}` : ''}</span>
              </div>
            ))}
          </div>
          <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>An estimate from the prices the search could find; not every item is priced at every store.</p>
        </div>
      ) : null}
      {kind === 'fuel' && p.fuel_summary && (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <p style={H2}>Fuel discounts{p.fuel_summary.area_average ? <span style={{ ...SUB, fontWeight: 400 }}> · typical price near you {nzd(p.fuel_summary.area_average, true)}/L</span> : null}</p>
          {p.fuel_summary.tip && <p style={{ ...SUB, marginTop: 4 }}>{p.fuel_summary.tip}</p>}
          {p.fuel_summary.discounts.map((d, i) => (
            <p key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--border)', marginTop: i ? 0 : 8 }}>
              <b>{d.program}</b>{d.offer ? ` · ${d.offer}` : ''}{d.where ? ` · ${d.where}` : ''}{d.note ? <span style={SUB}> · {d.note}</span> : null}
            </p>
          ))}
          <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>For live prices reported by drivers, the Gaspy app is the most up to date.</p>
        </div>
      )}
      {sale && (
        <div className="card" style={{ padding: 16, marginBottom: 20, borderLeft: '3px solid var(--primary)' }}>
          <p style={H2}>{sale.name} sales are on</p>
          <p style={{ ...SUB, marginTop: 4 }}>{beforeSale ? 'The results below are from before the sales began. Press Search sales now to see what’s on.' : 'A sale only saves you money on something you were going to buy anyway.'}</p>
        </div>
      )}
      {kind === 'clothing' && upcoming.length ? (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <p style={H2}>Sales coming up</p>
          {upcoming.map((u, i) => (
            <p key={i} style={{ fontSize: 13, padding: '6px 0', borderTop: i ? '1px solid var(--border)' : 'none', marginTop: i ? 0 : 8 }}>
              <b>{u.name}</b>{u.date ? ` · ${niceDate(u.date)}` : ''}{u.note ? <span style={SUB}> · {u.note}</span> : null}
            </p>
          ))}
        </div>
      ) : null}

      {/* What was found */}
      {live.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <p style={{ color: 'var(--text2)', fontSize: 14 }}>{last ? 'Nothing current right now. Fennec searches again soon, or search now.' : kind === 'fuel' && p.area ? 'No search yet. Fennec searches twice a week, or press Search now.' : COPY[kind].empty}</p>
        </div>
      ) : (
        <>
          {kind === 'grocery' && <p style={{ ...H2, marginBottom: 10 }}>Specials on things you buy ({mineDeals.length})</p>}
          {kind === 'clothing' && counts.length > 1 && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 12 }}>
              <button aria-pressed={showing === mineDeals} onClick={() => setOnly(null)} style={chip(showing === mineDeals)}>All ({mineDeals.length})</button>
              {counts.map(({ c, n }) => <button key={c} aria-pressed={showing !== mineDeals && only === c} onClick={() => setOnly(c)} style={chip(showing !== mineDeals && only === c)}>{SHOP_LABEL[c]} ({n})</button>)}
            </div>
          )}
          <DealGrid deals={showing} kind={kind} onStatus={setStatus} onUse={startUsing} onShare={shareFound} />
          {others.length > 0 && <><p style={{ ...H2, margin: '20px 0 10px' }}>Other good specials ({others.length})</p><DealGrid deals={others} kind={kind} onStatus={setStatus} onUse={startUsing} onShare={shareFound} /></>}
        </>
      )}
      {kind === 'clothing' && <p style={{ ...SUB, marginTop: 14 }}>Saving for something big, like a new fridge? <Link href="/app/finance/deals" style={{ color: 'var(--primary)', fontWeight: 600 }}>Add it to Big buys</Link> and Fennec will track its price.</p>}
      {last && <p style={{ ...SUB, fontSize: 11, marginTop: 14 }}>Last searched {new Date(last).toLocaleString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}. Found on the web; prices can differ by store and change, so check before you buy.</p>}

      {sharing && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16 }} onClick={() => setSharing(null)}>
          <div className="card" style={{ padding: 20, maxWidth: 560, width: '100%', maxHeight: '90vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <p style={{ ...H2, marginBottom: 4 }}>Share with Fennec users near you</p>
            <p style={{ ...SUB, marginBottom: 12 }}>Check the details first: search results can be out of date.</p>
            <ShareDealForm prefill={sharing} onDone={() => setSharing(null)} onCancel={() => setSharing(null)} />
          </div>
        </div>
      )}
      {using && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16 }} onClick={() => setUsing(null)}>
          <div className="card" style={{ padding: 20, maxWidth: 400, width: '100%' }} onClick={e => e.stopPropagation()}>
            <p style={H2}>Nice! How much did it save you?</p>
            <p style={{ ...SUB, marginTop: 4 }}>{using.title}{using.store ? ` at ${using.store}` : ''}. {kind === 'fuel' ? 'The guess is the gap to the typical price on a 40 L fill.' : 'The guess is the price drop.'} Change it if you know better.</p>
            <input type="number" min="0" step="0.01" value={saved} onChange={e => setSaved(e.target.value)} placeholder="$" style={{ ...inp, marginTop: 10 }} autoFocus />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button onClick={confirmUsed} style={PRIMARY}>Add to my savings</button>
              <button onClick={() => setUsing(null)} style={BTN}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DealGrid({ deals, kind, onStatus, onUse, onShare }: { deals: Deal[]; kind: Kind; onStatus: (d: Deal, s: Deal['status']) => void; onUse: (d: Deal) => void; onShare: (d: Deal) => void }) {
  if (!deals.length) return <p style={SUB}>None this week.</p>
  return (
    <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 12 }}>
      {deals.map(d => (
        <div key={d.id} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 6, opacity: d.status === 'used' ? 0.7 : 1 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <p style={{ fontWeight: 700, fontSize: 13 }}>{d.title}</p>
              <p style={{ ...SUB, fontSize: 11 }}>{[d.store, d.location, d.category && !d.item ? SHOP_LABEL[d.category] : null].filter(Boolean).join(' · ')}{d.item && kind === 'grocery' ? ` · for “${d.item}”` : ''}</p>
            </div>
            {d.price !== null && (
              <div style={{ textAlign: 'right' }}>
                <p style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, fontSize: 15 }}>{kind === 'fuel' ? `$${d.price.toFixed(3)}` : nzd(d.price, true)}</p>
                <p style={{ ...SUB, fontSize: 10 }}>{d.unit ?? ''}{d.was_price ? <> · <s>{nzd(d.was_price, true)}</s></> : null}</p>
              </div>
            )}
          </div>
          {(d.discount || d.note || d.valid_until || percentOff(d) || isOld(d)) && (
            <p style={{ ...SUB, fontSize: 11 }}>{[d.discount ?? (percentOff(d) ? `${percentOff(d)}% off` : null), d.note, d.valid_until ? `until ${niceDate(d.valid_until)}` : null, isOld(d) ? `seen ${niceDate(nzDay(d.found_at))}, may have ended` : null].filter(Boolean).join(' · ')}</p>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {d.url && <a href={d.url} target="_blank" rel="noopener noreferrer nofollow" style={{ ...BTN, textDecoration: 'none' }}>Open <IconExternalLink size={12} /></a>}
            {d.status === 'used' ? <span style={{ ...SUB, fontWeight: 700, color: 'var(--green)', alignSelf: 'center' }}>Used ✓</span> : <>
              {d.status !== 'saved' && <button onClick={() => onStatus(d, 'saved')} style={BTN}><IconBookmark size={12} /> Save</button>}
              <button onClick={() => onUse(d)} style={BTN}><IconCheck size={12} /> Used it</button>
              <button onClick={() => onShare(d)} style={BTN}><IconShare size={12} /> Share</button>
              <button onClick={() => onStatus(d, 'hidden')} style={{ ...BTN, color: 'var(--text2)' }}><IconEyeOff size={12} /> Hide</button>
            </>}
          </div>
        </div>
      ))}
    </div>
  )
}
