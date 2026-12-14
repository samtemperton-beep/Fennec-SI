import { Router } from 'express';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { requireAuth, getPlatformSettings, checkAndIncrementUsage } from '../middleware/auth';
import { complete, modelFor } from '../services/llm';
import { suggestMirrors, IdeasError } from '../services/mirrorIdeas';
import { limitFor } from '../services/plans';
import { runMirrors, cleanLevers, currentHoldings, type MirrorRow } from '../services/mirrors';
import { nzDate } from '../services/snapshots';

// Mirrors: copies of your money with different choices (see services/mirrors.ts).
// People read their own mirrors here; adding, changing and removing go through
// these routes so the free / Premium limit holds.

const router = Router();
const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { realtime: { transport: ws as any } });

const COLS = 'id, name, levers, started_on, start_holdings, created_at';
const missing = (e: any) => /relation .*mirrors.* does not exist|Could not find the table/i.test(e?.message ?? '');
const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

async function limit(req: any) {
  return limitFor(await getPlatformSettings(), 'mirrors', !!req.isPremium);
}

async function list(userId: string): Promise<MirrorRow[]> {
  const { data, error } = await supabase.from('mirrors').select(COLS).eq('user_id', userId).order('created_at');
  if (error) throw error;
  return (data ?? []) as MirrorRow[];
}

// ── GET /api/mirrors ── your mirrors with their replay and race results ──────
router.get('/', requireAuth, async (req: any, res) => {
  try {
    const mirrors = await list(req.user.id);
    const { results, setup } = await runMirrors(supabase, req.user.id, mirrors);
    res.json({ mirrors: results, setup, limit: await limit(req), premium: !!req.isPremium });
  } catch (e: any) {
    if (missing(e)) return res.status(503).json({ error: 'Mirrors need the mirrors migration run in Supabase first.' });
    console.error('[mirrors] list failed:', e?.message ?? e);
    res.status(500).json({ error: "Couldn't work out your mirrors just now. Please try again." });
  }
});

// ── POST /api/mirrors ── a new mirror; the race starts today ─────────────────
router.post('/', requireAuth, async (req: any, res) => {
  const userId: string = req.user.id;
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Give the mirror a name.' });
  try {
    const [mirrors, max] = await Promise.all([list(userId), limit(req)]);
    if (max > 0 && mirrors.length >= max) {
      return res.status(403).json({ error: req.isPremium ? `You can have up to ${max} mirrors. Remove one to add another.` : `Free accounts have ${max} mirror. Fennec Premium has up to 5.` });
    }
    const { data, error } = await supabase.from('mirrors').insert({
      user_id: userId, name, levers: cleanLevers(req.body?.levers), started_on: nzDate(), start_holdings: await currentHoldings(supabase, userId),
    }).select(COLS).single();
    if (error) throw error;
    res.json(data);
  } catch (e: any) {
    if (missing(e)) return res.status(503).json({ error: 'Mirrors need the mirrors migration run in Supabase first.' });
    console.error('[mirrors] add failed:', e?.message ?? e);
    res.status(500).json({ error: "Couldn't save the mirror. Please try again." });
  }
});

// ── PATCH /api/mirrors/:id ── rename, change levers, or restart the race ─────
router.patch('/:id', requireAuth, async (req: any, res) => {
  const userId: string = req.user.id;
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (req.body?.name !== undefined) {
    const name = cleanName(req.body.name);
    if (!name) return res.status(400).json({ error: 'Give the mirror a name.' });
    patch.name = name;
  }
  if (req.body?.levers !== undefined) patch.levers = cleanLevers(req.body.levers);
  if (req.body?.restart) { patch.started_on = nzDate(); patch.start_holdings = await currentHoldings(supabase, userId); }
  // New choices or a fresh start: the next check starts the lead tracking again, so it can't announce a jump the person caused.
  if (req.body?.levers !== undefined || req.body?.restart) { patch.last_race_delta = null; patch.last_week_delta = null; }
  const { data, error } = await supabase.from('mirrors').update(patch).eq('id', req.params.id).eq('user_id', userId).select(COLS).maybeSingle();
  if (error) { console.error('[mirrors] update failed:', error.message); return res.status(500).json({ error: "Couldn't save the change. Please try again." }); }
  if (!data) return res.status(404).json({ error: "That mirror wasn't found." });
  res.json(data);
});

// ── DELETE /api/mirrors/:id ──────────────────────────────────────────────────
router.delete('/:id', requireAuth, async (req: any, res) => {
  const { error } = await supabase.from('mirrors').delete().eq('id', req.params.id).eq('user_id', req.user.id);
  if (error) { console.error('[mirrors] delete failed:', error.message); return res.status(500).json({ error: "Couldn't remove the mirror. Please try again." }); }
  res.json({ ok: true });
});

// ── POST /api/mirrors/ideas ── Fennec suggests mirrors to try (services/mirrorIdeas.ts) ──
// Counts toward the daily AI allowance.
router.post('/ideas', requireAuth, async (req: any, res) => {
  const wish = String(req.body?.wish ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  try {
    const { setup } = await runMirrors(supabase, req.user.id, []);
    if (!await checkAndIncrementUsage(req, res)) return;
    const settings = await getPlatformSettings();
    const ideas = await suggestMirrors(setup, wish, prompt => complete({
      model: modelFor(settings, 'helper', !!req.isPremium), maxTokens: 1500, messages: [{ role: 'user', content: prompt }], apiKey: req.user.user_metadata?.anthropic_key,
    }));
    if (!ideas.length) return res.status(502).json({ error: "Fennec couldn't come up with ideas just now. Please try again." });
    res.json({ ideas });
  } catch (e: any) {
    if (e instanceof IdeasError) return res.status(502).json({ error: e.message });
    console.error('[mirrors] ideas failed:', e?.message ?? e);
    if (!res.headersSent) res.status(500).json({ error: "Couldn't get ideas just now. Please try again." });
  }
});

export default router;
