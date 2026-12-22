import { Router } from 'express';
import { randomInt } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { requireAuth } from '../middleware/auth';
import { notify, prefsFor } from '../services/notify';
import { nzDate } from '../services/snapshots';
import { PRESETS, cleanRules, SWAP_WEEKS } from '../services/leagueRules';
import { addDays, endDate, lockTime, swapPeriod } from '../services/leagueEngine';
import { advanceDraft, currentTurn, draftPicksOf, poolSize, shuffle, turns, type DraftNews } from '../services/leagueDraft';
import { emailAdmins, escapeHtml } from '../services/adminEmail';
import { loadListings } from '../services/leaguePrices';
import { toSymbol } from '../services/mirrorPortfolios';
import { marksOf, realHoldings, viewMarks } from '../services/leagueReal';
import { LEAGUE_COLS, MAX_LEAGUES, MAX_MEMBERS, checkSwap, checkTeam, draftNews, membersOf, niceDate, notAllowed, notStarted, playing, stateOf, swapsOf, tableFor, teamSymbols, type LeagueRow, type MemberRow } from '../services/leagues';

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
    if (/relation .*league.* does not exist|column .* does not exist|Could not find the table/i.test(e?.message ?? '')) return res.status(503).json({ error: 'Leagues need leagues_migration.sql, leagues_extras_migration.sql and leagues_real_shares_migration.sql run in Supabase first.' });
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
/** Draft news as notifications, for people who have them on. */
const news = (l: LeagueRow, members: MemberRow[]): DraftNews => draftNews(l, members, () => true, tell);

/** The league and its members, only for someone who's in it. */
async function forMember(req: any) {
  const found = await getLeague(req.params.id);
  const there = await membersOf(supabase, [found.id]);
  if (!there.some(m => m.user_id === req.user.id && !m.left_at)) throw new Refused(404, "That league wasn't found.");
  const { league, members, picks } = await advanceDraft(supabase, found, there, news(found, there));
  const me = members.find(m => m.user_id === req.user.id && !m.left_at);
  if (!me) throw new Refused(404, "That league wasn't found."); // same as not existing
  return { league, members, me, draftPicks: picks, state: stateOf(league, members) };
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
  const rows = await Promise.all(leagues.map(async found => {
    const { league: l, members: ms, picks } = await advanceDraft(supabase, found, members.filter(m => m.league_id === found.id), news(found, members.filter(m => m.league_id === found.id)));
    const state = stateOf(l, ms);
    let mine: { rank: number; gain_pct: number; of: number } | null = null;
    if (!notStarted(state)) {
      try {
        const { table } = await tableFor(supabase, l, ms, l.results ? [] : await swapsOf(supabase, l.id));
        const s = table.standings.find(x => x.user_id === req.user.id);
        if (s) mine = { rank: s.rank, gain_pct: s.gain_pct, of: table.standings.length };
      } catch (e: any) { console.error('[leagues] table failed:', e?.message ?? e); } // the list still shows
    }
    const here = ms.filter(m => !m.left_at);
    return { id: l.id, name: l.name, preset: l.rules.preset, state, starts_on: l.starts_on, ends_on: l.ends_on, people: here.length, draft: !!l.rules.draft, my_turn: state === 'drafting' && currentTurn(l, ms, picks)?.user_id === req.user.id, unread: await unread(l.id, ms.find(m => m.user_id === req.user.id)!), picked: ms.some(m => m.user_id === req.user.id && m.picks.length > 0), mine };
  }));
  const order = { live: 0, finishing: 0, drafting: 0, ready: 1, waiting: 1, open: 1, finished: 2 };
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

// GET /api/leagues/record: every finished league you played, and how you went against each friend.
router.get('/record', requireAuth, route('load your record', async req => {
  const { data, error } = await supabase.from('league_members').select('leagues!inner(id, name, rules, ends_on, finished_at, standings:results->standings)').eq('user_id', req.user.id).is('left_at', null).not('leagues.finished_at', 'is', null);
  if (error) throw error;
  const games = (data ?? []).map((r: any) => r.leagues)
    .map((l: any) => ({ id: l.id, name: l.name, ended: l.ends_on, entry: l.rules.entry, table: (l.standings ?? []).map((s: any) => ({ user_id: s.user_id, rank: s.rank, gain_pct: s.gain_pct, payout: s.payout, weeks_won: s.weeks_won })) }))
    .filter(g => g.table.length > 1 && g.table.some((s: any) => s.user_id === req.user.id))
    .sort((a, b) => b.ended.localeCompare(a.ended));
  const ids = [...new Set(games.flatMap(g => g.table.map((s: any) => s.user_id as string)))];
  const { data: profiles } = ids.length ? await supabase.from('profiles').select('id, username, avatar_color, avatar_emoji, avatar_url').in('id', ids) : { data: [] };
  return { me: req.user.id, games, people: ids.map(id => {
    const p: any = profiles?.find((x: any) => x.id === id);
    return { id, name: p ? p.username || 'Fennec member' : 'Former member', avatarColor: p?.avatar_color ?? undefined, avatarEmoji: p?.avatar_emoji ?? undefined, avatarUrl: p?.avatar_url ?? undefined };
  }) };
}));

// ── Real shares ──────────────────────────────────────────────────────────────
// Your own shares, marked as belonging to a league. Only ever sent to you.

const MAX_REAL = 50;

// GET /api/leagues/real: your leagues, what you hold and what's marked.
router.get('/real', requireAuth, route('load your league investments', async req => {
  const { data, error } = await supabase.from('league_members').select(`picks, left_at, leagues(${LEAGUE_COLS})`).eq('user_id', req.user.id).is('left_at', null);
  if (error) throw error;
  const mine = (data ?? []).filter((r: any) => r.leagues) as any[];
  if (!mine.length) return { leagues: [], holdings: [], marks: [] };
  const [holdings, all, swaps] = await Promise.all([
    realHoldings(supabase, req.user.id), marksOf(supabase, req.user.id),
    supabase.from('league_swaps').select('league_id, sold, bought, made_at').eq('user_id', req.user.id).order('made_at'),
  ]);
  if (swaps.error) throw swaps.error;
  const marks = await viewMarks(all.filter(m => mine.some(r => r.leagues.id === m.league_id)), holdings);
  return {
    leagues: mine.map(r => ({ id: r.leagues.id, name: r.leagues.name, finished: !!r.leagues.finished_at, team: teamSymbols(r.picks ?? [], (swaps.data ?? []).filter((s: any) => s.league_id === r.leagues.id) as any) })),
    holdings, marks,
  };
}));

// PUT /api/leagues/:id/real/:symbol { shares?, paid? }: blank follows the portfolio.
router.put('/:id/real/:symbol', requireAuth, route('mark those shares', async req => {
  const { league } = await forMember(req);
  const symbol = toSymbol(req.params.symbol);
  const held = symbol ? (await realHoldings(supabase, req.user.id, async () => new Map())).find(h => h.symbol === symbol) : undefined;
  if (!symbol || !held) throw new Refused(400, "That share isn't in your portfolio. Add it there first.");
  const blank = (v: unknown) => v == null || v === '';
  const shares = blank(req.body?.shares) ? null : Number(req.body.shares);
  const paid = blank(req.body?.paid) ? null : Number(req.body.paid);
  if (shares != null && !(shares > 0)) throw new Refused(400, 'Enter how many shares to count.');
  if (shares != null && shares > held.shares + 1e-6) throw new Refused(400, `You hold ${Number(held.shares.toFixed(4))} ${symbol}, so you can't count more than that.`);
  if (paid != null && !(paid >= 0 && paid < 1e9)) throw new Refused(400, 'Enter what you paid for each share.');
  const marks = (await marksOf(supabase, req.user.id)).filter(m => m.league_id === league.id);
  if (marks.length >= MAX_REAL && !marks.some(m => m.symbol === symbol)) throw new Refused(400, `You can mark up to ${MAX_REAL} shares in a league.`);
  const { error } = await supabase.from('league_real_shares').upsert({ league_id: league.id, user_id: req.user.id, symbol, shares, paid }, { onConflict: 'league_id,user_id,symbol' });
  if (error) throw error;
  return { ok: true };
}));

// Takes the mark off. The shares stay in the portfolio.
router.delete('/:id/real/:symbol', requireAuth, route('take that off', async req => {
  const { league } = await forMember(req);
  const { error } = await supabase.from('league_real_shares').delete().eq('league_id', league.id).eq('user_id', req.user.id).eq('symbol', String(req.params.symbol).toUpperCase());
  if (error) throw error;
  return { ok: true };
}));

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
  if (state === 'drafting' || state === 'ready') throw new Refused(400, 'The draft for this league has already begun, so nobody new can join.');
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

/** The draft as the page shows it: who picks when, what's gone, and whose go it is. */
function draftView(league: LeagueRow, members: MemberRow[], picks: Awaited<ReturnType<typeof draftPicksOf>>) {
  const now = currentTurn(league, members, picks);
  return {
    done: !!league.draft!.done, order: league.draft!.order, turns: turns(league.draft!.order, league.rules.max_picks),
    picks: picks.map(p => ({ n: p.n, user_id: p.user_id, symbol: p.symbol, auto: p.auto })),
    now: now && !league.draft!.done ? { n: now.n, user_id: now.user_id, deadline: new Date(now.deadline).toISOString() } : null,
  };
}

// POST /api/leagues/:id/draft: the owner draws the order and starts it. Nobody can join after this.
router.post('/:id/draft', requireAuth, route('start the draft', async req => {
  const { league, members, state } = await forOwner(req);
  if (!league.rules.draft) throw new Refused(400, "This league doesn't have a draft.");
  if (state === 'waiting') throw new Refused(400, 'Choose a new start date first.');
  if (state !== 'open') throw new Refused(400, 'The draft has already begun.');
  const here = members.filter(m => !m.left_at);
  if (here.length < 2) throw new Refused(400, 'A draft needs at least two people.');
  if (here.length * league.rules.max_picks > poolSize(league.rules.markets)) throw new Refused(400, `That's too many picks for ${league.rules.markets.join(' and ')}: ${here.length} people with ${league.rules.max_picks} each. Fewer people, please.`);
  const draft = { started_at: new Date().toISOString(), order: shuffle(here.map(m => m.user_id)) };
  const { data, error } = await supabase.from('leagues').update({ draft }).eq('id', league.id).is('draft', null).select('id');
  if (error) throw error;
  if (!data?.length) throw new Refused(400, 'The draft has already begun.');
  await news({ ...league, draft }, here)({ kind: 'turn', user_id: draft.order[0], n: 0 });
  for (const [i, id] of draft.order.entries()) if (i > 0 && id !== req.user.id)
    await tell(id, { type: 'league_draft', title: `The draft for “${league.name}” has begun`, body: `You pick number ${i + 1}. Add shares to your wish list in case your time runs out.`, link: `/app/leagues/${league.id}`, key: `league-draft-start-${league.id}` });
  return { ok: true };
}));

// POST /api/leagues/:id/draft/pick { n, symbol }
router.post('/:id/draft/pick', requireAuth, route('make that pick', async req => {
  const { league, members, state, draftPicks } = await forMember(req);
  if (state !== 'drafting') throw new Refused(400, "The draft isn't running.");
  const turn = currentTurn(league, members, draftPicks);
  if (!turn || turn.user_id !== req.user.id || turn.n !== Number(req.body?.n)) throw new Refused(409, "It isn't your turn. If your time ran out, Fennec picked for you.");
  const symbol = toSymbol(req.body?.symbol);
  if (!symbol) throw new Refused(400, 'Choose a US, NZX or ASX listing.');
  if (draftPicks.some(p => p.symbol === symbol)) throw new Refused(409, `${symbol} has already been taken.`);
  const bad = notAllowed(symbol, league.rules, await loadListings([symbol]));
  if (bad) throw new Refused(400, bad);
  const { error } = await supabase.from('league_draft_picks').insert({ league_id: league.id, n: turn.n, user_id: req.user.id, symbol });
  if (error?.code === '23505') throw new Refused(409, 'Your time just ran out, so Fennec picked for you.');
  if (error) throw error;
  // Finish the draft if that was the last pick, otherwise tell the next person.
  const after = await advanceDraft(supabase, league, members, news(league, members));
  const next = after.league.draft?.done ? null : currentTurn(after.league, after.members, after.picks);
  if (next && next.user_id !== req.user.id) await news(league, members)({ kind: 'turn', user_id: next.user_id, n: next.n });
  return { ok: true };
}));

// PUT /api/leagues/:id/wishlist { symbols }: private; Fennec picks from it if your turn runs out.
router.put('/:id/wishlist', requireAuth, route('save your wish list', async req => {
  const { league, state } = await forMember(req);
  if (!league.rules.draft || (state !== 'open' && state !== 'drafting' && state !== 'waiting')) throw new Refused(400, "Wish lists are for a draft that hasn't finished.");
  const raw = Array.isArray(req.body?.symbols) ? req.body.symbols : [];
  const wishlist = [...new Set(raw.map((s: unknown) => toSymbol(s)).filter(Boolean))].slice(0, 30);
  const { error } = await supabase.from('league_members').update({ wishlist }).eq('league_id', league.id).eq('user_id', req.user.id);
  if (error) throw error;
  return { wishlist };
}));

// ── Chat ─────────────────────────────────────────────────────────────────────

const CHAT_SHOWN = 100;
const WATCHING_MS = 2 * 60_000;

async function blockedBy(userId: string): Promise<string[]> {
  const { data } = await supabase.from('user_blocks').select('blocked_id').eq('blocker_id', userId);
  return (data ?? []).map((b: any) => b.blocked_id as string);
}
/** Messages from other people since you last looked (99 at most). */
async function unread(leagueId: string, me: MemberRow): Promise<number> {
  const { data } = await supabase.from('league_messages').select('user_id').eq('league_id', leagueId).neq('user_id', me.user_id).gt('created_at', me.chat_read_at ?? me.joined_at).limit(99);
  return data?.length ?? 0;
}
async function messagesFor(leagueId: string, userId: string) {
  const [{ data, error }, blocked] = await Promise.all([
    supabase.from('league_messages').select('id, user_id, body, created_at').eq('league_id', leagueId).order('created_at', { ascending: false }).limit(CHAT_SHOWN),
    blockedBy(userId),
  ]);
  if (error) throw error;
  return (data ?? []).filter((m: any) => !blocked.includes(m.user_id)).reverse();
}

// GET /api/leagues/:id/chat: the latest messages, and marks them as read.
router.get('/:id/chat', requireAuth, route('load the chat', async req => {
  const { league } = await forMember(req);
  const messages = await messagesFor(league.id, req.user.id);
  await supabase.from('league_members').update({ chat_read_at: new Date().toISOString() }).eq('league_id', league.id).eq('user_id', req.user.id);
  return { messages };
}));

router.post('/:id/chat', requireAuth, route('send that', async req => {
  const { league, members } = await forMember(req);
  const body = String(req.body?.body ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!body) throw new Refused(400, 'Write something first.');
  if (body.length > 500) throw new Refused(400, 'Keep it to 500 characters.');
  const { data: recent } = await supabase.from('league_messages').select('id').eq('user_id', req.user.id).gt('created_at', new Date(Date.now() - 60_000).toISOString()).limit(15);
  if ((recent?.length ?? 0) >= 15) throw new Refused(429, 'Slow down a little and try again in a minute.');
  const { error } = await supabase.from('league_messages').insert({ league_id: league.id, user_id: req.user.id, body });
  if (error) throw error;
  await supabase.from('league_members').update({ chat_read_at: new Date().toISOString() }).eq('league_id', league.id).eq('user_id', req.user.id);
  // One notification a day each, and none for people who are looking at it now or have blocked the sender.
  const { data: p } = await supabase.from('profiles').select('username').eq('id', req.user.id).maybeSingle();
  const { data: blocks } = await supabase.from('user_blocks').select('blocker_id').eq('blocked_id', req.user.id);
  for (const m of members.filter(m => !m.left_at && m.user_id !== req.user.id)) {
    if (m.chat_read_at && Date.now() - Date.parse(m.chat_read_at) < WATCHING_MS) continue;
    if (blocks?.some((b: any) => b.blocker_id === m.user_id)) continue;
    await tell(m.user_id, { type: 'league_chat', title: `${p?.username || 'Someone'} in “${league.name}”`, body: body.slice(0, 140), link: `/app/leagues/${league.id}#chat`, key: `league-chat-${league.id}-${nzDate()}` });
  }
  return { messages: await messagesFor(league.id, req.user.id) };
}));

async function getMessage(req: any, leagueId: string) {
  if (!UUID.test(req.params.messageId)) throw new Refused(404, 'That message has gone.');
  const { data, error } = await supabase.from('league_messages').select('id, user_id, body').eq('id', req.params.messageId).eq('league_id', leagueId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Refused(404, 'That message has gone.');
  return data;
}
// Your own messages, or anyone's if you made the league.
router.delete('/:id/chat/:messageId', requireAuth, route('delete that', async req => {
  const { league } = await forMember(req);
  const msg = await getMessage(req, league.id);
  if (msg.user_id !== req.user.id && league.owner_id !== req.user.id) throw new Refused(403, 'You can only delete your own messages.');
  const { error } = await supabase.from('league_messages').delete().eq('id', msg.id);
  if (error) throw error;
  return { ok: true };
}));
router.post('/:id/chat/:messageId/report', requireAuth, route('send that report', async req => {
  const { league } = await forMember(req);
  const msg = await getMessage(req, league.id);
  if (msg.user_id === req.user.id) throw new Refused(400, 'You can delete your own instead.');
  const { data: p } = await supabase.from('profiles').select('username').eq('id', msg.user_id).maybeSingle();
  const problem = await emailAdmins(supabase, {
    subject: 'League chat message reported',
    html: `<p>A message by <strong>${escapeHtml(p?.username ?? 'a member')}</strong> in the league “${escapeHtml(league.name)}” was reported.</p><blockquote>${escapeHtml(msg.body)}</blockquote><p>League ${league.id}, message ${msg.id}, user ${msg.user_id}.</p>`,
  });
  if (problem) throw new Error(problem);
  return { ok: true };
}));

// ── One league, continued ────────────────────────────────────────────────────

router.get('/:id', requireAuth, route('load the league', async req => {
  const { league, members, me, state, draftPicks } = await forMember(req);
  const started = !notStarted(state);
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
    invite_code: state === 'open' || state === 'waiting' ? league.invite_code : null,
    draft: league.draft ? draftView(league, members, draftPicks) : null, wishlist: me.wishlist ?? [], pool: poolSize(league.rules.markets),
    unread: await unread(league.id, me),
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
  if (!notStarted(state)) throw new Refused(400, "The league has started, so it can't be changed.");
  const patch: Record<string, unknown> = {};
  if (req.body?.name !== undefined) { patch.name = cleanName(req.body.name); if (!patch.name) throw new Refused(400, 'Give the league a name.'); }
  if (req.body?.starts_on !== undefined && req.body.starts_on !== league.starts_on) { patch.starts_on = checkStart(req.body.starts_on); patch.ends_on = endDate(patch.starts_on as string, league.rules.weeks); }
  if (!Object.keys(patch).length) return { ok: true };
  // Too few teams were left after a draft, so it's drawn again, and new people can join.
  const redraft = !!patch.starts_on && state === 'waiting' && !!league.draft;
  if (redraft) patch.draft = null;
  const { error } = await supabase.from('leagues').update(patch).eq('id', league.id);
  if (error) throw error;
  if (redraft) {
    await supabase.from('league_draft_picks').delete().eq('league_id', league.id);
    await supabase.from('league_members').update({ picks: [], picked_at: null }).eq('league_id', league.id);
  }
  // A fresh start has no swaps yet (there can be some if a running league lost its players).
  if (patch.starts_on) await supabase.from('league_swaps').delete().eq('league_id', league.id);
  if (patch.starts_on) for (const m of members.filter(m => !m.left_at && m.user_id !== req.user.id))
    await tell(m.user_id, { type: 'league_start', title: `“${patch.name ?? league.name}” has a new start date`, body: `It now starts on ${niceDate(patch.starts_on as string)}. ${redraft ? 'There will be a new draft first.' : league.rules.draft ? '' : 'You can change your team until then.'}`.trim(), link: `/app/leagues/${league.id}`, key: `league-moved-${league.id}-${patch.starts_on}` });
  return { ok: true };
}));

router.delete('/:id', requireAuth, route('delete the league', async req => {
  const { league, state } = await forOwner(req);
  if (!notStarted(state)) throw new Refused(400, "The league has started, so it can't be deleted. You can leave it.");
  const { error } = await supabase.from('leagues').delete().eq('id', league.id);
  if (error) throw error;
  return { ok: true };
}));

// PUT /api/leagues/:id/team { picks: [{ symbol, weight }] }
router.put('/:id/team', requireAuth, route('save your team', async req => {
  const { league, state } = await forMember(req);
  if (league.rules.draft) throw new Refused(400, 'Teams in this league are picked in the draft.');
  if (!notStarted(state)) throw new Refused(400, 'The league has started, so teams are locked.');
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
  const before = notStarted(state);
  if (state === 'drafting') throw new Refused(400, 'You can leave once the draft is finished.');
  if (before && league.owner_id === req.user.id) throw new Refused(400, 'You made this league, so delete it instead.');
  const q = before
    ? supabase.from('league_members').delete()
    : supabase.from('league_members').update({ left_at: new Date().toISOString() });
  const { error } = await q.eq('league_id', league.id).eq('user_id', req.user.id);
  if (error) throw error;
  if (!before) await supabase.from('league_real_shares').delete().eq('league_id', league.id).eq('user_id', req.user.id);
  return { ok: true };
}));

// DELETE /api/leagues/:id/members/:userId: the owner, before it starts. The invite link changes so they can't rejoin with it.
router.delete('/:id/members/:userId', requireAuth, route('remove them', async req => {
  const { league, members, state } = await forOwner(req);
  if (state === 'drafting' || state === 'ready') throw new Refused(400, "The draft has begun, so people can't be removed.");
  if (!notStarted(state)) throw new Refused(400, "The league has started, so people can't be removed.");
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
