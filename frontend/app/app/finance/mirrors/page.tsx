'use client'
export const dynamic = 'force-dynamic'
import { Suspense } from 'react'
import { MirrorsPage } from '@/components/mirrors/MirrorsPage'

export default function Page() {
  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <Suspense><MirrorsPage /></Suspense>
    </div>
  )
}
