import { redirect } from 'next/navigation'

// Clothing became Shopping; older notifications still link here.
export default function Page() {
  redirect('/app/deals/shopping')
}
