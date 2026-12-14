'use client'
export const dynamic = 'force-dynamic'
import { Suspense } from 'react'
import { MirrorPortfolios } from '@/components/mirrors/MirrorPortfolios'

export default function Page() {
  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <Suspense><MirrorPortfolios /></Suspense>
    </div>
  )
}
