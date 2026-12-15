import type { SupabaseClient } from '@supabase/supabase-js';
import { runMirrors, type MirrorRow } from './mirrors';
import { runPortfolios, type PortfolioRow } from './mirrorPortfolios';

// Mirrors notifications (Notifications → Preferences → Mirrors):
//
//   daily    a mirror pulls ahead of you in the live race, or you overtake it
//   Monday   one summary: where each race stands and how it moved this week
//
// "Ahead" means by more than LEAD dollars, so a race hovering around level
// doesn't flip back and forth. Where each race stood last time is kept on the
// mirror (last_race_delta, last_week_delta).

const LEAD = 20;
const money = (n: number) => Math.abs(n).toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 0 });
const signed = (n: number) => `${n < 0 ? '−' : '+'}${money(n)}`;
const niceDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const standing = (d: number | null | undefined) => (d == null ? null : d > LEAD ? 'ahead' : d < -LEAD ? 'behind' : 'level');

type Notify = (userId: string, n: { type: string; title: string; body: string; link: string; key: string }) => Promise<boolean>;

/** Users with at least one mirror. */
export async function usersWithMirrors(sb: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await sb.from('mirrors').select('user_id');
  if (error) return new Set(); // before mirrors_migration.sql
  return new Set((data ?? []).map((r: any) => r.user_id as string));
}

/** Daily lead changes, plus the Monday summary. Returns how many notifications were made. */
export async function checkMirrors(sb: SupabaseClient, userId: string, today: string, monday: boolean, notify: Notify, run: typeof runMirrors = runMirrors): Promise<number> {
  const { data, error } = await sb.from('mirrors')
    .select('id, name, levers, started_on, start_holdings, created_at, last_race_delta, last_week_delta')
    .eq('user_id', userId).order('created_at');
  if (error || !data?.length) return 0;
  const rows = data as (MirrorRow & { last_race_delta: number | null; last_week_delta: number | null })[];
  const { results } = await run(sb, userId, rows);

  let made = 0;
  const week: string[] = [];
  for (const m of results) {
    const row = rows.find(r => r.id === m.id)!;
    if (m.race.points.length < 2) continue; // started today
    const now = m.race.delta;
    const was = standing(row.last_race_delta);
    const is = standing(now);
    const since = niceDate(m.started_on);

    if (was && is !== was && is !== 'level') {
      const ok = is === 'ahead'
        ? await notify(userId, {
            type: 'mirror_lead', link: '/app/finance/mirrors', key: `mirror-lead-${m.id}-${today}`,
            title: `“${m.name}” has pulled ahead of you`,
            body: `Your mirror is ${money(now)} ahead since ${since}. See what it’s doing differently on Finance → Mirrors.`,
          })
        : await notify(userId, {
            type: 'mirror_lead', link: '/app/finance/mirrors', key: `mirror-lead-${m.id}-${today}`,
            title: `You’ve overtaken “${m.name}”`,
            body: `You’re now ${money(now)} ahead of this mirror since ${since}.`,
          });
      if (ok) made++;
    }

    const patch: Record<string, number> = { last_race_delta: now };
    if (monday) {
      const moved = row.last_week_delta != null ? now - num(row.last_week_delta) : null;
      week.push(`${m.name}: ${Math.abs(now) <= LEAD ? 'level with you' : `${signed(now)} vs you`}${moved != null && Math.abs(moved) >= 1 ? ` (${signed(moved)} this week)` : ''}`);
      patch.last_week_delta = now;
    }
    await sb.from('mirrors').update(patch).eq('id', m.id).eq('user_id', userId);
  }

  if (monday && week.length) {
    const racing = results.filter(m => m.race.points.length >= 2);
    const ahead = racing.filter(m => m.race.delta > LEAD).length;
    const behind = racing.filter(m => m.race.delta < -LEAD).length;
    const ok = await notify(userId, {
      type: 'mirror_week', link: '/app/finance/mirrors', key: `mirror-week-${today}`,
      title: racing.length === 1 ? (ahead ? `“${racing[0].name}” is ahead of you` : behind ? `You’re ahead of “${racing[0].name}”` : `You and “${racing[0].name}” are level`)
        : ahead ? `${ahead === racing.length && ahead > 1 ? 'All' : ahead} of your mirrors ${ahead === 1 ? 'is' : 'are'} ahead of you`
        : behind === racing.length ? 'You’re ahead of all your mirrors' : behind ? 'No mirror is ahead of you this week' : 'Your mirrors are level with you',
      body: week.join(' · '),
    });
    if (ok) made++;
  }
  return made;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// ── Mirror portfolios (Investing → Mirror portfolios) ────────────────────────
// The race: $10,000 in the portfolio and $10,000 in your shares, both from the
// day it was made. "Ahead" means by more than P_LEAD (1%), so small wobbles
// don't flip it. Only people with shares get lead changes; everyone with a
// portfolio gets the Monday summary.

const P_LEAD = 100;
const pStanding = (d: number | null | undefined) => (d == null ? null : d > P_LEAD ? 'ahead' : d < -P_LEAD ? 'behind' : 'level');
const pct = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}%`;

/** Users with at least one mirror portfolio. */
export async function usersWithPortfolios(sb: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await sb.from('mirror_portfolios').select('user_id');
  if (error) return new Set(); // before mirror_portfolios_migration.sql
  return new Set((data ?? []).map((r: any) => r.user_id as string));
}

export async function checkPortfolios(sb: SupabaseClient, userId: string, today: string, monday: boolean, notify: Notify, run: typeof runPortfolios = runPortfolios): Promise<number> {
  const { data, error } = await sb.from('mirror_portfolios')
    .select('id, name, holdings, created_at, last_delta, last_week_delta').eq('user_id', userId).order('created_at');
  if (error || !data?.length) return 0; // also before mirror_portfolios_alerts_migration.sql
  const rows = data as (PortfolioRow & { last_delta: number | null; last_week_delta: number | null })[];
  const { portfolios, you } = await run(sb, userId, rows);

  let made = 0;
  const week: string[] = [];
  for (const p of portfolios) {
    const row = rows.find(r => r.id === p.id)!;
    if (p.race_delta == null || p.since_pct == null) continue; // made today, or no prices
    const now = p.race_delta;
    const since = niceDate(new Date(p.created_at).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' }));

    if (you && p.you_since_pct != null) {
      const was = pStanding(row.last_delta);
      const is = pStanding(now);
      if (was && is !== was && is !== 'level') {
        const ok = await notify(userId, {
          type: 'mirror_lead', link: '/app/mirror-portfolios', key: `mirror-portfolio-lead-${p.id}-${today}`,
          title: is === 'ahead' ? `Mirror portfolio “${p.name}” has pulled ahead of your shares` : `Your shares have overtaken “${p.name}”`,
          body: `Since you made it on ${since}: “${p.name}” ${pct(p.since_pct)}, your shares ${pct(p.you_since_pct)}. On $10,000 that’s ${money(now)} ${now > 0 ? 'more' : 'less'} in the portfolio.`,
        });
        if (ok) made++;
      }
    }

    const patch: Record<string, number> = { last_delta: now };
    if (monday) {
      const moved = row.last_week_delta != null ? now - num(row.last_week_delta) : null;
      week.push(`${p.name}: ${pct(p.since_pct)}${you && p.you_since_pct != null ? ` vs your shares ${pct(p.you_since_pct)}` : ''}${moved != null && Math.abs(moved) >= 1 ? ` (${signed(moved)} on $10k this week)` : ''}`);
      patch.last_week_delta = now;
    }
    await sb.from('mirror_portfolios').update(patch).eq('id', p.id).eq('user_id', userId);
  }

  if (monday && week.length) {
    const ok = await notify(userId, {
      type: 'mirror_week', link: '/app/mirror-portfolios', key: `mirror-portfolio-week-${today}`,
      title: 'Your mirror portfolios this week', body: `Since each was made: ${week.join(' · ')}`,
    });
    if (ok) made++;
  }
  return made;
}
