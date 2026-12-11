import { redirect } from 'next/navigation'

// Competitions moved to the Deals section. Kept so old links and notifications still land.
export default function CompetitionsMoved() {
  redirect('/app/deals/competitions')
}
