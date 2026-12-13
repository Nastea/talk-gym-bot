/** Time helpers. All instants are Unix seconds. Calendar days use Europe/Chisinau. */
export const TIME_ZONE = 'Europe/Chisinau';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** 'YYYY-MM-DD' calendar day in Chisinau for a Unix-seconds instant. */
export function localDay(epochSec: number): string {
  return dayFmt.format(new Date(epochSec * 1000));
}

function parts(epochSec: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of partsFmt.formatToParts(new Date(epochSec * 1000))) out[p.type] = p.value;
  return out;
}

export function localHour(epochSec: number): number {
  return Number(parts(epochSec).hour);
}

/** '13.12.2026' */
export function formatDate(epochSec: number): string {
  const p = parts(epochSec);
  return `${p.day}.${p.month}.${p.year}`;
}

/** '13.12.2026, 09:05' */
export function formatDateTime(epochSec: number): string {
  const p = parts(epochSec);
  return `${p.day}.${p.month}.${p.year}, ${p.hour}:${p.minute}`;
}

/** Adds n days to a 'YYYY-MM-DD' day string. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d + n);
  return new Date(t).toISOString().slice(0, 10);
}

/** Whole days between two day strings (b - a). */
export function diffDays(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/** '2026-12-13' -> '13.12.2026' */
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y}`;
}
