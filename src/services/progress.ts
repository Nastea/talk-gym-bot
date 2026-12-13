import { COMMUNITY_ID, unit, type Ctx } from '../context';
import { getOpenMembership } from '../db/repo';
import { evaluate } from '../domain/inactivity';
import { streakStats, type StreakStats } from '../domain/streaks';
import { formatRemaining } from '../i18n/format';
import { t } from '../i18n';
import { formatDate, formatDateTime, localDay } from '../time';

export interface Progress extends StreakStats {
  total: number;
  totalSec: number;
  firstAt: number | null;
  lastAt: number | null;
  periods: number;
  memberDays: number;
  isMember: boolean;
  removeAt: number | null;
  exemptUntil: number | null;
}

/** Personal statistics, computed from submission metadata. */
export async function computeProgress(ctx: Ctx, userId: number): Promise<Progress> {
  const [agg, days, periods, open] = await Promise.all([
    ctx.db.first<{ n: number; sec: number | null; first: number | null; last: number | null }>(
      `SELECT COUNT(*) AS n, SUM(duration_sec) AS sec, MIN(sent_at) AS first, MAX(sent_at) AS last
       FROM submissions WHERE community_id = ? AND user_id = ? AND status = 'counted'`, COMMUNITY_ID, userId,
    ),
    ctx.db.all<{ d: string }>(
      `SELECT DISTINCT local_day AS d FROM submissions WHERE community_id = ? AND user_id = ? AND status = 'counted' ORDER BY d`, COMMUNITY_ID, userId,
    ),
    ctx.db.first<{ n: number; secs: number | null }>(
      `SELECT COUNT(*) AS n, SUM(COALESCE(ended_at, ?) - joined_at) AS secs FROM memberships WHERE community_id = ? AND user_id = ?`,
      ctx.now, COMMUNITY_ID, userId,
    ),
    getOpenMembership(ctx, userId),
  ]);
  const st = streakStats(days.map((r) => r.d), localDay(ctx.now));
  let removeAt: number | null = null;
  let exemptUntil: number | null = null;
  if (open) {
    const ev = evaluate(open, ctx.settings, unit(ctx), ctx.now);
    if (ev.exempt) exemptUntil = open.exempt_until;
    else removeAt = open.reminder2_at !== null ? ev.removeAt : ev.deadline;
  }
  return {
    ...st,
    total: agg?.n ?? 0, totalSec: agg?.sec ?? 0, firstAt: agg?.first ?? null, lastAt: agg?.last ?? null,
    periods: periods?.n ?? 0, memberDays: Math.floor((periods?.secs ?? 0) / 86400), isMember: !!open, removeAt, exemptUntil,
  };
}

export function renderProgress(ctx: Ctx, name: string, p: Progress): string {
  return t().progress({
    name, total: p.total, totalSec: p.totalSec, days: p.practicedDays, streak: p.currentStreak, longest: p.longestStreak,
    first: p.firstAt ? formatDate(p.firstAt) : null, last: p.lastAt ? formatDateTime(p.lastAt) : null,
    c7: p.last7, c30: p.last30,
    remaining: p.removeAt !== null ? formatRemaining(p.removeAt - ctx.now) : null,
    exempt: p.exemptUntil ? (p.exemptUntil > 4_000_000_000 ? 'o dată nedefinită' : formatDateTime(p.exemptUntil)) : null,
    periods: p.periods, memberDays: p.memberDays, isMember: p.isMember,
  });
}
