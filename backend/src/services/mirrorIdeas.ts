import { cleanLevers } from './mirrors';

// Fennec's mirror ideas (POST /api/mirrors/ideas). Ideas to test, not advice:
// the model sees the person's categories (with typical monthly spend), the
// symbols they hold, KiwiSaver settings and mortgage rate, and suggests up to
// three mirrors. Everything it returns is checked: categories must be theirs,
// symbols from the list it was given, and the levers go through cleanLevers.

export const FUNDS_TO_TRY = ['VOO', 'VT', 'QQQ', 'VXUS', 'SCHD', 'USF.NZ', 'TWF.NZ', 'FNZ.NZ'];
export class IdeasError extends Error {}
const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

type Saved = { name: string; holdings: { symbol: string; weight: number }[] };

/** `portfolios`: the person's mirror portfolios (Investing); an idea can start from one by its ref. */
export async function suggestMirrors(setup: any, wish: string, ask: (prompt: string) => Promise<string>, portfolios: Saved[] = []) {
  const cats = (setup.categories as { id: string; name: string; monthly: number }[]).slice(0, 15);
  const owned = (setup.holdings as { symbol: string }[]).map(h => h.symbol);
  const saved = portfolios.slice(0, 10);
  const symbols = [...new Set([...owned, ...FUNDS_TO_TRY, ...saved.flatMap(p => p.holdings.map(h => h.symbol))])];
  const facts = {
    spending_categories: cats.map((c, i) => ({ ref: i + 1, name: c.name, usual_monthly_nzd: Math.round(c.monthly) })),
    shares_they_hold: owned.slice(0, 20),
    kiwisaver: setup.kiwisaver, mortgage_rate_pct: setup.mortgage_rate,
    ...(saved.length ? { their_mirror_portfolios: saved.map((p, i) => ({ ref: `P${i + 1}`, name: p.name, holdings: p.holdings })) } : {}),
  };
  const prompt = `Fennec is a New Zealand budgeting app. "Mirrors" are what-if copies of a person: same pay and real transactions, different choices, replayed over the last 12 months to see who comes out ahead. Suggest 3 different mirrors for this person to test${wish ? `. They said what they want to explore: "${wish}"` : ''}.

Their facts: ${JSON.stringify(facts)}

The choices a mirror can have (use any mix, at least one each):
- "spending": [{"ref": category ref, "change_pct": -100 to 200}]
- "spare": {"to": "savings" | "term_deposit" | "mortgage" | "invest", "monthly": extra NZD a month (0 is fine: what less spending frees up still goes there), "rate": interest % for savings / term_deposit / mortgage, "symbol": for invest, one of the symbols below}
- "investments": {"holdings": [{"symbol": one of the symbols below, "weight": %}]} (swaps their current shares for these, same dollars)${saved.length ? `, or {"portfolio": a ref like "P1"} to use one of the mirror portfolios they made (they built these to test, so use one in at least one idea, alongside another change)` : ''}
- "kiwisaver": {"fund": "conservative" | "balanced" | "growth" | "aggressive", "employee_rate": 3 | 4 | 6 | 8 | 10, "voluntary_monthly": NZD}
Symbols allowed: ${symbols.join(', ')}. Only use mortgage if they have a mortgage rate, and kiwisaver only if they have KiwiSaver.

Make the three genuinely different (e.g. one about spending, one about saving or the mortgage, one about investing or KiwiSaver), realistic for their numbers, and named in a few friendly words. These are experiments to compare, not recommendations: never say what they should do.

Reply with JSON only:
{"ideas": [{"name": up to 30 characters, "why": one sentence on what this tests, written to the person as \"you\"${saved.length ? ', naming a mirror portfolio by its name (never its ref)' : ''}, "levers": {...}}]}`;
  const raw = await ask(prompt);
  let parsed: any;
  try { parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { throw new IdeasError("Fennec's ideas didn't come through. Please try again."); }
  const allowed = new Set(symbols);
  const ideas = (Array.isArray(parsed?.ideas) ? parsed.ideas : []).slice(0, 3).map((i: any) => {
    const L = i?.levers ?? {};
    const spending = (Array.isArray(L.spending) ? L.spending : []).map((s: any) => {
      const c = cats[Number(s?.ref) - 1];
      return c ? { category_id: c.id, name: c.name, change_pct: s.change_pct } : null;
    }).filter(Boolean);
    const from = /^P(\d+)$/i.exec(String(L.investments?.portfolio ?? ''));
    const picked = from ? saved[Number(from[1]) - 1] : undefined;
    const holdings = picked ? picked.holdings : (L.investments?.holdings ?? []).filter((h: any) => allowed.has(String(h?.symbol ?? '').toUpperCase()));
    const spare = L.spare && (L.spare.to !== 'mortgage' || setup.mortgage_rate != null) && (L.spare.to !== 'invest' || allowed.has(String(L.spare.symbol ?? '').toUpperCase())) ? L.spare : undefined;
    const levers = cleanLevers({ spending, spare, investments: holdings.length ? { replace: true, holdings, portfolio: picked?.name } : undefined, kiwisaver: setup.kiwisaver ? L.kiwisaver : undefined });
    // Refs like "P1" are for the model only: show the portfolio's name instead.
    const why = String(i?.why ?? '').replace(/\b(?:their|your) own (P\d+) portfolio\b|\bP(\d+)\b/gi, (m, a, b) => { const p = saved[Number(String(a ?? b).replace(/\D/g, '')) - 1]; return p ? `your “${p.name}” portfolio` : m; }).trim().slice(0, 200);
    return { name: cleanName(i?.name) || 'Fennec idea', why, levers };
  }).filter((i: any) => Object.keys(i.levers).length);
  return ideas as { name: string; why: string; levers: ReturnType<typeof cleanLevers> }[];
}
