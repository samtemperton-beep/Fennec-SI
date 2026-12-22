import { Router } from 'express';
import { randomInt } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { requireAuth } from '../middleware/auth';
import { notify, prefsFor } from '../services/notify';
import { nzDate } from '../services/snapshots';
import { PRESETS, cleanRules, SWAP_WEEKS } from '../services/leagueRules';
import { addDays, endDate, lockTime, swapPeriod } from '../services/leagueEngine';
import { LEAGUE_COLS, MAX_LEAGUES, MAX_MEMBERS, checkSwap, checkTeam, membersOf, niceDate, playing, stateOf, swapsOf, tableFor, type LeagueRow, type MemberRow } from '../services/leagues';

// Leagues (services/leagues.ts): friends each pick a team of shares with the
// same pretend budget. Pretend money only: there is deliberately no way to
// enter a real stake here.

const router = Router();
const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_KEY!, { realtime: { transport: ws as any } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z2-9]{10}$/;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const newCode = () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

class Refused extends Error { constructor(public status: number, message: string) { super(message); } }

/** Runs a route, turning a Refused into its message and anything else into a plain apology. */
const route = (what: string, fn: (req: any) => Promise<unknown>) => async (req: any, res: any) => {
  try { res.json(await fn(req)); }
  catch (e: any) {
    if (e instanceof Refused) return res.status(e.status).json({ error: e.message });
    if (/relation .*league.* does not exist|Could not find the table/i.test(e?.message ?? '')) return res.status(503).json({ error: 'Leagues need leagues_migration.sql run in Supabase first.' });
    console.error(`[leagues] ${what} failed:`, e?.message ?? e);
    res.status(500).json({ error: `Couldn't ${what} just now. Please try again.` });
  }
};

async function getLeague(id: unknown): Promise<LeagueRow> {
  if (!UUID.test(String(id))) throw new Refused(404, "That league wasn't found.");
  const { data, error } = await supabase.from('leagues').select(LEAGUE_COLS).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Refused(404, "That league wasn't found.");
  return data as LeagueRow;
}
/** The league and its members, only for someone who's in it. */
async function forMember(req: any) {
  const league = await getLeague(req.params.id);
  const members = await membersOf(supabase, [league.id]);
  const me = members.find(m => m.user_id === req.user.id && !m.left_at);
  if (!me) throw new Refused(404, "That league wasn't found."); // same as not existing
  return { league, members, me, state: stateOf(league, members) };
}
async function forOwner(req: any) {
  const x = await forMember(req);
  if (x.league.owner_id !== req.user.id) throw new Refused(403, 'Only the person who made the league can do that.');
  return x;
}
async function activeLeagues(userId: string): Promise<number> {
  const { data, error } = await supabase.from('league_members').select('league_id, leagues!inner(finished_at)').eq('user_id', userId).is('left_at', null).is('leagues.finished_at', null);
  if (error) throw error;
  return data?.length ?? 0;
}
async function checkRoom(userId: string) {
  if (await activeLeagues(userId) >= MAX_LEAGUES) throw new Refused(403, `You can be in up to ${MAX_LEAGUES} leagues at once.`);
}
function checkStart(raw: unknown): string {
  const d = String(raw ?? '');
  const today = nzDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || d <= today) throw new Refused(400, 'Choose a start date from tomorrow on.');
  if (d > addDays(today, 60)) throw new Refused(400, 'Choose a start date in the next 60 days.');
  return d;
}
async function tell(userId: string, n: { type: string; title: string; body: string; link: string; key: string }) {
  try { if ((await prefsFor(userId)).league_alerts) await notify(userId, n); } catch { /* the action itself worked */ }
}

async function create(userId: string, name: string, rules: LeagueRow['rules'], starts_on: string): Promise<LeagueRow> {
  const { data, error } = await supabase.from('leagues').insert({ owner_id: userId, name, rules, starts_on, ends_on: endDate(starts_on, rules.weeks), invite_code: newCode() }).select(LEAGUE_COLS).single();
  if (error) throw error;
  const { error: joinError } = await supabase.from('league_members').insert({ league_id: data.id, user_id: userId });
  if (joinError) { await supabase.from('leagues').delete().eq('id', data.id); throw joinError; }
  return data as LeagueRow;
}

// GET /api/leagues: the ones you're in, and the ready-made rules.
router.get('/', requireAuth, route('load your leagues', async req => {
  const { data, error } = await supabase.from('league_members').select(`left_at, leagues(${LEAGUE_COLS})`).eq('user_id', req.user.id).is('left_at', null);
  if (error) throw error;
  const leagues = (data ?? []).map((r: any) => r.leagues as LeagueRow).filter(Boolean);
  const members = await membersOf(supabase, leagues.map(l => l.id));
  const rows = await Promise.all(leagues.map(async l => {
    const ms = members.filter(m => m.league_id === l.id);
    const state = stateOf(l, ms);
    let mine: { rank: number; gain_pct: number; of: number } | null = null;
    if (state !== 'open' && state !== 'waiting') {
      try {
        const { table } = await tableFor(supabase, l, ms, l.results ? [] : await swapsOf(supabase, l.id));
        const s = table.standings.find(x => x.user_id === req.user.id);
        if (s) mine = { rank: s.rank, gain_pct: s.gain_pct, of: table.standings.length };
      } catch (e: any) { console.error('[leagues] table failed:', e?.message ?? e); } // the list still shows
    }
    const here = ms.filter(m => !m.left_at);
    return { id: l.id, name: l.name, preset: l.rules.preset, state, starts_on: l.starts_on, ends_on: l.ends_on, people: here.length, picked: ms.some(m => m.user_id === req.user.id && m.picks.length > 0), mine };
  }));
  const order = { live: 0, finishing: 0, waiting: 1, open: 1, finished: 2 };
  rows.sort((a, b) => order[a.state] - order[b.state] || (a.state === 'finished' ? b.ends_on.localeCompare(a.ends_on) : a.starts_on.localeCompare(b.starts_on)));
  return { leagues: rows, presets: PRESETS, today: nzDate(), max: MAX_LEAGUES, swap_weeks: SWAP_WEEKS };
}));

// POST /api/leagues { name, rules, starts_on }
router.post('/', requireAuth, route('make the league', async req => {
  const name = cleanName(req.body?.name);
  if (!name) throw new Refused(400, 'Give the league a name.');
  const { rules, error } = cleanRules(req.body?.rules);
  if (!rules) throw new Refused(400, error!);
  const starts_on = checkStart(req.body?.starts_on);
  await checkRoom(req.user.id);
  return { id: (await create(req.user.id, name, rules, starts_on)).id };
}));

// ── Invites ──────────────────────────────────────────────────────────────────

async function byCode(raw: unknown) {
  const code = String(raw ?? '').trim().toUpperCase();
  const { data, error } = CODE.test(code) ? await supabase.from('leagues').select(LEAGUE_COLS).eq('invite_code', code).maybeSingle() : { data: null, error: null };
  if (error) throw error;
  if (!data) throw new Refused(404, "That invite doesn't work any more. Ask your friend for a new link.");
  const league = data as LeagueRow;
  const members = await membersOf(supabase, [league.id]);
  return { league, members, state: stateOf(league, members) };
}

// GET /api/leagues/invite/:code: what you'd be joining.
router.get('/invite/:code', requireAuth, route('open that invite', async req => {
  const { league, members, state } = await byCode(req.params.code);
  const here = members.filter(m => !m.left_at);
  const { data: owner } = league.owner_id ? await supabase.from('profiles').select('username').eq('id', league.owner_id).maybeSingle() : { data: null };
  return {
    id: league.id, name: league.name, rules: league.rules, starts_on: league.starts_on, ends_on: league.ends_on, owner: owner?.username ?? null,
    people: here.length, state, joined: here.some(m => m.user_id === req.user.id), full: here.length >= MAX_MEMBERS,
  };
}));

router.post('/invite/:code/join', requireAuth, route('join the league', async req => {
  const { league, members, state } = await byCode(req.params.code);
  const mine = members.find(m => m.user_id === req.user.id);
  if (mine && !mine.left_at) return { id: league.id };
  if (state !== 'open' && state !== 'waiting') throw new Refused(400, 'This league has already started, so nobody new can join.');
  if (members.filter(m => !m.left_at).length >= MAX_MEMBERS) throw new Refused(400, `This league is full (${MAX_MEMBERS} people).`);
  await checkRoom(req.user.id);
  const { error } = await supabase.from('league_members').upsert({ league_id: league.id, user_id: req.user.id, left_at: null, picks: [], picked_at: null, joined_at: new Date().toISOString() }, { onConflict: 'league_id,user_id' });
  if (error) throw error;
  if (league.owner_id && league.owner_id !== req.user.id) {
    const { data: p } = await supabase.from('profiles').select('username').eq('id', req.user.id).maybeSingle();
    await tell(league.owner_id, { type: 'league_joined', title: `${p?.username || 'Someone'} joined “${league.name}”`, body: `That's ${members.filter(m => !m.left_at).length + 1} of you so far. It starts on ${niceDate(league.starts_on)}.`, link: `/app/leagues/${league.id}`, key: `league-joined-${league.id}-${req.user.id}` });
  }
  return { id: league.id };
}));

// ── One league ───────────────────────────────────────────────────────────────

router.get('/:id', requireAuth, route('load the league', async req => {
  const { league, members, me, state } = await forMember(req);
  const started = state !== 'open' && state !== 'waiting';
  const swaps = started ? await swapsOf(supabase, league.id) : [];
  const result = started ? await tableFor(supabase, league, members, swaps) : null;
  const ids = [...new Set([...members.map(m => m.user_id), ...(result?.table.standings.map(s => s.user_id) ?? [])])];
  const { data: profiles, error } = await supabase.from('profiles').select('id, username, avatar_color, avatar_emoji, avatar_url').in('id', ids);
  if (error) throw error;
  const person = (id: string) => {
    const p: any = profiles?.find((x: any) => x.id === id);
    return { id, name: p ? p.username || 'Fennec member' : 'Former member', avatarColor: p?.avatar_color ?? undefined, avatarEmoji: p?.avatar_emoji ?? undefined, avatarUrl: p?.avatar_url ?? undefined };
  };
  const period = swapPeriod(league.starts_on, nzDate());
  const isOwner = league.owner_id === req.user.id;
  return {
    id: league.id, name: league.name, rules: league.rules, state: result?.final ? 'finished' : state, starts_on: league.starts_on, ends_on: league.ends_on,
    locks_at: new Date(lockTime(league.starts_on)).toISOString(), today: nzDate(),
    me: req.user.id, unnamed: !profiles?.find((p: any) => p.id === req.user.id)?.username, is_owner: isOwner, owner_id: league.owner_id, max_people: MAX_MEMBERS,
    invite_code: started ? null : league.invite_code,
    people: ids.map(person),
    // Before the start only whether someone has picked is sent, never what.
    members: members.filter(m => !m.left_at).map(m => ({ user_id: m.user_id, picked: m.picks.length > 0 })),
    my_picks: me.picks,
    swaps: swaps.map(s => ({ user_id: s.user_id, sold: s.sold, bought: s.bought, made_at: s.made_at })),
    swaps_left: state === 'live' && me.picks.length ? Math.max(0, league.rules.swaps - swaps.filter(s => s.user_id === req.user.id && s.period === period).length) : 0,
    swaps_renew_on: addDays(league.starts_on, (period + 1) * SWAP_WEEKS * 7), swap_weeks: SWAP_WEEKS,
    table: result?.table ?? null, unpriced: result?.unpriced ?? [],
  };
}));

// PATCH /api/leagues/:id { name?, starts_on? }: the owner, before it starts. Rules don't change once made.
router.patch('/:id', requireAuth, route('save the change', async req => {
  const { league, members, state } = await forOwner(req);
  if (state !== 'open' && state !== 'waiting') throw new Refused(400, "The league has started, so it can't be changed.");
  const patch: Record<string, unknown> = {};
  if (req.body?.name !== undefined) { patch.name = cleanName(req.body.name); if (!patch.name) throw new Refused(400, 'Give the league a name.'); }
  if (req.body?.starts_on !== undefined && req.body.starts_on !== league.starts_on) { patch.starts_on = checkStart(req.body.starts_on); patch.ends_on = endDate(patch.starts_on as string, league.rules.weeks); }
  if (!Object.keys(patch).length) return { ok: true };
  const { error } = await supabase.from('leagues').update(patch).eq('id', league.id);
  if (error) throw error;
  // A fresh start has no swaps yet (there can be some if a running league lost its players).
  if (patch.starts_on) await supabase.from('league_swaps').delete().eq('league_id', league.id);
  if (patch.starts_on) for (const m of members.filter(m => !m.left_at && m.user_id !== req.user.id))
    await tell(m.user_id, { type: 'league_start', title: `“${patch.name ?? league.name}” has a new start date`, body: `It now starts on ${niceDate(patch.starts_on as string)}. You can change your team until then.`, link: `/app/leagues/${league.id}`, key: `league-moved-${league.id}-${patch.starts_on}` });
  return { ok: true };
}));

router.delete('/:id', requireAuth, route('delete the league', async req => {
  const { league, state } = await forOwner(req);
  if (state !== 'open' && state !== 'waiting') throw new Refused(400, "The league has started, so it can't be deleted. You can leave it.");
  const { error } = await supabase.from('leagues').delete().eq('id', league.id);
  if (error) throw error;
  return { ok: true };
}));

// PUT /api/leagues/:id/team { picks: [{ symbol, weight }] }
router.put('/:id/team', requireAuth, route('save your team', async req => {
  const { league, state } = await forMember(req);
  if (state !== 'open' && state !== 'waiting') throw new Refused(400, 'The league has started, so teams are locked.');
  const { picks, error: bad } = await checkTeam(req.body?.picks, league.rules);
  if (!picks) throw new Refused(400, bad!);
  // Checking prices takes a moment, so make sure midnight hasn't passed meanwhile.
  if (state === 'open' && Date.now() >= lockTime(league.starts_on)) throw new Refused(400, 'The league has just started, so teams are locked.');
  if (state === 'waiting' && league.owner_id) {
    const others = playing(await membersOf(supabase, [league.id])).filter(m => m.user_id !== req.user.id);
    if (others.length) throw new Refused(400, 'This league needs a new start date before more teams can be picked.');
  }
  const { error } = await supabase.from('league_members').update({ picks, picked_at: new Date().toISOString() }).eq('league_id', league.id).eq('user_id', req.user.id);
  if (error) throw error;
  return { ok: true };
}));

// POST /api/leagues/:id/swaps { sold, bought }
router.post('/:id/swaps', requireAuth, route('make the swap', async req => {
  const { league, me, state } = await forMember(req);
  if (state !== 'live') throw new Refused(400, 'Swaps are only open while the league is running.');
  if (!me.picks.length) throw new Refused(400, "You don't have a team in this league.");
  const mine = (await swapsOf(supabase, league.id)).filter(s => s.user_id === req.user.id);
  const { error: bad, ...swap } = await checkSwap(league, me, mine, req.body?.sold, req.body?.bought);
  if (bad) throw new Refused(400, bad);
  const { error } = await supabase.from('league_swaps').insert({ league_id: league.id, user_id: req.user.id, ...swap });
  if (error?.code === '23505') throw new Refused(409, 'That swap was already sent.');
  if (error) throw error;
  return { ok: true };
}));

router.post('/:id/leave', requireAuth, route('leave the league', async req => {
  const { league, state } = await forMember(req);
  const before = state === 'open' || state === 'waiting';
  if (before && league.owner_id === req.user.id) throw new Refused(400, 'You made this league, so delete it instead.');
  const q = before
    ? supabase.from('league_members').delete()
    : supabase.from('league_members').update({ left_at: new Date().toISOString() });
  const { error } = await q.eq('league_id', league.id).eq('user_id', req.user.id);
  if (error) throw error;
  return { ok: true };
}));

// DELETE /api/leagues/:id/members/:userId: the owner, before it starts. The invite link changes so they can't rejoin with it.
router.delete('/:id/members/:userId', requireAuth, route('remove them', async req => {
  const { league, members, state } = await forOwner(req);
  if (state !== 'open' && state !== 'waiting') throw new Refused(400, "The league has started, so people can't be removed.");
  const who = members.find((m: MemberRow) => m.user_id === req.params.userId);
  if (!who || who.user_id === req.user.id) throw new Refused(400, "They're not someone you can remove.");
  const { error } = await supabase.from('leagues').update({ invite_code: newCode() }).eq('id', league.id);
  if (error) throw error;
  const { error: gone } = await supabase.from('league_members').delete().eq('league_id', league.id).eq('user_id', who.user_id);
  if (gone) throw gone;
  return { ok: true };
}));

// POST /api/leagues/:id/rematch { starts_on }: the same rules again; everyone who played is sent the invite.
router.post('/:id/rematch', requireAuth, route('set up the rematch', async req => {
  const { league, members } = await forMember(req);
  if (!league.results) throw new Refused(400, "The league hasn't finished yet.");
  const starts_on = checkStart(req.body?.starts_on);
  await checkRoom(req.user.id);
  const again = await create(req.user.id, league.name, league.rules, starts_on);
  const { data: p } = await supabase.from('profiles').select('username').eq('id', req.user.id).maybeSingle();
  for (const m of members.filter(m => !m.left_at && m.user_id !== req.user.id))
    await tell(m.user_id, { type: 'league_joined', title: `${p?.username || 'A friend'} wants a rematch of “${league.name}”`, body: `Same rules, starting on ${niceDate(starts_on)}. Open this to join.`, link: `/app/leagues?join=${again.invite_code}`, key: `league-rematch-${again.id}` });
  return { id: again.id };
}));

export default router;
