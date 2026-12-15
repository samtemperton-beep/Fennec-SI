// NZX-listed funds (Smartshares ETFs) that the share search can't find by name:
// both Yahoo and Finnhub come back empty for "smartshares". All have Yahoo
// prices (checked Dec 2026). Matched by code or by every word typed appearing
// in the name or its extra words, and listed ahead of the other results.

const FUNDS: { symbol: string; name: string; words: string }[] = [
  { symbol: 'FNZ.NZ', name: 'Smartshares NZ Top 50 ETF', words: 'nzx 50 new zealand shares' },
  { symbol: 'NZG.NZ', name: 'Smartshares S&P/NZX 50 ETF', words: 'nzx 50 new zealand shares' },
  { symbol: 'TNZ.NZ', name: 'Smartshares NZ Top 10 ETF', words: 'new zealand shares' },
  { symbol: 'MDZ.NZ', name: 'Smartshares NZ Mid Cap ETF', words: 'new zealand shares' },
  { symbol: 'DIV.NZ', name: 'Smartshares NZ Dividend ETF', words: 'new zealand shares income' },
  { symbol: 'NPF.NZ', name: 'Smartshares NZ Property ETF', words: 'new zealand real estate' },
  { symbol: 'NZB.NZ', name: 'Smartshares NZ Bond ETF', words: 'new zealand bonds fixed interest' },
  { symbol: 'NZC.NZ', name: 'Smartshares NZ Cash ETF', words: 'new zealand money market' },
  { symbol: 'TWF.NZ', name: 'Smartshares Total World ETF', words: 'global international index' },
  { symbol: 'ESG.NZ', name: 'Smartshares Global ESG ETF', words: 'world international ethical responsible' },
  { symbol: 'USF.NZ', name: 'Smartshares US 500 ETF', words: 's&p 500 sp500 america united states index' },
  { symbol: 'USG.NZ', name: 'Smartshares US Large Growth ETF', words: 'america united states' },
  { symbol: 'USV.NZ', name: 'Smartshares US Large Value ETF', words: 'america united states' },
  { symbol: 'USM.NZ', name: 'Smartshares US Mid Cap ETF', words: 'america united states' },
  { symbol: 'USS.NZ', name: 'Smartshares US Small Cap ETF', words: 'america united states' },
  { symbol: 'USA.NZ', name: 'Smartshares US ESG ETF', words: 'america united states ethical responsible' },
  { symbol: 'EUF.NZ', name: 'Smartshares Europe ETF', words: 'european international' },
  { symbol: 'APA.NZ', name: 'Smartshares Asia Pacific ETF', words: 'asian international' },
  { symbol: 'JPN.NZ', name: 'Smartshares Japan ESG ETF', words: 'japanese international ethical' },
  { symbol: 'EMF.NZ', name: 'Smartshares Emerging Markets ETF', words: 'international developing' },
  { symbol: 'EMG.NZ', name: 'Smartshares Emerging Markets ESG ETF', words: 'international developing ethical' },
  { symbol: 'AUS.NZ', name: 'Smartshares Australian Top 200 ETF', words: 'australia asx 200 shares' },
  { symbol: 'OZY.NZ', name: 'Smartshares Australian Top 20 ETF', words: 'australia asx shares' },
  { symbol: 'ASD.NZ', name: 'Smartshares Australian Dividend ETF', words: 'australia shares income' },
  { symbol: 'ASF.NZ', name: 'Smartshares Australian Financials ETF', words: 'australia banks' },
  { symbol: 'ASP.NZ', name: 'Smartshares Australian Property ETF', words: 'australia real estate' },
  { symbol: 'GBF.NZ', name: 'Smartshares Global Bond ETF', words: 'world international bonds fixed interest' },
  { symbol: 'AGG.NZ', name: 'Smartshares Global Aggregate Bond ETF', words: 'world international bonds fixed interest' },
  { symbol: 'GLD.NZ', name: 'Smartshares Gold ETF', words: 'precious metals' },
  { symbol: 'LIV.NZ', name: 'Smartshares Healthcare Innovation ETF', words: 'health medical biotech' },
];

const GENERIC = new Set(['smartshares', 'smart', 'shares', 'etf', 'etfs', 'fund', 'funds', 'nz', 'nzx', 'index']);

export function nzFundMatches(query: string, max = 8): { ticker: string; name: string; exchange: string; type: string }[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const code = q.toUpperCase().replace(/\.NZ$/, '');
  const words = q.split(/[\s/,-]+/).filter(Boolean);
  const specific = words.filter(w => !GENERIC.has(w));
  const hits = FUNDS.filter(f => {
    if (f.symbol === `${code}.NZ`) return true;
    const tokens = `${f.name} ${f.words} smartshares smart etf fund nz nzx`.toLowerCase().split(/[\s/,-]+/);
    // Each word typed starts a word of the fund ("us" isn't "australian"). "smartshares" alone lists them all.
    return words.every(w => tokens.some(t => t.startsWith(w))) && (specific.length > 0 || words.some(w => w.startsWith('smart')));
  });
  return hits.slice(0, max).map(f => ({ ticker: f.symbol, name: f.name, exchange: 'NZX', type: 'ETP' }));
}
