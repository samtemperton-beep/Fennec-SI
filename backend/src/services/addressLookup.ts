import { suggestAddresses, suggestSuburbs } from './linz';
import { postcodeAt } from './postcodes';

// Address suggestions as people type (competition entry details, Home Loan,
// Deals area, invoice addresses).
//
// Uses LINZ's official NZ address and suburb lists (the LINZ_API_KEY Fennec
// already has). LINZ has no postcodes (NZ Post licenses those), so a likely one
// comes from the nearest OpenStreetMap places with one (services/postcodes.ts),
// for the person to check. If GOOGLE_PLACES_API_KEY is set on the server,
// Google Places (New) is used for street addresses instead, which includes
// postcodes. Suburbs always come from LINZ.

export interface AddressParts {
  full: string; street: string | null; suburb: string | null; town: string | null
  region: string | null; postcode: string | null; lat: number | null; lon: number | null
}
export interface Suggestion { id: string; label: string; parts: AddressParts | null } // parts null: ask details(id)

export class AddressLookupError extends Error {}

// Territorial authority → region, for the competition entry "Region" field.
const REGIONS: [RegExp, string][] = [
  [/far north|whangarei|kaipara/i, 'Northland'],
  [/auckland/i, 'Auckland'],
  [/thames|hauraki|waikato|matamata|hamilton|waipa|otorohanga|waitomo|taupo/i, 'Waikato'],
  [/bay of plenty|tauranga|rotorua|whakatane|kawerau|opotiki/i, 'Bay of Plenty'],
  [/gisborne/i, 'Gisborne'],
  [/wairoa|hastings|napier|hawke/i, "Hawke's Bay"],
  [/new plymouth|stratford|taranaki/i, 'Taranaki'],
  [/ruapehu|whanganui|wanganui|rangitikei|manawatu|palmerston north|tararua|horowhenua/i, 'Manawatū-Whanganui'],
  [/kapiti|porirua|hutt|wellington|masterton|carterton|wairarapa/i, 'Wellington'],
  [/tasman/i, 'Tasman'], [/nelson/i, 'Nelson'], [/marlborough/i, 'Marlborough'],
  [/buller|grey|westland/i, 'West Coast'],
  [/kaikoura|hurunui|waimakariri|christchurch|selwyn|ashburton|timaru|mackenzie|waimate/i, 'Canterbury'],
  [/waitaki|central otago|queenstown|dunedin|clutha/i, 'Otago'],
  [/southland|gore|invercargill/i, 'Southland'],
  [/chatham/i, 'Chatham Islands'],
];
export const regionOf = (ta: string | null | undefined) => (ta ? REGIONS.find(([re]) => re.test(ta.normalize('NFD').replace(/[̀-ͯ]/g, '')))?.[1] ?? null : null);

const GOOGLE = 'https://places.googleapis.com/v1';

export async function suggest(q: string, kind: 'address' | 'suburb', session: string | null): Promise<Suggestion[]> {
  const typed = q.trim().slice(0, 120);
  if (typed.length < 2) return [];
  const linz = process.env.LINZ_API_KEY;
  if (kind === 'suburb') {
    if (!linz) throw new AddressLookupError("Suggestions aren't set up yet.");
    return (await suggestSuburbs(typed, linz)).map(s => {
      const label = [s.suburb, s.town].filter(Boolean).join(', ');
      return { id: label, label, parts: { full: label, street: null, suburb: s.suburb, town: s.town ?? s.suburb, region: regionOf(s.territorial_authority), postcode: null, lat: null, lon: null } };
    });
  }
  const google = process.env.GOOGLE_PLACES_API_KEY;
  if (google) {
    const r = await fetch(`${GOOGLE}/places:autocomplete`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': google },
      body: JSON.stringify({ input: typed, includedRegionCodes: ['nz'], includedPrimaryTypes: ['street_address', 'premise', 'subpremise'], ...(session ? { sessionToken: session } : {}) }),
    });
    if (!r.ok) throw new Error(`Google autocomplete ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j: any = await r.json();
    return (j.suggestions ?? []).map((s: any) => s.placePrediction).filter(Boolean).slice(0, 8)
      .map((p: any) => ({ id: `g:${p.placeId}`, label: p.text?.text ?? '', parts: null }));
  }
  if (!linz) throw new AddressLookupError("Suggestions aren't set up yet.");
  return (await suggestAddresses(typed, linz)).map(a => ({
    id: a.full, label: a.full,
    parts: { full: a.full, street: a.street, suburb: a.suburb, town: a.town, region: regionOf(a.territorial_authority), postcode: postcodeAt(a.lat, a.lon), lat: a.lat, lon: a.lon },
  }));
}

/** The parts of a Google suggestion (LINZ suggestions come with them already). */
export async function details(id: string, session: string | null): Promise<AddressParts> {
  const google = process.env.GOOGLE_PLACES_API_KEY;
  if (!google || !/^g:[A-Za-z0-9_-]{10,300}$/.test(id)) throw new AddressLookupError('Unknown address.');
  const r = await fetch(`${GOOGLE}/places/${encodeURIComponent(id.slice(2))}${session ? `?sessionToken=${encodeURIComponent(session)}` : ''}`, {
    signal: AbortSignal.timeout(8000),
    headers: { 'X-Goog-Api-Key': google, 'X-Goog-FieldMask': 'formattedAddress,addressComponents,location' },
  });
  if (!r.ok) throw new Error(`Google place details ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const p: any = await r.json();
  const part = (t: string) => (p.addressComponents ?? []).find((c: any) => c.types?.includes(t))?.longText ?? null;
  const sub = part('subpremise'), num = part('street_number'), route = part('route');
  const street = [sub && num ? `${sub}/${num}` : num, route].filter(Boolean).join(' ') || null;
  return {
    full: p.formattedAddress ?? '', street,
    suburb: part('sublocality_level_1') ?? part('sublocality') ?? part('neighborhood'),
    town: part('locality') ?? part('postal_town'), region: part('administrative_area_level_1'), postcode: part('postal_code'),
    lat: p.location?.latitude ?? null, lon: p.location?.longitude ?? null,
  };
}
