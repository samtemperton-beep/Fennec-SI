'use client'
export const dynamic = 'force-dynamic'
import { CommunityDeals } from '@/components/deals/CommunityDeals'

export default function Page() {
  return (
    <div style={{ padding: 28, maxWidth: 1000 }}>
      <CommunityDeals />
    </div>
  )
}
