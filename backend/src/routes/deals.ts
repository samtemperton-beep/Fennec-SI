import { Router } from 'express';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { requireAuth, requireFeature, checkAndIncrementUsage } from '../middleware/auth';
import { DealSearchError } from '../services/dealFinder';
import { runWatchCheck, runCompetitionSearch, addCompetitionFromLink, runFreebieSearch, MANUAL_GAP_MS } from '../services/deals';
import { checkScam } from '../services/dealFinder';
import { runLocalDeals, runProductSearch, productSearchBlocked, LOCAL_KINDS, LOCAL_MANUAL_GAP_MS, type LocalKind } from '../services/localDeals';
import { writeReview, previousMonth } from '../services/savingsReview';
import { refreshFuel, refreshFood, placesNear } from '../services/priceData';
import { reportFuel, reportsNear, FuelReportError } from '../services/fuelReports';
import { shareDeal, dealsNear, actOnDeal, removeDeal, CommunityDealError } from '../services/communityDeals';
import { scanCompMail, oneClickUnsubscribe, CompMailError } from '../services/compMail';

// Finance → Big buys and Competitions. The pages add, edit and remove their own
// rows straight through Supabase; these routes run the web searches, which
// only the server can do.

const router = Router();
const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { realtime: { transport: ws as any } });

function ago(iso: string) {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3600_000);
  return h < 1 ? 'less than an hour ago' : h === 1 ? 'an hour ago' : `${h} hours ago`;
}

function failed(res: any, e: any, what: string) {
  if (e instanceof DealSearchError) return res.status(422).json({ error: e.message });
  console.error(`[deals] ${what} failed:`, e?.message ?? e);
  res.status(502).json({ error: "Couldn't search just now. Please try again in a little while." });
}

// ── POST /api/deals/:id/check ── search prices for one big buy now ──────────
router.post('/:id/check', requireAuth, requireFeature('deals'), async (req: any, res) => {
  const userId: string = req.user.id;
  const { data: w } = await supabase.from('deal_watches').select('id, last_checked_at').eq('id', req.params.id).eq('user_id', userId).maybeSingle();
  if (!w) return res.status(404).json({ error: "That big buy wasn't found." });
  if (w.last_checked_at && Date.now() - Date.parse(w.last_checked_at) < MANUAL_GAP_MS) {
    return res.status(429).json({ error: `Checked ${ago(w.last_checked_at)}. Prices can be checked again after 6 hours.` });
  }
  if (!await checkAndIncrementUsage(req, res)) return;
  try { res.json(await runWatchCheck(w.id, userId)); }
  catch (e: any) { failed(res, e, 'price check'); }
});

// ── POST /api/deals/competitions/search ── find competitions now ────────────
router.post('/competitions/search', requireAuth, requireFeature('competitions'), async (req: any, res) => {
  const userId: string = req.user.id;
  const { data: p } = await supabase.from('competition_prefs').select('last_searched_at').eq('user_id', userId).maybeSingle();
  if (p?.last_searched_at && Date.now() - Date.parse(p.last_searched_at) < MANUAL_GAP_MS) {
    return res.status(429).json({ error: `Searched ${ago(p.last_searched_at)}. You can search again after 6 hours.` });
  }
  if (!await checkAndIncrementUsage(req, res)) return;
  try { res.json(await runCompetitionSearch(userId)); }
  catch (e: any) { failed(res, e, 'competition search'); }
});

// ── POST /api/deals/competitions/mail-scan ── who emails the +comps address ──
router.post('/competitions/mail-scan', requireAuth, requireFeature('competitions'), async (req: any, res) => {
  const userId: string = req.user.id;
  const { data: p } = await supabase.from('competition_prefs').select('mail_scanned_at').eq('user_id', userId).maybeSingle();
  if (p?.mail_scanned_at && Date.now() - Date.parse(p.mail_scanned_at) < 10 * 60_000) {
    return res.status(429).json({ error: 'Checked a few minutes ago. Try again in 10 minutes.' });
  }
  try { res.json(await scanCompMail(userId)); }
  catch (e: any) {
    if (e instanceof CompMailError) return res.status(422).json({ error: e.message });
    console.error('[deals] comps mail scan failed:', e?.message ?? e);
    res.status(502).json({ error: e?.message?.startsWith('Gmail') ? e.message : "Couldn't read Gmail just now. Please try again." });
  }
});

// ── POST /api/deals/competitions/senders/:id/unsubscribe ── one-click if offered
router.post('/competitions/senders/:id/unsubscribe', requireAuth, requireFeature('competitions'), async (req: any, res) => {
  try { res.json(await oneClickUnsubscribe(req.user.id, String(req.params.id))); }
  catch (e: any) {
    if (e instanceof CompMailError) return res.status(404).json({ error: e.message });
    res.status(502).json({ error: "Couldn't unsubscribe just now." });
  }
});

// ── POST /api/deals/competitions/from-link { url, text? } ── add one by its link
router.post('/competitions/from-link', requireAuth, requireFeature('competitions'), async (req: any, res) => {
  const url = String(req.body?.url ?? '').trim().slice(0, 600);
  const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 20000) : null;
  if (!/^https?:\/\/\S+$/i.test(url)) return res.status(400).json({ error: 'Paste the competition’s link (starting https://).' });
  if (!await checkAndIncrementUsage(req, res)) return;
  try { res.json(await addCompetitionFromLink(req.user.id, url, text)); }
  catch (e: any) { failed(res, e, 'add by link'); }
});

// ── POST /api/deals/competitions/freebies/search ── find freebies now ───────
router.post('/competitions/freebies/search', requireAuth, requireFeature('competitions'), async (req: any, res) => {
  const userId: string = req.user.id;
  const { data: p } = await supabase.from('competition_prefs').select('freebies_searched_at').eq('user_id', userId).maybeSingle();
  if (p?.freebies_searched_at && Date.now() - Date.parse(p.freebies_searched_at) < MANUAL_GAP_MS) {
    return res.status(429).json({ error: `Searched ${ago(p.freebies_searched_at)}. You can search again after 6 hours.` });
  }
  if (!await checkAndIncrementUsage(req, res)) return;
  try { res.json(await runFreebieSearch(userId)); }
  catch (e: any) { failed(res, e, 'freebies search'); }
});

// ── POST /api/deals/competitions/scam-check { text } ── is this win genuine? ─
router.post('/competitions/scam-check', requireAuth, requireFeature('competitions'), async (req: any, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 6000) : '';
  if (text.length < 20) return res.status(400).json({ error: 'Paste the whole message, including who it’s from.' });
  if (!await checkAndIncrementUsage(req, res)) return;
  const { data: entered } = await supabase.from('competitions').select('title, host').eq('user_id', req.user.id).in('status', ['entered', 'won']).limit(30);
  try { res.json(await checkScam(text, (entered ?? []).map(c => c.host ? `${c.title} (${c.host})` : c.title))); }
  catch (e: any) { failed(res, e, 'scam check'); }
});

// ── POST /api/deals/local/:kind/search ── groceries, fuel or clothing now ───
router.post('/local/:kind/search', requireAuth, requireFeature('local_deals'), async (req: any, res) => {
  const kind = String(req.params.kind) as LocalKind;
  if (!LOCAL_KINDS.includes(kind)) return res.status(404).json({ error: 'Unknown kind of deal.' });
  const userId: string = req.user.id;
  const { data: p } = await supabase.from('local_deal_prefs').select(`last_${kind}_at`).eq('user_id', userId).maybeSingle();
  const last = (p as any)?.[`last_${kind}_at`] as string | undefined;
  if (last && Date.now() - Date.parse(last) < LOCAL_MANUAL_GAP_MS) {
    return res.status(429).json({ error: `Searched ${ago(last)}. You can search again after 6 hours.` });
  }
  if (!await checkAndIncrementUsage(req, res)) return;
  try { const r = await runLocalDeals(userId, kind); res.json({ found: r.found }); }
  catch (e: any) { failed(res, e, `${kind} search`); }
});

// ── POST /api/deals/product-search { what, max_price?, condition? } ─────────
router.post('/product-search', requireAuth, requireFeature('local_deals'), async (req: any, res) => {
  const what = String(req.body?.what ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  if (what.length < 2) return res.status(400).json({ error: "Type what you're looking for, e.g. air fryer." });
  const max = req.body?.max_price == null ? null : Number(req.body.max_price);
  if (max !== null && !(max > 0 && max < 1e7)) return res.status(400).json({ error: 'The most to spend should be a number.' });
  const condition = ['new', 'used', 'either'].includes(req.body?.condition) ? req.body.condition : 'new';
  const blocked = productSearchBlocked(req.user.id);
  if (blocked) return res.status(429).json({ error: blocked });
  if (!await checkAndIncrementUsage(req, res)) return;
  try { res.json(await runProductSearch(req.user.id, { what, condition, max })); }
  catch (e: any) { failed(res, e, 'product search'); }
});

// ── POST /api/deals/review { month? } ── write a month's savings review now ──
router.post('/review', requireAuth, requireFeature('local_deals'), async (req: any, res) => {
  const userId: string = req.user.id;
  const month = /^\d{4}-\d{2}$/.test(String(req.body?.month ?? '')) ? String(req.body.month) : previousMonth();
  const { data: last } = await supabase.from('savings_reviews').select('created_at').eq('user_id', userId).eq('month', month).maybeSingle();
  if (last?.created_at && Date.now() - Date.parse(last.created_at) < LOCAL_MANUAL_GAP_MS) {
    return res.status(429).json({ error: `Written ${ago(last.created_at)}. It can be rewritten after 6 hours.` });
  }
  if (!await checkAndIncrementUsage(req, res)) return;
  try { res.json(await writeReview(userId, month)); }
  catch (e: any) { failed(res, e, 'savings review'); }
});

// ── GET /api/deals/prices ── national fuel and food prices, places near you,
// and fuel prices Fennec users saw nearby.
// Public data (MBIE, Stats NZ, OpenStreetMap), so no plan needed.
router.get('/prices', requireAuth, async (req: any, res) => {
  const { data: p } = await supabase.from('local_deal_prefs').select('area').eq('user_id', req.user.id).maybeSingle();
  const [fuel, food, places] = await Promise.all([
    refreshFuel().catch(() => null), refreshFood().catch(() => null), p?.area ? placesNear(p.area).catch(() => null) : null,
  ]);
  const reports = places ? await reportsNear(req.user.id, places).catch(() => []) : [];
  res.json({ fuel, food, places, reports });
});

// ── POST /api/deals/fuel-reports ── share a price you saw at a station ───────
router.post('/fuel-reports', requireAuth, async (req: any, res) => {
  try { res.json(await reportFuel(req.user.id, req.body ?? {})); }
  catch (e: any) {
    if (e instanceof FuelReportError) return res.status(422).json({ error: e.message });
    console.error('[deals] fuel report failed:', e?.message ?? e);
    res.status(500).json({ error: "Couldn't save that just now. Please try again." });
  }
});

// ── DELETE /api/deals/fuel-reports/:id ── take back your own report ─────────
router.delete('/fuel-reports/:id', requireAuth, async (req: any, res) => {
  const { error } = await supabase.from('fuel_reports').delete().eq('id', String(req.params.id)).eq('user_id', req.user.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// ── Deals → Community ── deals people share with Fennec users near them ────
// Open to everyone with Deals (no plan needed): the more people share, the better.

function communityFailed(res: any, e: any, what: string) {
  if (e instanceof CommunityDealError) return res.status(422).json({ error: e.message });
  console.error(`[deals] community ${what} failed:`, e?.message ?? e);
  res.status(500).json({ error: "Couldn't do that just now. Please try again." });
}

router.get('/community', requireAuth, async (req: any, res) => {
  try { res.json(await dealsNear(req.user.id)); } catch (e) { communityFailed(res, e, 'list'); }
});

router.post('/community', requireAuth, async (req: any, res) => {
  try { res.json(await shareDeal(req.user.id, req.body ?? {})); } catch (e) { communityFailed(res, e, 'share'); }
});

router.post('/community/:id/:action', requireAuth, async (req: any, res) => {
  try { res.json(await actOnDeal(req.user.id, String(req.params.id), String(req.params.action), req.body ?? {})); } catch (e) { communityFailed(res, e, 'action'); }
});

router.delete('/community/:id', requireAuth, async (req: any, res) => {
  try { await removeDeal(req.user.id, String(req.params.id)); res.json({ ok: true }); } catch (e) { communityFailed(res, e, 'remove'); }
});

export default router;
