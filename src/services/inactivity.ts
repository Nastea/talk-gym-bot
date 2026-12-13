import { COMMUNITY_ID, testMode, unit, used, type Ctx } from '../context';
import { saveSetting } from '../config/settings';
import { eventStmt, getState, logError, logEvent, setState, type MembershipRow } from '../db/repo';
import { candidateCutoff, evaluate } from '../domain/inactivity';
import { formatRemaining, formatThreshold, plural } from '../i18n/format';
import { t } from '../i18n';
import { endMembership, isInChat, roleOf } from './membership';
import { safeDm } from './notify';
import { issueInvite } from './onboarding';
import { sendDailyPrompts } from './prompts';
import { inline } from './ui';

/** Max subrequests (Telegram + D1 calls) we allow ourselves per scheduled run. Free plan limit is 50. */
export const RUN_BUDGET = 45;

export interface SweepReport {
  reminders1: number;
  reminders2: number;
  removed: number;
  dryRun: number;
  removalBlocked: string | null;
  skippedForBudget: boolean;
}

/** Entry point for the cron trigger (every minute). */
export async function runScheduled(ctx: Ctx): Promise<SweepReport | null> {
  await heartbeat(ctx);
  // Test mode switches itself off automatically.
  if (ctx.settings.test_mode && ctx.settings.test_mode_until <= ctx.now) {
    await saveSetting(ctx.db, 'test_mode', false, ctx.now);
    ctx.settings.test_mode = false;
    await logEvent(ctx, 'test_mode_expired', null, null);
  }
  let report: SweepReport | null = null;
  const minute = Math.floor(ctx.now / 60);
  if (testMode(ctx) || minute % Math.max(1, ctx.settings.sweep_every_minutes) === 0) {
    report = await sweepInactivity(ctx);
    await retryPendingUnbans(ctx);
  }
  if (used(ctx) < RUN_BUDGET - 5) await sendDailyPrompts(ctx, RUN_BUDGET);
  if (minute % 60 === 0) await cleanup(ctx);
  return report;
}

/** Detects scheduler downtime. After a gap, removals are held for a grace period. */
async function heartbeat(ctx: Ctx): Promise<void> {
  const last = Number((await getState(ctx, 'last_cron_at')) ?? 0);
  await setState(ctx, 'last_cron_at', String(ctx.now));
  const gap = ctx.now - last;
  if (last > 0 && gap > ctx.settings.downtime_threshold_minutes * 60) {
    const until = ctx.now + ctx.settings.downtime_grace_hours * 3600;
    if (until > ctx.settings.removals_hold_until) {
      await saveSetting(ctx.db, 'removals_hold_until', until, ctx.now);
      ctx.settings.removals_hold_until = until;
    }
    await logError(ctx, 'downtime', `Planificatorul nu a rulat ${Math.round(gap / 60)} minute. Eliminările sunt suspendate temporar.`, { gap });
    await logEvent(ctx, 'downtime_detected', null, null, { gap_sec: gap });
  }
}

/**
 * Safety checks before any (real or simulated) removal. If something looks
 * wrong we prefer NOT to remove anyone: an active member removed by mistake
 * is worse than an inactive member staying a bit longer.
 */
export async function removalGuard(ctx: Ctx): Promise<string | null> {
  const s = ctx.settings;
  if (!s.group_chat_id) return 'no_group';
  if (s.removals_paused) return 'paused';
  if (s.removals_hold_until > ctx.now) return 'hold_after_downtime';
  const since = ctx.now - s.error_hold_hours * 3600;
  const errs = await ctx.db.first<{ n: number }>(
    `SELECT COUNT(*) AS n FROM error_log WHERE scope IN ('update', 'database') AND at > ?`, since,
  );
  if ((errs?.n ?? 0) > 0) return 'recent_errors';
  try {
    const info = await ctx.tg.getWebhookInfo();
    if (!info.url) return 'no_webhook';
    if (info.pending_update_count > 0) return 'pending_updates';
    if (info.last_error_date && info.last_error_date > since) return 'webhook_errors';
  } catch (e) {
    await logError(ctx, 'guard', e);
    return 'telegram_unreachable';
  }
  return null;
}

export async function sweepInactivity(ctx: Ctx): Promise<SweepReport> {
  const s = ctx.settings;
  const u = unit(ctx);
  const report: SweepReport = { reminders1: 0, reminders2: 0, removed: 0, dryRun: 0, removalBlocked: null, skippedForBudget: false };
  const rows = await ctx.db.all<MembershipRow>(
    `SELECT * FROM memberships WHERE community_id = ? AND status = 'active' AND last_activity_at <= ? ORDER BY last_activity_at LIMIT 200`,
    COMMUNITY_ID, candidateCutoff(s, u, ctx.now),
  );
  let guardChecked = false;
  let removalsDone = 0;
  for (const m of rows) {
    if (used(ctx) >= RUN_BUDGET - 8) { report.skippedForBudget = true; break; }
    const ev = evaluate(m, s, u, ctx.now);
    if (ev.action === 'reminder1' || ev.action === 'reminder2') {
      if (report.reminders1 + report.reminders2 >= s.max_reminders_per_run) continue;
      const stage = ev.action === 'reminder1' ? 1 : 2;
      const col = stage === 1 ? 'reminder1_at' : 'reminder2_at';
      // Claim first (at-most-once): no duplicate reminders even if two runs overlap.
      const claim = await ctx.db.run(
        `UPDATE memberships SET reminder_stage = ?, ${col} = ? WHERE id = ? AND status = 'active' AND reminder_stage < ? AND last_activity_at = ?`,
        stage, ctx.now, m.id, stage, m.last_activity_at,
      );
      if (claim.changes === 0) continue;
      let delivered = false;
      if (s.reminders_enabled) {
        const text = stage === 1 ? reminder1Text(ctx, m) : reminder2Text(ctx, ev.deadline);
        delivered = await safeDm(ctx, m.user_id, text);
      }
      await logEvent(ctx, delivered ? `reminder${stage}_sent` : `reminder${stage}_not_delivered`, m.user_id, m.id);
      if (stage === 1) report.reminders1++; else report.reminders2++;
      continue;
    }
    if (ev.action !== 'remove') continue;
    if (removalsDone >= s.max_removals_per_run) continue;
    // Dry run: people already reported stay reported; no need to ask Telegram again.
    if (s.removal_mode !== 'live' && m.dry_run_flagged_at !== null) { report.dryRun++; continue; }
    if (!guardChecked) {
      guardChecked = true;
      report.removalBlocked = await removalGuard(ctx);
      await setState(ctx, 'last_removal_block', report.removalBlocked ?? '');
    }
    if (report.removalBlocked) break;
    const outcome = await removeOne(ctx, m);
    if (outcome === 'removed') { report.removed++; removalsDone++; }
    if (outcome === 'dry_run') { report.dryRun++; removalsDone++; }
  }
  await setState(ctx, 'last_sweep', JSON.stringify({ at: ctx.now, ...report }));
  return report;
}

function reminder1Text(ctx: Ctx, m: MembershipRow): string {
  const s = ctx.settings;
  const tm = testMode(ctx);
  if (m.last_contribution_at === null) {
    return t().reminder1New(formatThreshold(s.new_member_hours - (s.removal_hours - s.reminder1_hours), tm));
  }
  return t().reminder1(formatThreshold(s.reminder1_hours, tm));
}

function reminder2Text(ctx: Ctx, deadline: number): string {
  const removeAt = Math.max(deadline, ctx.now + ctx.settings.min_notice_hours * unit(ctx));
  const remaining = removeAt - ctx.now;
  let text: string;
  if (testMode(ctx)) text = formatThreshold(Math.max(1, Math.round(remaining / 60)), true);
  else if (remaining <= 48 * 3600) text = plural(Math.max(1, Math.round(remaining / 3600)), 'oră', 'ore');
  else text = formatRemaining(remaining);
  return t().reminder2(text);
}

type RemovalOutcome = 'removed' | 'dry_run' | 'skipped';

/** Removes one inactive member, with every re-check needed to avoid mistakes. */
async function removeOne(ctx: Ctx, candidate: MembershipRow): Promise<RemovalOutcome> {
  const s = ctx.settings;
  const groupId = s.group_chat_id!;
  // 1. Re-read the membership and the latest recording right before acting.
  const m = await ctx.db.first<MembershipRow>('SELECT * FROM memberships WHERE id = ?', candidate.id);
  if (!m || m.status !== 'active') return 'skipped';
  const latest = await ctx.db.first<{ last: number | null }>(
    `SELECT MAX(sent_at) AS last FROM submissions WHERE community_id = ? AND user_id = ? AND status = 'counted'`, COMMUNITY_ID, m.user_id,
  );
  if (latest?.last && latest.last > m.last_activity_at) {
    await ctx.db.run(
      'UPDATE memberships SET last_activity_at = ?, last_contribution_at = ?, reminder_stage = 0, reminder1_at = NULL, reminder2_at = NULL WHERE id = ? AND last_activity_at < ?',
      latest.last, latest.last, m.id, latest.last,
    );
    await logError(ctx, 'consistency', 'Activitate lipsă corectată înainte de eliminare', { membership: m.id });
    return 'skipped';
  }
  if (evaluate(m, s, unit(ctx), ctx.now).action !== 'remove') return 'skipped';

  // 2. Verify current membership with Telegram. Never remove admins or bots.
  let cm: { status: string; is_member?: boolean; user: { is_bot: boolean } };
  try {
    cm = (await ctx.tg.getChatMember(groupId, m.user_id)) as typeof cm;
  } catch (e) {
    await logError(ctx, 'removal', e, { step: 'getChatMember', membership: m.id });
    return 'skipped';
  }
  if (!isInChat(cm.status, cm.is_member)) {
    await endMembership(ctx, m, 'missing', { tg_status: cm.status });
    return 'skipped';
  }
  if (cm.user.is_bot || cm.status === 'administrator' || cm.status === 'creator') {
    await ctx.db.run('UPDATE memberships SET tg_role = ? WHERE id = ?', roleOf(cm.status), m.id);
    return 'skipped';
  }

  // 3. Dry run: report once per inactivity period, remove nobody.
  if (s.removal_mode !== 'live') {
    if (m.dry_run_flagged_at === null) {
      await ctx.db.batch([
        ctx.db.prepare('UPDATE memberships SET dry_run_flagged_at = ? WHERE id = ?', ctx.now, m.id),
        eventStmt(ctx, 'removal_dry_run', m.user_id, m.id, { contributions: m.contributions }),
      ]);
    }
    return 'dry_run';
  }

  // 4. Live: claim the membership (fails if a recording arrived meanwhile).
  const claim = await ctx.db.run(
    `UPDATE memberships SET status = 'removing' WHERE id = ? AND status = 'active' AND last_activity_at = ?`, m.id, m.last_activity_at,
  );
  if (claim.changes === 0) return 'skipped';
  try {
    await ctx.tg.banChatMember(groupId, m.user_id, ctx.now + 60);
  } catch (e) {
    await ctx.db.run(`UPDATE memberships SET status = 'active' WHERE id = ? AND status = 'removing'`, m.id);
    await logError(ctx, 'removal', e, { step: 'ban', membership: m.id });
    return 'skipped';
  }
  let unbanPending = 0;
  try {
    await ctx.tg.unbanChatMember(groupId, m.user_id); // not a permanent ban: they can rejoin
  } catch (e) {
    unbanPending = 1;
    await logError(ctx, 'removal', e, { step: 'unban', membership: m.id });
  }
  await ctx.db.batch([
    ctx.db.prepare(
      `UPDATE memberships SET status = 'ended', ended_at = ?, end_reason = 'removed_inactivity', unban_pending = ? WHERE id = ? AND status = 'removing'`,
      ctx.now, unbanPending, m.id,
    ),
    eventStmt(ctx, 'removed_inactivity', m.user_id, m.id, { contributions: m.contributions }),
  ]);

  // 5. Final race check: did a recording land while we were removing?
  const after = await ctx.db.first<{ last_activity_at: number }>('SELECT last_activity_at FROM memberships WHERE id = ?', m.id);
  if (after && after.last_activity_at !== m.last_activity_at) {
    await ctx.db.batch([
      ctx.db.prepare(`UPDATE memberships SET end_reason = 'missing' WHERE id = ?`, m.id),
      eventStmt(ctx, 'removal_reverted', m.user_id, m.id),
    ]);
    await safeDm(ctx, m.user_id, t().removalReverted(s.community_name));
    await issueInvite(ctx, m.user_id);
    return 'skipped';
  }
  const tm = testMode(ctx);
  const text = m.last_contribution_at === null
    ? t().removedNoContribution(formatThreshold(s.new_member_hours, tm))
    : t().removed(formatThreshold(s.removal_hours, tm));
  await safeDm(ctx, m.user_id, text, { reply_markup: inline([[[t().btn.comeBack, 'ob:join']]]) });
  return 'removed';
}

/** If an unban failed earlier, retry so nobody stays banned. */
async function retryPendingUnbans(ctx: Ctx): Promise<void> {
  const groupId = ctx.settings.group_chat_id;
  if (!groupId) return;
  const rows = await ctx.db.all<{ id: number; user_id: number }>('SELECT id, user_id FROM memberships WHERE unban_pending = 1 LIMIT 5');
  for (const r of rows) {
    if (used(ctx) >= RUN_BUDGET) return;
    try {
      await ctx.tg.unbanChatMember(groupId, r.user_id);
      await ctx.db.run('UPDATE memberships SET unban_pending = 0 WHERE id = ?', r.id);
    } catch (e) {
      await logError(ctx, 'removal', e, { step: 'unban_retry', membership: r.id });
    }
  }
}

async function cleanup(ctx: Ctx): Promise<void> {
  try {
    await ctx.db.batch([
      ctx.db.prepare('DELETE FROM processed_updates WHERE processed_at < ?', ctx.now - 3 * 86400),
      ctx.db.prepare('DELETE FROM update_failures WHERE last_at < ?', ctx.now - 3 * 86400),
      ctx.db.prepare('DELETE FROM chat_state WHERE expires_at < ?', ctx.now),
      ctx.db.prepare('DELETE FROM error_log WHERE at < ?', ctx.now - 90 * 86400),
    ]);
  } catch (e) {
    await logError(ctx, 'cleanup', e);
  }
}
