import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { checkPrices, findCompetitions, DealSearchError } from './dealFinder';
import { notify, prefsFor, nzNow } from './notify';
import { getPlatformSettings } from '../middleware/auth';
import { canUse } from './plans';
import { scanCompMail } from './compMail';

// Saving what Big buys and Competitions find (deals_migration.sql), the
// notifications that follow, and the weekly background searches.

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);

const WEEK_MS = 7 * 24 * 3600_000;
/** "Check now" can't run more often than this for one item; the weekly check is the main one. */
export const MANUAL_GAP_MS = 6 * 3600_000;
const money = (n: number) => n.toLocaleString('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 0 });
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const niceDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// ── Big buys ────────────────────────────────────────────────────────────────

/** Searches prices for one big buy, saves them, and notifies a new low or a price at the target. */
export async function runWatchCheck(watchId: string, userId: string) {
  const { data: w, error } = await supabase.from('deal_watches').select('*').eq('id', watchId).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!w) throw new DealSearchError("That big buy wasn't found.");

  const { offers, timing } = await checkPrices({
    name: w.name, details: w.details, condition: w.condition, region: w.region, target_price: w.target_price,
  });
  const now = new Date().toISOString();
  const best = offers[0] ?? null;

  if (offers.length) {
    const { error: e } = await supabase.from('deal_prices').insert(offers.map(o => ({ ...o, watch_id: w.id, user_id: userId, checked_at: now })));
    if (e) console.error('[deals] prices not saved:', e.message);
  }
  const { data: saved, error: upErr } = await supabase.from('deal_watches').update({
    last_checked_at: now,
    ...(timing ? { timing } : {}),
    // The lowest seen stays the record to beat; each check's own low is in deal_prices.
    ...(best && (w.best_price === null || best.price <= Number(w.best_price)) ? { best_price: best.price, best_offer: best } : {}),
  }).eq('id', w.id).select('*').single();
  if (upErr) throw new Error(upErr.message);

  if (best) {
    const prefs = await prefsFor(userId);
    if (prefs.deal_alerts) {
      const prev = w.best_price === null ? null : Number(w.best_price);
      const target = w.target_price === null ? null : Number(w.target_price);
      const where = `${best.retailer}${best.condition === 'used' ? ' (second-hand)' : ''}`;
      if (target !== null && best.price <= target && (prev === null || prev > target)) {
        await notify(userId, {
          type: 'deal_price', key: `deal-target:${w.id}:${Math.round(best.price)}`, link: '/app/finance/deals',
          title: `${w.name} is ${money(best.price)} at ${where}`,
          body: `That's at or under the ${money(target)} you were hoping for.${best.note ? ` ${best.note}.` : ''}`,
        });
      } else if (prev !== null && best.price < prev * 0.97) {
        await notify(userId, {
          type: 'deal_price', key: `deal-low:${w.id}:${Math.round(best.price)}`, link: '/app/finance/deals',
          title: `New low for ${w.name}: ${money(best.price)}`,
          body: `At ${where}, down from ${money(prev)}, the lowest Fennec had found.`,
        });
      }
    }
  }
  return { watch: saved, offers };
}

/** Sales coming up for big buys where waiting is better: one note a few days before. No search needed. */
async function saleReminders(userId: string) {
  const today = nzNow().date;
  const { data } = await supabase.from('deal_watches').select('id, name, timing').eq('user_id', userId).eq('status', 'active');
  let made = 0;
  for (const w of data ?? []) {
    for (const s of (w.timing?.upcoming_sales ?? []) as { name: string; date: string | null }[]) {
      if (!s.date || s.date < today || s.date > addDays(today, 5)) continue;
      if (await notify(userId, {
        type: 'deal_sale', key: `deal-sale:${w.id}:${s.name}:${s.date}`, link: '/app/finance/deals',
        title: `${s.name} starts ${niceDate(s.date)}`,
        body: `A good time to look for ${w.name}. Fennec will check prices again around then.`,
      })) made++;
    }
  }
  return made;
}

// ── Competitions ────────────────────────────────────────────────────────────

export async function runCompetitionSearch(userId: string) {
  const { data: p, error } = await supabase.from('competition_prefs').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p?.likes?.length) throw new DealSearchError('Add a few things you like first.');

  const { data: known } = await supabase.from('competitions').select('title, url').eq('user_id', userId)
    .gte('found_at', new Date(Date.now() - 60 * 24 * 3600_000).toISOString()).limit(200);
  const found = await findCompetitions({
    likes: p.likes, avoid: p.avoid ?? [], region: p.region, min_prize: Number(p.min_prize ?? 0),
    allow_purchase: !!p.allow_purchase, allow_social: p.allow_social !== false,
  }, (known ?? []).map(k => k.title));

  const knownUrls = new Set((known ?? []).map(k => k.url));
  const fresh = found.filter(c => !knownUrls.has(c.url));
  if (fresh.length) {
    // ignoreDuplicates: a competition already there keeps its status (saved, entered, skipped).
    const { error: e } = await supabase.from('competitions')
      .upsert(fresh.map(c => ({ ...c, user_id: userId })), { onConflict: 'user_id,url', ignoreDuplicates: true });
    if (e) throw new Error(e.message);
  }
  await supabase.from('competition_prefs').update({ last_searched_at: new Date().toISOString() }).eq('user_id', userId);
  return { found: fresh.length };
}

async function closingReminders(userId: string) {
  const today = nzNow().date;
  const { data } = await supabase.from('competitions').select('id, title, closes_on').eq('user_id', userId)
    .eq('status', 'saved').gte('closes_on', today).lte('closes_on', addDays(today, 2));
  let made = 0;
  for (const c of data ?? []) {
    if (await notify(userId, {
      type: 'competition_closing', key: `comp-close:${c.id}`, link: '/app/finance/competitions',
      title: `${c.title} closes ${c.closes_on === today ? 'today' : niceDate(c.closes_on)}`,
      body: "You saved this one. Enter before it closes, or skip it on Competitions.",
    })) made++;
  }
  return made;
}

/** After a competition's draw: a nudge to unsubscribe from the promoter's
 * emails and, if the phone number was shared, to reply STOP to their texts
 * (once per competition). */
async function drawReminders(userId: string) {
  const today = nzNow().date;
  const [{ data: linked }, first] = await Promise.all([
    supabase.from('competition_senders').select('competition_id').eq('user_id', userId).eq('status', 'active').not('competition_id', 'is', null),
    supabase.from('competitions').select('id, title, closes_on, draw_on, phone_shared, phone_stopped_at').eq('user_id', userId).eq('status', 'entered'),
  ]);
  // phone_shared comes with competition_phone_migration.sql; before it, emails only.
  const comps = (first.error
    ? (await supabase.from('competitions').select('id, title, closes_on, draw_on').eq('user_id', userId).eq('status', 'entered')).data
    : first.data) as { id: string; title: string; closes_on: string | null; draw_on: string | null; phone_shared?: boolean; phone_stopped_at?: string | null }[] | null;
  const mail = new Set((linked ?? []).map(r => r.competition_id as string));
  let made = 0;
  for (const c of comps ?? []) {
    const drawn = c.draw_on ?? (c.closes_on ? addDays(c.closes_on, 14) : null);
    if (!drawn || drawn > today || drawn < addDays(today, -30)) continue;
    const hasMail = mail.has(c.id);
    const phone = !!c.phone_shared && !c.phone_stopped_at;
    if (!hasMail && !phone) continue;
    const body = hasMail && phone
      ? "If you haven't heard you've won, unsubscribe from their emails on Competitions, and reply STOP to any marketing texts from them."
      : hasMail
        ? "If you haven't heard you've won, unsubscribe from the promoter's emails on Competitions."
        : "You shared your phone number. If they send marketing texts, reply STOP (they must stop within 5 working days).";
    if (await notify(userId, {
      type: 'competition_drawn', key: `comp-drawn:${c.id}`, link: '/app/finance/competitions',
      title: `${c.title} has been drawn`, body,
    })) made++;
  }
  return made;
}

// ── Background ──────────────────────────────────────────────────────────────
// Every hour: big buys not checked for a week get checked, and people whose
// competitions weren't searched for a week get a new search. A few per run,
// so a backlog spreads out. Reminders need no search and run for everyone.

const PER_RUN = 15;
let ticking = false;

async function allowed(): Promise<{ deals: (id: string) => boolean; comps: (id: string) => boolean }> {
  const [settings, { data: profiles }] = await Promise.all([
    getPlatformSettings(),
    supabase.from('profiles').select('id, subscription_tier'),
  ]);
  const premium = new Set((profiles ?? []).filter(p => p.subscription_tier === 'premium').map(p => p.id as string));
  return {
    deals: id => canUse(settings, 'deals', premium.has(id)),
    comps: id => canUse(settings, 'competitions', premium.has(id)),
  };
}

export async function dealsTick() {
  if (ticking) return;
  ticking = true;
  try {
    const can = await allowed();
    const weekAgo = new Date(Date.now() - WEEK_MS).toISOString();
    let checked = 0, searched = 0, notes = 0;

    const { data: due, error } = await supabase.from('deal_watches').select('id, user_id').eq('status', 'active')
      .or(`last_checked_at.is.null,last_checked_at.lt.${weekAgo}`).order('last_checked_at', { ascending: true, nullsFirst: true }).limit(PER_RUN * 3);
    if (error) { if (!/deal_watches/.test(error.message)) console.error('[deals] list failed:', error.message); return; } // before deals_migration.sql
    for (const w of (due ?? []).filter(w => can.deals(w.user_id)).slice(0, PER_RUN)) {
      try { await runWatchCheck(w.id, w.user_id); checked++; }
      catch (e: any) { console.error(`[deals] check ${w.id.slice(0, 8)} failed: ${e?.message ?? e}`); }
    }

    const { data: people } = await supabase.from('competition_prefs').select('user_id').eq('active', true)
      .neq('likes', '{}').or(`last_searched_at.is.null,last_searched_at.lt.${weekAgo}`).limit(PER_RUN * 3);
    for (const p of (people ?? []).filter(p => can.comps(p.user_id)).slice(0, PER_RUN)) {
      try {
        const r = await runCompetitionSearch(p.user_id);
        searched++;
        const prefs = await prefsFor(p.user_id);
        if (r.found && prefs.competition_alerts) {
          await notify(p.user_id, {
            type: 'competition_found', key: `comps:${p.user_id}:${nzNow().date}`, link: '/app/finance/competitions',
            title: `${r.found} new competition${r.found === 1 ? '' : 's'} for you`,
            body: 'Fennec found competitions that match what you like. Have a look and save the ones worth entering.',
          });
        }
      } catch (e: any) { console.error(`[deals] competitions ${p.user_id.slice(0, 8)} failed: ${e?.message ?? e}`); }
    }

    // Reminders, for everyone with something saved or a sale coming.
    const [{ data: w2 }, { data: c2 }] = await Promise.all([
      supabase.from('deal_watches').select('user_id').eq('status', 'active').not('timing', 'is', null),
      supabase.from('competitions').select('user_id').eq('status', 'saved').gte('closes_on', nzNow().date),
    ]);
    for (const id of new Set((w2 ?? []).map(r => r.user_id as string))) {
      if (!can.deals(id) || !(await prefsFor(id)).deal_alerts) continue;
      notes += await saleReminders(id).catch(() => 0);
    }
    for (const id of new Set((c2 ?? []).map(r => r.user_id as string))) {
      if (!(await prefsFor(id)).competition_alerts) continue;
      notes += await closingReminders(id).catch(() => 0);
    }

    // Competitions mail: weekly header read for people with Gmail connected
    // and something entered, then draw nudges. Quiet before the migration.
    const { data: mailers } = await supabase.from('competition_prefs').select('user_id').or(`mail_scanned_at.is.null,mail_scanned_at.lt.${weekAgo}`).limit(PER_RUN * 3);
    const { data: gm } = await supabase.from('gmail_tokens').select('user_id').in('user_id', (mailers ?? []).map(m => m.user_id));
    const { data: ent } = await supabase.from('competitions').select('user_id').eq('status', 'entered').in('user_id', (gm ?? []).map(g => g.user_id));
    for (const id of [...new Set((ent ?? []).map(e => e.user_id as string))].filter(can.comps).slice(0, PER_RUN)) {
      try { await scanCompMail(id); } catch (e: any) { console.error(`[deals] comps mail ${id.slice(0, 8)} failed: ${e?.message ?? e}`); }
    }
    const [{ data: s2 }, { data: p2 }] = await Promise.all([
      supabase.from('competition_senders').select('user_id').eq('status', 'active').not('competition_id', 'is', null),
      supabase.from('competitions').select('user_id').eq('status', 'entered').eq('phone_shared', true).is('phone_stopped_at', null), // null data before the migration
    ]);
    for (const id of new Set([...(s2 ?? []), ...(p2 ?? [])].map(r => r.user_id as string))) {
      if (!can.comps(id) || !(await prefsFor(id)).competition_alerts) continue;
      notes += await drawReminders(id).catch(() => 0);
    }
    if (checked || searched || notes) console.log(`[deals] ${checked} price check(s), ${searched} competition search(es), ${notes} reminder(s)`);
  } catch (e: any) {
    console.error('[deals] run failed:', e?.message ?? e);
  } finally { ticking = false; }
}

export function startDealJobs() {
  setTimeout(dealsTick, 5 * 60 * 1000);
  setInterval(dealsTick, 60 * 60 * 1000);
  console.log('[deals] on: big buys and competitions searched weekly, reminders hourly');
}
