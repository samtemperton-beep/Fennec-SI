import Anthropic from '@anthropic-ai/sdk';

// Big buys and Competitions (deals_migration.sql). Claude searches the web for
// current New Zealand prices of something someone is saving for, or for open
// competitions that match what they like, and answers in JSON.
//
// Links are only kept when their site came up in the search itself, so a made-up
// URL never reaches the page. Nothing personal goes into the search: only the
// item, the likes and the region.

export class DealSearchError extends Error {}

// Research across several searches: worth the most capable model. Each run is
// capped at a handful of searches.
const MODEL = 'claude-opus-5-5';
const FALLBACK_MODEL = 'claude-opus-4-8';
const NZ = { type: 'approximate' as const, country: 'NZ', timezone: 'Pacific/Auckland' };

const num = (x: any) => {
  const n = typeof x === 'string' ? Number(x.replace(/[$,\s]|NZD/gi, '')) : Number(x);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};
const str = (x: any, max: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);
/** Like str, but a long text is cut at the end of a sentence rather than mid-word. */
const sentences = (x: any, max: number) => {
  const s = str(x, 4000);
  if (!s || s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return end > max / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
};
const date = (x: any) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? String(x) : null);
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });

/** Runs a search-backed request to the end and returns its text and the sites the search turned up. */
async function search(prompt: string, maxSearches: number): Promise<{ text: string; hosts: Set<string> }> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: prompt }];
  const hosts = new Set<string>();
  let text = '';

  // A long search can pause; sending the turn back lets it carry on.
  for (let turn = 0; turn < 4; turn++) {
    const msg = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: [{ model: FALLBACK_MODEL }],
      output_config: { effort: 'medium' },
      tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: maxSearches, user_location: NZ }],
      messages,
    });
    for (const b of msg.content as any[]) {
      if (b.type === 'text') text += b.text;
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
        for (const r of b.content) { const h = r?.url && hostOf(r.url); if (h) hosts.add(h); }
      }
    }
    if (msg.stop_reason === 'refusal') throw new DealSearchError("Fennec couldn't search for that one.");
    if (msg.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: msg.content as any });
  }
  return { text, hosts };
}

function parse(text: string): any {
  // The answer is the last JSON object; earlier text may be notes between searches.
  const blocks = text.match(/\{[\s\S]*\}/g);
  const candidates = [text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1), ...(blocks ?? []).reverse()];
  for (const c of candidates) { try { return JSON.parse(c); } catch {} }
  throw new DealSearchError("Couldn't make sense of the search just now. Please try again.");
}

/** A link is kept only if it's an ordinary web link on a site the search returned. */
function safeUrl(u: any, hosts: Set<string>): string | null {
  const s = str(u, 600);
  if (!s || !/^https?:\/\//i.test(s)) return null;
  const h = hostOf(s);
  if (!h) return null;
  for (const known of hosts) if (h === known || h.endsWith(`.${known}`) || known.endsWith(`.${h}`)) return s;
  return null;
}

// ── Big buys ────────────────────────────────────────────────────────────────

export interface WatchInput {
  name: string
  details?: string | null
  condition: 'new' | 'used' | 'either'
  region?: string | null
  target_price?: number | null
}

export interface Offer {
  retailer: string; title: string | null; price: number; was_price: number | null
  condition: 'new' | 'used' | null; url: string | null; note: string | null
}

export interface Timing {
  verdict: 'buy_now' | 'wait' | 'either'
  summary: string
  best_months: string[]
  upcoming_sales: { name: string; date: string | null }[]
  typical_price: number | null
}

export async function checkPrices(w: WatchInput): Promise<{ offers: Offer[]; timing: Timing | null }> {
  const condition = w.condition === 'either' ? 'new or second-hand' : w.condition === 'used' ? 'second-hand' : 'new';
  const prompt = `Today is ${today()}. Someone in New Zealand${w.region ? ` (${w.region})` : ''} is saving to buy this and wants the best deal and the best time to buy:

Item: ${w.name}
${w.details ? `What they want: ${w.details}\n` : ''}Condition: ${condition}
${w.target_price ? `Price they're hoping for: $${w.target_price} NZD\n` : ''}
Search New Zealand retailers, dealers and marketplaces (for example PriceSpy NZ, the big NZ retailers, specialist stores, dealer sites, Trade Me) for current prices in NZD of this item or close matches. Prefer listings that show a price. Then say whether now is a good time to buy or whether it's worth waiting, from NZ sale seasons (e.g. Black Friday, Boxing Day, end of financial year in March, end-of-season and new-model runouts, Click Frenzy) and what's normal for this kind of item.

Reply with JSON only, no other text:
{"offers": [{"retailer": store or dealer name, "title": the listing's product name, "price": NZD number including GST, "was_price": number or null, "condition": "new" or "used", "url": the listing's link exactly as found, "note": short detail worth knowing (e.g. "on sale until 8 Dec", "2019, 80,000 km", "includes delivery") or null}],
 "typical_price": the usual NZ price for this item, number or null,
 "timing": {"verdict": "buy_now", "wait" or "either", "summary": two or three plain sentences (under 80 words) on when to buy and why, "best_months": [month names], "upcoming_sales": [{"name": sale or event, "date": YYYY-MM-DD start date or null}]}}

Up to 8 offers, cheapest first. Only include prices you actually saw in the search results, never estimates; leave out anything without a price. Leave out listings outside New Zealand.`;

  const { text, hosts } = await search(prompt, 6);
  const r = parse(text);

  const offers: Offer[] = (Array.isArray(r?.offers) ? r.offers : []).map((o: any) => ({
    retailer: str(o?.retailer, 80),
    title: str(o?.title, 160),
    price: num(o?.price),
    was_price: num(o?.was_price) || null,
    condition: o?.condition === 'new' || o?.condition === 'used' ? o.condition : null,
    url: safeUrl(o?.url, hosts),
    note: str(o?.note, 200),
  })).filter((o: any) => o.retailer && o.price !== null && o.price > 0)
    .sort((a: Offer, b: Offer) => a.price - b.price).slice(0, 8);

  const t = r?.timing;
  const timing: Timing | null = t && typeof t === 'object' ? {
    verdict: ['buy_now', 'wait', 'either'].includes(t.verdict) ? t.verdict : 'either',
    summary: sentences(t.summary, 700) ?? '',
    best_months: (Array.isArray(t.best_months) ? t.best_months : []).map((m: any) => str(m, 20)).filter(Boolean).slice(0, 12),
    upcoming_sales: (Array.isArray(t.upcoming_sales) ? t.upcoming_sales : [])
      .map((s: any) => ({ name: str(s?.name, 60), date: date(s?.date) }))
      .filter((s: any) => s.name && (!s.date || s.date >= today())).slice(0, 6),
    typical_price: num(r?.typical_price),
  } : null;

  return { offers, timing };
}

// ── Competitions ────────────────────────────────────────────────────────────

export interface CompetitionPrefs {
  likes: string[]; avoid: string[]; region: string | null
  min_prize: number; allow_purchase: boolean; allow_social: boolean
}

export interface FoundCompetition {
  title: string; host: string | null; prize: string | null; prize_value: number | null
  closes_on: string | null; url: string
  entry_method: 'form' | 'social' | 'purchase' | 'skill' | 'other' | null
  purchase_required: boolean | null; worth_score: number | null; why: string | null
}

const METHODS = ['form', 'social', 'purchase', 'skill', 'other'];

export async function findCompetitions(p: CompetitionPrefs, alreadyFound: string[] = []): Promise<FoundCompetition[]> {
  if (!p.likes.length) throw new DealSearchError('Add a few things you like first.');
  const rules = [
    p.allow_purchase ? null : 'Leave out any that need a purchase to enter.',
    p.allow_social ? null : 'Leave out any entered by liking, sharing or tagging on social media.',
    p.min_prize > 0 ? `Leave out prizes worth less than $${p.min_prize} NZD.` : null,
    p.avoid.length ? `Leave out anything about: ${p.avoid.join(', ')}.` : null,
  ].filter(Boolean).join(' ');
  const prompt = `Today is ${today()}. Find competitions and giveaways open now to people in New Zealand${p.region ? ` (${p.region})` : ''} that match what this person likes: ${p.likes.join(', ')}.

Search NZ competition listings, brands, retailers, radio stations, magazines and councils. Only include competitions that are open today and that NZ residents can enter. ${rules}
Leave out anything that looks like a scam: asking for bank or card details, a fee to enter, or "you've won" messages.
${alreadyFound.length ? `They've already seen these, so leave them out: ${alreadyFound.slice(0, 40).join(' | ')}\n` : ''}
Score how worth entering each one is from 1 to 10: a good prize for the effort, better odds (local, smaller or skill-based draws), and no purchase or personal-data harvesting score higher.

Reply with JSON only, no other text:
{"competitions": [{"title": short name, "host": who runs it, "prize": what you win, "prize_value": NZD number or null, "closes_on": YYYY-MM-DD or null, "url": the competition's own page exactly as found, "entry_method": "form", "social", "purchase", "skill" or "other", "purchase_required": true or false, "worth_score": 1-10, "why": one sentence on why it's worth it (or the catch)}]}

Up to 10, best first. Only include competitions you actually found in the search results.`;

  const { text, hosts } = await search(prompt, 6);
  const r = parse(text);
  const t = today();
  const seen = new Set<string>();
  return (Array.isArray(r?.competitions) ? r.competitions : []).map((c: any) => {
    const score = Math.round(Number(c?.worth_score));
    return {
      title: str(c?.title, 160),
      host: str(c?.host, 80),
      prize: str(c?.prize, 240),
      prize_value: num(c?.prize_value),
      closes_on: date(c?.closes_on),
      url: safeUrl(c?.url, hosts),
      entry_method: METHODS.includes(c?.entry_method) ? c.entry_method : null,
      purchase_required: typeof c?.purchase_required === 'boolean' ? c.purchase_required : null,
      worth_score: score >= 1 && score <= 10 ? score : null,
      why: str(c?.why, 300),
    };
  }).filter((c: any) => {
    if (!c.title || !c.url || seen.has(c.url)) return false;
    seen.add(c.url);
    if (c.closes_on && c.closes_on < t) return false;
    if (!p.allow_purchase && c.purchase_required) return false;
    if (!p.allow_social && c.entry_method === 'social') return false;
    if (p.min_prize > 0 && c.prize_value !== null && c.prize_value < p.min_prize) return false;
    return true;
  }).slice(0, 10) as FoundCompetition[];
}
