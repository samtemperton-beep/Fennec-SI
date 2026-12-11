'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { summarise, type SpendSummary, type Tx } from '@/lib/dealSpend'

// The person's grocery, fuel and clothing spending over the last `days` days,
// from their own (household, not business) transactions.

const supabase = createClient()
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' })

export function useDealSpend(days = 180) {
  const [spend, setSpend] = useState<SpendSummary | null>(null)
  useEffect(() => {
    (async () => {
      const from = isoDaysAgo(days), to = isoDaysAgo(0)
      const txs: Tx[] = []
      for (let page = 0; page < 20; page++) {
        const { data, error } = await supabase.from('fin_transactions')
          .select('date, description, amount, category:fin_categories!category_id(name), account:fin_accounts!inner(is_business)')
          .eq('account.is_business', false).gte('date', from).lt('amount', 0)
          .order('date').range(page * 1000, page * 1000 + 999)
        if (error) break
        txs.push(...((data ?? []) as any[]).map(t => ({ date: t.date, description: t.description, amount: Number(t.amount), category: t.category?.name ?? null })))
        if (!data || data.length < 1000) break
      }
      setSpend(summarise(txs, from, to))
    })()
  }, [days])
  return spend
}
