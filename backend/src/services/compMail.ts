import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import dns from 'dns/promises';
import net from 'net';
import { getAccessToken } from '../routes/gmail';

// Competitions mail (competition_entry_migration.sql). Entries use the person's
// Gmail with "+comps" added (you+comps@gmail.com). Through the read-only Gmail
// connection Fennec lists who emails that address, links each sender to a
// competition, keeps their unsubscribe links, and flags possible wins. Only
// headers are read, never bodies.

const supabase: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!,
  { realtime: { transport: ws as any } }
);
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';
export const COMPS_TAG = 'comps';

export class CompMailError extends Error {}

/** you@gmail.com → you+comps@gmail.com */
export function compsAddress(gmail: string | null | undefined): string | null {
  const m = String(gmail ?? '').trim().toLowerCase().match(/^([^@+\s]+)(?:\+[^@]*)?@([^@\s]+)$/);
  return m ? `${m[1]}+${COMPS_TAG}@${m[2]}` : null;
}

const header = (msg: any, name: string) =>
  msg.payload?.headers?.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
const nzDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(d);

/** "Promo Team <hello@mail.brand.co.nz>" → { name, email } */
function parseFrom(from: string) {
  const email = (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
  const name = from.replace(/<[^>]*>/, '').replace(/^"|"$/g, '').trim() || null;
  return { email, name };
}

/** mail.brand.co.nz → brand.co.nz; news.brand.com → brand.com */
export function baseDomain(host: string) {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  const two = ['co', 'org', 'net', 'govt', 'ac', 'school', 'com', 'gen', 'kiwi'];
  if (parts.length >= 3 && parts[parts.length - 1].length === 2 && two.includes(parts[parts.length - 2])) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

/** List-Unsubscribe: "<https://…>, <mailto:…>" */
function parseUnsubscribe(value: string) {
  const links = [...value.matchAll(/<([^>]+)>/g)].map(m => m[1].trim());
  const url = links.find(l => /^https:\/\//i.test(l) && l.length <= 1000) ?? null;
  const mailto = links.find(l => /^mailto:/i.test(l) && l.length <= 500) ?? null;
  return { url, mailto };
}

const WIN = /\b(congratulations|congrats|you(?:'|’)?ve won|you have won|you won|you're a winner|you are a winner|claim your prize|prize winner)\b/i;

/** Reads the competitions address's mail headers and saves one row per sender. */
export async function scanCompMail(userId: string): Promise<{ address: string; senders: number; newSenders: number; maybeWon: number }> {
  const { data: tok } = await supabase.from('gmail_tokens').select('gmail_email').eq('user_id', userId).maybeSingle();
  if (!tok) throw new CompMailError('Connect Gmail first (Finance → Bills → Email inbox). Fennec only reads it, never sends.');
  const address = compsAddress(tok.gmail_email);
  if (!address) throw new CompMailError("Couldn't work out your Gmail address. Disconnect and connect Gmail again.");
  const token = await getAccessToken(userId);
  const auth = { headers: { Authorization: `Bearer ${token}` } };

  const { data: prefs } = await supabase.from('competition_prefs').select('mail_scanned_at').eq('user_id', userId).maybeSingle();
  const since = prefs?.mail_scanned_at ? '30d' : '365d';
  const q = `{to:${address} deliveredto:${address}} newer_than:${since}`;

  // Up to 300 messages, newest first.
  const ids: string[] = [];
  let pageToken = '';
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${GMAIL_API}/users/me/messages?q=${encodeURIComponent(q)}&maxResults=100${pageToken ? `&pageToken=${pageToken}` : ''}`, auth);
    const j = await r.json() as any;
    if (j.error) throw new Error(`Gmail: ${j.error.message ?? j.error.status ?? 'request failed'}`);
    ids.push(...(j.messages ?? []).map((m: any) => m.id));
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }

  const wanted = ['From', 'Subject', 'Date', 'List-Unsubscribe', 'List-Unsubscribe-Post'].map(h => `metadataHeaders=${h}`).join('&');
  const msgs: any[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    msgs.push(...await Promise.all(ids.slice(i, i + 20).map(id =>
      fetch(`${GMAIL_API}/users/me/messages/${id}?format=metadata&${wanted}`, auth).then(r => r.json()).catch(() => null))));
  }

  // One entry per sender: newest subject, first and last date, the newest unsubscribe links.
  type S = { sender: string; name: string | null; domain: string; subject: string | null; first: string; last: string; url: string | null; mailto: string | null; oneClick: boolean; won: boolean };
  const by = new Map<string, S>();
  for (const m of msgs) {
    if (!m?.payload) continue;
    const { email, name } = parseFrom(header(m, 'From'));
    if (!email.includes('@') || email === address) continue;
    const when = nzDate(new Date(Number(m.internalDate) || Date.parse(header(m, 'Date')) || Date.now()));
    const subject = header(m, 'Subject').slice(0, 200) || null;
    const unsub = parseUnsubscribe(header(m, 'List-Unsubscribe'));
    const oneClick = !!unsub.url && /List-Unsubscribe=One-Click/i.test(header(m, 'List-Unsubscribe-Post'));
    const s = by.get(email);
    if (!s) {
      by.set(email, { sender: email.slice(0, 200), name: name?.slice(0, 120) ?? null, domain: baseDomain(email.split('@')[1]).slice(0, 120), subject, first: when, last: when, url: unsub.url, mailto: unsub.mailto, oneClick, won: !!subject && WIN.test(subject) });
    } else {
      if (when > s.last) { s.last = when; s.subject = subject ?? s.subject; if (unsub.url || unsub.mailto) { s.url = unsub.url; s.mailto = unsub.mailto; s.oneClick = oneClick } }
      if (when < s.first) s.first = when;
      if (subject && WIN.test(subject)) s.won = true;
      if (!s.url && unsub.url) { s.url = unsub.url; s.oneClick = oneClick }
      if (!s.mailto && unsub.mailto) s.mailto = unsub.mailto;
    }
  }

  // Link each sender to a competition by website, or by the promoter's name.
  const { data: comps } = await supabase.from('competitions').select('id, url, host, status').eq('user_id', userId).in('status', ['saved', 'entered']);
  const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const matchComp = (s: S) => {
    for (const c of comps ?? []) {
      let host = '';
      try { host = baseDomain(new URL(c.url).hostname); } catch { /* skip */ }
      if (host && host === s.domain) return c.id;
      const brand = squash(c.host ?? '');
      if (brand.length >= 4 && (squash(s.domain).includes(brand) || squash(s.name ?? '').includes(brand))) return c.id;
    }
    return null;
  };

  const { data: existing } = await supabase.from('competition_senders').select('id, sender, first_seen, maybe_won, competition_id').eq('user_id', userId);
  const known = new Map((existing ?? []).map(e => [e.sender as string, e]));
  let newSenders = 0, maybeWon = 0;
  for (const s of by.values()) {
    const e = known.get(s.sender);
    const row = {
      name: s.name, domain: s.domain, subject: s.subject, last_seen: s.last,
      unsubscribe_url: s.url, unsubscribe_mailto: s.mailto, one_click: s.oneClick,
      maybe_won: (e?.maybe_won ?? false) || s.won,
      competition_id: e?.competition_id ?? matchComp(s),
    };
    if (s.won && !e?.maybe_won) maybeWon++;
    if (e) {
      await supabase.from('competition_senders').update({ ...row, first_seen: e.first_seen < s.first ? e.first_seen : s.first }).eq('id', e.id);
    } else {
      const { error } = await supabase.from('competition_senders').insert({ ...row, user_id: userId, sender: s.sender, first_seen: s.first });
      if (!error) newSenders++;
    }
  }
  await supabase.from('competition_prefs').update({ mail_scanned_at: new Date().toISOString() }).eq('user_id', userId);
  return { address, senders: by.size, newSenders, maybeWon };
}

// ── One-click unsubscribe (RFC 8058) ────────────────────────────────────────
// The link comes from an email, so before visiting it: https only, a public
// address only (no localhost or private networks), no redirects, a short wait.

function privateIp(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function safeUrl(raw: string): Promise<URL | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  if (net.isIP(u.hostname) || /(^|\.)(localhost|local|internal)$/i.test(u.hostname)) return null;
  try {
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (!addrs.length || addrs.some(a => privateIp(a.address))) return null;
  } catch { return null; }
  return u;
}

/** Unsubscribes with the sender's one-click link. Returns false if it has none or it didn't work. */
export async function oneClickUnsubscribe(userId: string, senderId: string): Promise<{ done: boolean; open: string | null }> {
  const { data: s } = await supabase.from('competition_senders').select('id, unsubscribe_url, unsubscribe_mailto, one_click')
    .eq('id', senderId).eq('user_id', userId).maybeSingle();
  if (!s) throw new CompMailError("That sender wasn't found.");
  const fallback = s.unsubscribe_url ?? s.unsubscribe_mailto ?? null;
  if (!s.one_click || !s.unsubscribe_url) return { done: false, open: fallback };
  const u = await safeUrl(s.unsubscribe_url);
  if (!u) return { done: false, open: fallback };
  try {
    const r = await fetch(u, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    if (r.status >= 200 && r.status < 400) {
      await supabase.from('competition_senders').update({ status: 'unsubscribed', unsubscribed_at: new Date().toISOString() }).eq('id', s.id);
      return { done: true, open: null };
    }
  } catch { /* fall through to the link */ }
  return { done: false, open: fallback };
}
