/** Romanian formatting helpers (numbers, durations, plurals). */

export function esc(s: string | null | undefined): string {
  return (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Romanian plural: 1 zi, 2 zile, 20 de zile, 101 zile. */
export function plural(n: number, one: string, many: string): string {
  if (n === 1) return `1 ${one}`;
  const r = n % 100;
  const de = n !== 0 && (r === 0 || r >= 20);
  return `${n} ${de ? 'de ' : ''}${many}`;
}

const FEM = ['', 'o', 'două', 'trei', 'patru', 'cinci', 'șase', 'șapte', 'opt', 'nouă', 'zece'];
const NEUT = ['', 'un', 'două', 'trei', 'patru', 'cinci', 'șase', 'șapte', 'opt', 'nouă', 'zece'];

/** "trei zile", "o zi", "două ore", "un minut" — words for 1..10, digits otherwise. */
function words(n: number, one: string, many: string, gender: 'f' | 'n'): string {
  if (n >= 1 && n <= 10) return `${(gender === 'f' ? FEM : NEUT)[n]} ${n === 1 ? one : many}`;
  return plural(n, one, many);
}

/**
 * Human length of a configured threshold. `hours` is the configured value;
 * in test mode the unit is minutes.
 */
export function formatThreshold(hours: number, testMode: boolean): string {
  if (testMode) return words(hours, 'minut', 'minute', 'n');
  if (hours % 24 === 0) return words(hours / 24, 'zi', 'zile', 'f');
  return words(hours, 'oră', 'ore', 'f');
}

/** Remaining time, e.g. "1 zi și 3 ore", "5 ore", "40 de minute". */
export function formatRemaining(seconds: number): string {
  if (seconds <= 0) return 'sub un minut';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return h > 0 ? `${plural(d, 'zi', 'zile')} și ${plural(h, 'oră', 'ore')}` : plural(d, 'zi', 'zile');
  if (h > 0) return m > 0 && h < 3 ? `${plural(h, 'oră', 'ore')} și ${plural(m, 'minut', 'minute')}` : plural(h, 'oră', 'ore');
  return plural(Math.max(m, 1), 'minut', 'minute');
}

/** Recording length: "45 s", "1 min 05 s", "12 min". */
export function formatClip(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m} min ${String(s).padStart(2, '0')} s` : `${m} min`;
}

/** Total practice: "3 h 25 min", "42 min". */
export function formatTotal(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Minimum duration in words: "60 de secunde", "2 minute". */
export function formatMinDuration(sec: number): string {
  if (sec % 60 === 0 && sec >= 120) return plural(sec / 60, 'minut', 'minute');
  return plural(sec, 'secundă', 'secunde');
}

export function percent(part: number, total: number): string {
  if (total <= 0) return '—';
  return `${Math.round((part / total) * 100)}%`;
}
