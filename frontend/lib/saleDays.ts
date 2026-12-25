// The big NZ sales whose dates are known ahead. Same dates as backend/src/services/saleDays.ts.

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
