// A friend's league invite, kept through signing up. New people go sign-up →
// email link → onboarding, which loses the page they first opened, so the
// sign-in page notes the invite and onboarding goes back to it.

const KEY = 'fennec-league-invite'
const INVITE = /^\/app\/leagues\?join=[A-Z2-9]{10}$/

/** Notes the invite if that's where they were heading. Returns whether it was one. */
export function keepLeagueInvite(next: string): boolean {
  if (!INVITE.test(next)) return false
  try { localStorage.setItem(KEY, next) } catch { /* private browsing */ }
  return true
}
export function takeLeagueInvite(): string | null {
  try {
    const v = localStorage.getItem(KEY)
    localStorage.removeItem(KEY)
    return v && INVITE.test(v) ? v : null
  } catch { return null }
}
