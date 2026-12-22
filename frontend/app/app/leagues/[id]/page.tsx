'use client'
export const dynamic = 'force-dynamic'
import { useParams } from 'next/navigation'
import { LeaguePage } from '@/components/leagues/LeaguePage'

export default function Page() {
  const { id } = useParams<{ id: string }>()
  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <LeaguePage key={id} id={id} />
    </div>
  )
}
