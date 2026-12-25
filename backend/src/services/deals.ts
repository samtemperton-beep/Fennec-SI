import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import { checkPrices, findCompetitions, readCompetition, findFreebies, DealSearchError, type FoundCompetition } from './dealFinder';
import { notify, prefsFor, nzNow } from './notify';
import { getPlatformSettings } from '../middleware/auth';
import { canUse } from './plans';
import { scanCompMail, publicUrl } from './compMail';
import { localDealsTick } from './localDeals';
import { savingsReviewTick } from './savingsReview';
import { dueBefore } from './saleDays';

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

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const LEGACY_COLS = ['user_id', 'status', 'title', 'host', 'prize', 'prize_value', 'closes_on', 'url', 'entry_method', 'purchase_required', 'worth_score', 'why'];
const pick = (r: Record<string, any>, cols: string[]) => Object.fromEntries(cols.filter(c => c in r).map(c => [c, r[c]]));

function compRow(c: FoundCompetition, extra: Record<string, any>) {
  return {
    title: c.title, host: c.host, prize: c.prize, prize_value: c.prize_value, closes_on: c.closes_on, draw_on: c.draw_on ?? null,
    url: c.url, entry_method: c.entry_method, purchase_required: c.purchase_required, worth_score: c.worth_score, why: c.why,
    entry_frequency: c.entry_frequency, odds: c.odds, prize_count: c.prize_count, ...extra,
  };
}

/** Saves competitions, keeping any already there as they are. Before competition_more_migration.sql, only the original columns. */
async function insertComps(rows: Record<string, any>[]) {
  if (!rows.length) return;
  let { error } = await supabase.from('competitions').upsert(rows, { onConflict: 'user_id,url', ignoreDuplicates: true });
  if (error && /column|schema cache/i.test(error.message)) {
    ({ error } = await supabase.from('competitions').upsert(rows.map(r => pick(r, LEGACY_COLS)), { onConflict: 'user_id,url', ignoreDuplicates: true }));
  }
  if (error) throw new Error(error.message);
}

// Shops the person already uses: bank descriptions from the last 90 days,
// compared with the promoter's name and website, here on the server only.
async function shopDescriptions(userId: string): Promise<string[]> {
  const since = addDays(nzNow().date, -90);
  const { data } = await supabase.from('fin_transactions').select('description').eq('user_id', userId).gte('date', since).lt('amount', 0).limit(5000);
  return (data ?? []).map(t => compact(t.description ?? '')).filter(Boolean);
}
function shopMatch(c: { host: string | null; url: string }, descs: string[]) {
  if (!descs.length) return null;
  const keys = new Set<string>();
  const brand = compact((c.host ?? '').replace(/\b(nz|new zealand|ltd|limited|group|the|store|stores)\b/gi, ''));
  if (brand.length >= 4) keys.add(brand);
  try { const label = compact(new URL(c.url).hostname.replace(/^www\./, '').split('.')[0]); if (label.length >= 4) keys.add(label); } catch { /* skip */ }
  for (const k of keys) {
    const n = descs.filter(d => d.includes(k)).length;
    if (n) return { shop_match: (c.host ?? k).slice(0, 120), shop_count: n };
  }
  return null;
}

/** Adds competitions to the shared pool, with nothing about who found them. Quiet before the migration. */
async function addToPool(found: FoundCompetition[]) {
  if (!found.length) return;
  const now = new Date().toISOString();
  await supabase.from('competition_pool').upsert(found.map(c => ({
    url: c.url, title: c.title, host: c.host, prize: c.prize, prize_value: c.prize_value, closes_on: c.closes_on,
    entry_method: c.entry_method, purchase_required: c.purchase_required, entry_frequency: c.entry_frequency, odds: c.odds,
    prize_count: c.prize_count, region: c.region, tags: c.tags, base_score: c.worth_score, last_seen_at: now,
  })), { onConflict: 'url' }).then(() => {}, () => {});
}

/** Competitions others' searches found that fit this person's likes and rules. */
async function fromPool(p: any, knownUrls: Set<string>, descs: string[], limit = 5) {
  const today = nzNow().date;
  const { data, error } = await supabase.from('competition_pool').select('*')
    .or(`closes_on.is.null,closes_on.gte.${today}`).gte('last_seen_at', new Date(Date.now() - 45 * 24 * 3600_000).toISOString())
    .order('base_score', { ascending: false, nullsFirst: false }).limit(400);
  if (error || !data) return [];
  const likes = (p.likes ?? []).map((l: string) => l.toLowerCase());
  const words = likes.flatMap((l: string) => l.split(/[^a-z0-9]+/)).filter((w: string) => w.length >= 4);
  const avoid = (p.avoid ?? []).map((a: string) => a.toLowerCase()).filter((a: string) => a.length >= 3);
  const region = (p.region ?? '').toLowerCase();
  const out: any[] = [];
  for (const c of data) {
    if (knownUrls.has(c.url)) continue;
    const text = `${c.title} ${c.prize ?? ''} ${c.host ?? ''}`.toLowerCase();
    if (avoid.some((a: string) => text.includes(a))) continue;
    if (c.region && !(region && (region.includes(c.region.toLowerCase()) || c.region.toLowerCase().includes(region)))) continue;
    if (p.allow_social === false && c.entry_method === 'social') continue;
    if (Number(p.min_prize) > 0 && c.prize_value !== null && Number(c.prize_value) < Number(p.min_prize)) continue;
    const tags: string[] = c.tags ?? [];
    const fits = tags.some(t => likes.some((l: string) => l.includes(t) || t.includes(l))) || words.some((w: string) => text.includes(w));
    if (!fits) continue;
    const shop = c.purchase_required ? shopMatch(c, descs) : null;
    if (c.purchase_required && !p.allow_purchase && !(p.purchase_if_shop !== false && shop)) continue;
    out.push({ c, shop });
    if (out.length >= limit) break;
  }
  return out;
}

export async function runCompetitionSearch(userId: string) {
  const { data: p, error } = await supabase.from('competition_prefs').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p?.likes?.length) throw new DealSearchError('Add a few things you like first.');

  const { data: known } = await supabase.from('competitions').select('title, url').eq('user_id', userId)
    .gte('found_at', new Date(Date.now() - 60 * 24 * 3600_000).toISOString()).limit(300);
  const prefs = {
    likes: p.likes, avoid: p.avoid ?? [], region: p.region, min_prize: Number(p.min_prize ?? 0),
    allow_purchase: !!p.allow_purchase, allow_social: p.allow_social !== false,
    purchase_if_shop: 'purchase_if_shop' in p ? p.purchase_if_shop !== false : false,
  };
  const found = await findCompetitions(prefs, (known ?? []).map(k => k.title));
  await addToPool(found);

  const knownUrls = new Set((known ?? []).map(k => k.url));
  const descs = (found.some(c => c.purchase_required) || prefs.purchase_if_shop) ? await shopDescriptions(userId) : [];
  const rows: Record<string, any>[] = [];
  for (const c of found) {
    if (knownUrls.has(c.url)) continue;
    const shop = c.purchase_required ? shopMatch(c, descs) : null;
    // Purchase-to-enter ones only if purchases are OK, or it's a shop they use anyway.
    if (c.purchase_required && !prefs.allow_purchase && !shop) continue;
    rows.push(compRow(c, { user_id: userId, source: 'search', ...(shop ?? {}) }));
    knownUrls.add(c.url);
  }
  for (const { c, shop } of await fromPool({ ...p, purchase_if_shop: prefs.purchase_if_shop }, knownUrls, descs)) {
    rows.push({
      user_id: userId, source: 'pool', title: c.title, host: c.host, prize: c.prize, prize_value: c.prize_value, closes_on: c.closes_on,
      url: c.url, entry_method: c.entry_method, purchase_required: c.purchase_required, worth_score: c.base_score,
      why: 'Found by Fennec for someone with similar likes.', entry_frequency: c.entry_frequency, odds: c.odds, prize_count: c.prize_count,
      ...(shop ?? {}),
    });
  }
  await insertComps(rows);
  await supabase.from('competition_prefs').update({ last_searched_at: new Date().toISOString() }).eq('user_id', userId);
  return { found: rows.length };
}

// ── Add a competition by its link ───────────────────────────────────────────

function pageText(html: string) {
  const meta = [...html.matchAll(/<meta[^>]+(?:name|property)=["'](?:description|og:title|og:description)["'][^>]*content=["']([^"']*)["']/gi)].map(m => m[1]);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const body = html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  return [title, ...meta, body].join('\n').trim();
}

async function fetchPage(raw: string): Promise<string> {
  let url = raw;
  for (let hop = 0; hop < 4; hop++) {
    const u = await publicUrl(url);
    if (!u) throw new DealSearchError('Use an https link to a public page.');
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(12_000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FennecBot/1.0)', Accept: 'text/html' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location')!, u).toString(); continue; }
    if (!r.ok) throw new DealSearchError(`That page didn't load (${r.status}). Paste the competition's text instead.`);
    const buf = Buffer.from(await r.arrayBuffer()).subarray(0, 2_000_000);
    return pageText(buf.toString('utf8'));
  }
  throw new DealSearchError('That link redirects too many times. Paste the competition’s text instead.');
}

export async function addCompetitionFromLink(userId: string, url: string, pasted?: string | null) {
  const text = pasted?.trim() ? pasted.trim() : await fetchPage(url);
  if (text.length < 80) throw new DealSearchError("There wasn't enough on that page to read. Paste the competition's text instead.");
  const c = await readCompetition(url, text);
  if (c.closes_on && c.closes_on < nzNow().date) throw new DealSearchError(`${c.title} closed on ${niceDate(c.closes_on)}.`);
  const shop = c.purchase_required ? shopMatch(c, await shopDescriptions(userId)) : null;
  await insertComps([compRow(c, { user_id: userId, source: 'link', status: 'saved', ...(shop ?? {}) })]);
  // Already on the list (found earlier): make sure it's saved, not skipped.
  await supabase.from('competitions').update({ status: 'saved' }).eq('user_id', userId).eq('url', c.url).in('status', ['new', 'skipped']);
  if (!pasted?.trim()) await addToPool([c]); // a page anyone can open
  return { title: c.title };
}

// ── Freebies ────────────────────────────────────────────────────────────────

export async function runFreebieSearch(userId: string) {
  const { data: p } = await supabase.from('competition_prefs').select('likes, avoid, region').eq('user_id', userId).maybeSingle();
  const { data: known, error } = await supabase.from('competition_freebies').select('title').eq('user_id', userId).limit(300);
  if (error) throw new DealSearchError('Run competition_more_migration.sql first.');
  const found = await findFreebies({ likes: p?.likes ?? [], avoid: p?.avoid ?? [], region: p?.region ?? null }, (known ?? []).map(k => k.title));
  if (found.length) {
    const { error: e } = await supabase.from('competition_freebies')
      .upsert(found.map(f => ({ ...f, user_id: userId })), { onConflict: 'user_id,url', ignoreDuplicates: true });
    if (e) throw new Error(e.message);
  }
  await supabase.from('competition_prefs').update({ freebies_searched_at: new Date().toISOString() }).eq('user_id', userId);
  return { found: found.length };
}

// ── Reminders: enter again, birthday rewards ────────────────────────────────

async function againReminders(userId: string) {
  const { date: today, hour } = nzNow();
  if (hour < 7) return 0;
  const { data, error } = await supabase.from('competitions').select('id, title, entry_frequency, last_entered_on, closes_on')
    .eq('user_id', userId).eq('status', 'entered').in('entry_frequency', ['daily', 'weekly']);
  if (error) return 0;
  const due = (data ?? []).filter(c => (!c.closes_on || c.closes_on >= today) && (!c.last_entered_on
    || (c.entry_frequency === 'daily' ? c.last_entered_on < today : c.last_entered_on <= addDays(today, -7))));
  if (!due.length) return 0;
  return (await notify(userId, {
    type: 'competition_again', key: `comp-again:${today}`, link: '/app/deals/competitions',
    title: due.length === 1 ? `Enter ${due[0].title} again today` : `${due.length} competitions to enter again today`,
    body: due.length === 1 ? 'You can enter this one again. It takes a minute with Fennec fill.' : `${due.slice(0, 3).map(c => c.title).join(', ')}${due.length > 3 ? ' and more' : ''}.`,
  })) ? 1 : 0;
}

async function birthdayReminders(userId: string) {
  const { data: prof } = await supabase.from('competition_profile').select('birth_date').eq('user_id', userId).maybeSingle();
  if (!prof?.birth_date) return 0;
  const today = nzNow().date;
  const year = Number(today.slice(0, 4));
  let bday = `${year}${prof.birth_date.slice(4)}`;
  if (bday < today) bday = `${year + 1}${prof.birth_date.slice(4)}`;
  if (bday > addDays(today, 3)) return 0;
  const { data: free } = await supabase.from('competition_freebies').select('title, status').eq('user_id', userId).eq('kind', 'birthday').in('status', ['joined', 'saved']);
  const joined = (free ?? []).filter(f => f.status === 'joined').map(f => f.title);
  return (await notify(userId, {
    type: 'competition_birthday', key: `bday:${bday.slice(0, 4)}`, link: '/app/deals/competitions',
    title: bday === today ? 'Happy birthday! Your birthday rewards are waiting' : 'Your birthday is coming up',
    body: joined.length ? `Claim your birthday rewards: ${joined.slice(0, 5).join(', ')}${joined.length > 5 ? ' and more' : ''}.` : 'See the birthday rewards worth claiming on Competitions → Freebies.',
  })) ? 1 : 0;
}

async function closingReminders(userId: string) {
  const today = nzNow().date;
  const { data } = await supabase.from('competitions').select('id, title, closes_on').eq('user_id', userId)
    .eq('status', 'saved').gte('closes_on', today).lte('closes_on', addDays(today, 2));
  let made = 0;
  for (const c of data ?? []) {
    if (await notify(userId, {
      type: 'competition_closing', key: `comp-close:${c.id}`, link: '/app/deals/competitions',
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
      type: 'competition_drawn', key: `comp-drawn:${c.id}`, link: '/app/deals/competitions',
      title: `${c.title} has been drawn`, body,
    })) made++;
  }
  return made;
}

// ── Background ──────────────────────────────────────────────────────────────
// Every hour: big buys not checked for a week (or since a big sale began) get checked, and people whose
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
      .or(`last_checked_at.is.null,last_checked_at.lt.${new Date(dueBefore(WEEK_MS)).toISOString()}`).order('last_checked_at', { ascending: true, nullsFirst: true }).limit(PER_RUN * 3);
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
            type: 'competition_found', key: `comps:${p.user_id}:${nzNow().date}`, link: '/app/deals/competitions',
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

    // Freebies: a weekly search for people with competitions switched on. Quiet before the migration.
    const { data: fb } = await supabase.from('competition_prefs').select('user_id').eq('active', true).neq('likes', '{}')
      .or(`freebies_searched_at.is.null,freebies_searched_at.lt.${weekAgo}`).limit(PER_RUN * 3);
    for (const p of (fb ?? []).filter(p => can.comps(p.user_id)).slice(0, PER_RUN)) {
      try { await runFreebieSearch(p.user_id); searched++; }
      catch (e: any) { console.error(`[deals] freebies ${p.user_id.slice(0, 8)} failed: ${e?.message ?? e}`); }
    }

    // Enter-again (daily and weekly competitions) and birthday-reward reminders.
    const [{ data: ag }, { data: bd }] = await Promise.all([
      supabase.from('competitions').select('user_id').eq('status', 'entered').in('entry_frequency', ['daily', 'weekly']),
      supabase.from('competition_profile').select('user_id').not('birth_date', 'is', null),
    ]);
    for (const id of new Set((ag ?? []).map(r => r.user_id as string))) {
      if (!can.comps(id) || !(await prefsFor(id)).competition_alerts) continue;
      notes += await againReminders(id).catch(() => 0);
    }
    for (const id of new Set((bd ?? []).map(r => r.user_id as string))) {
      if (!can.comps(id) || !(await prefsFor(id)).competition_alerts) continue;
      notes += await birthdayReminders(id).catch(() => 0);
    }
    await localDealsTick();
    await savingsReviewTick().catch(e => console.error('[deals] reviews failed:', e?.message ?? e));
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
