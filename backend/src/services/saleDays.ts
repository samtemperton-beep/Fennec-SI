// The big NZ sales whose dates are known ahead. When one begins, clothing and
// big buys are searched again straight away instead of waiting for the weekly
// search. The website has the same dates in frontend/lib/saleDays.ts.

export interface Sale { name: string; starts: string; ends: string }

/** Black Friday to Cyber Monday (the Friday after November's fourth Thursday), and Boxing Day to 2 January. */
export function saleOn(date: string): Sale | null {
  const y = Number(date.slice(0, 4));
  const first = new Date(Date.UTC(y, 10, 1)).getUTCDay();
  const friday = 1 + ((4 - first + 7) % 7) + 21 + 1;
  const nov = (d: number) => new Date(Date.UTC(y, 10, d)).toISOString().slice(0, 10);
  const boxing = date.slice(5) <= '01-02' ? y - 1 : y;
  return [
    { name: 'Black Friday', starts: nov(friday), ends: nov(friday + 3) },
    { name: 'Boxing Day', starts: `${boxing}-12-26`, ends: `${boxing + 1}-01-02` },
  ].find(s => date >= s.starts && date <= s.ends) ?? null;
}

/** Searches older than this are due again: `every` ago, or 8am on the first day of a sale that's on. Both sales fall in daylight time (+13). */
export function dueBefore(every: number, now = Date.now()): number {
  const sale = saleOn(new Date(now).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' }));
  const began = sale ? Date.parse(`${sale.starts}T08:00:00+13:00`) : 0;
  return began && now >= began ? Math.max(now - every, began) : now - every;
}
