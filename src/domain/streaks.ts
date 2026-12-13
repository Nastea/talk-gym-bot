import { addDays, diffDays } from '../time';

export interface StreakStats {
  practicedDays: number;
  currentStreak: number;
  longestStreak: number;
  last7: number;
  last30: number;
}

/**
 * Computes streak statistics from the list of calendar days (Europe/Chisinau)
 * on which the person made at least one counted recording.
 * The current streak stays alive until the end of the day after the last
 * practice day (so it isn't "broken" in the morning before they record).
 */
export function streakStats(days: string[], today: string): StreakStats {
  const unique = [...new Set(days)].sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of unique) {
    run = prev !== null && diffDays(prev, d) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  let current = 0;
  if (prev !== null && diffDays(prev, today) <= 1) current = run;
  const set = new Set(unique);
  const countSince = (n: number) => {
    let c = 0;
    for (let i = 0; i < n; i++) if (set.has(addDays(today, -i))) c++;
    return c;
  };
  return { practicedDays: unique.length, currentStreak: current, longestStreak: longest, last7: countSince(7), last30: countSince(30) };
}
