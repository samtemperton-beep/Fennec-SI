'use client'
export const dynamic = 'force-dynamic'
import { Suspense } from 'react'
import { LeaguesPage } from '@/components/leagues/LeaguesPage'

export default function Page() {
  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <Suspense><LeaguesPage /></Suspense>
    </div>
  )
}
