import { Router } from 'express';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { requireAuth, requireFeature, checkAndIncrementUsage } from '../middleware/auth';
import { DealSearchError } from '../services/dealFinder';
import { runWatchCheck, runCompetitionSearch, MANUAL_GAP_MS } from '../services/deals';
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

export default router;
