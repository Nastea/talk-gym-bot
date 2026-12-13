import type { User } from '@grammyjs/types';
import { COMMUNITY_ID, type Ctx } from '../context';
import { eventStmt, getOpenMembership, getRegistration, logError } from '../db/repo';
import { t } from '../i18n';
import { inline } from './ui';

/** "Setări notificări" screen. */
export async function showSettings(ctx: Ctx, userId: number, editMessageId?: number): Promise<void> {
  const reg = await getRegistration(ctx, userId);
  const s = {
    confirmations: (reg?.notify_confirmations ?? 1) === 1,
    daily: (reg?.notify_daily_prompt ?? 0) === 1,
    dailyAvailable: ctx.settings.daily_prompts_enabled,
    research: (reg?.research_consent ?? 0) === 1,
  };
  const m = t();
  const rows: [string, string][][] = [[[m.toggleConfirmations(s.confirmations), 'st:conf']]];
  if (s.dailyAvailable) rows.push([[m.toggleDaily(s.daily), 'st:daily']]);
  rows.push([[m.toggleResearch(s.research), 'st:research']], [[m.btn.privacy, 'ob:privacy']], [[m.btn.deleteMyData, 'st:delete']]);
  const text = m.settingsTitle(s);
  if (editMessageId) {
    try { await ctx.tg.editMessageText(userId, editMessageId, text, inline(rows)); return; } catch { /* fall through and send new */ }
  }
  await ctx.tg.sendMessage(userId, text, { reply_markup: inline(rows) });
}

export async function toggleSetting(ctx: Ctx, from: User, which: 'conf' | 'daily' | 'research', messageId?: number): Promise<void> {
  await ctx.db.run('INSERT OR IGNORE INTO registrations (community_id, user_id, started_at) VALUES (?, ?, ?)', COMMUNITY_ID, from.id, ctx.now);
  if (which === 'conf') {
    await ctx.db.run('UPDATE registrations SET notify_confirmations = 1 - notify_confirmations WHERE community_id = ? AND user_id = ?', COMMUNITY_ID, from.id);
  } else if (which === 'daily') {
    await ctx.db.run('UPDATE registrations SET notify_daily_prompt = 1 - notify_daily_prompt WHERE community_id = ? AND user_id = ?', COMMUNITY_ID, from.id);
  } else {
    const reg = await getRegistration(ctx, from.id);
    const next = reg?.research_consent ? 0 : 1;
    await ctx.db.batch([
      ctx.db.prepare('UPDATE registrations SET research_consent = ?, research_consent_at = ? WHERE community_id = ? AND user_id = ?',
        next, ctx.now, COMMUNITY_ID, from.id),
      eventStmt(ctx, next ? 'research_consent_given' : 'research_consent_withdrawn', from.id, null),
    ]);
  }
  await showSettings(ctx, from.id, messageId);
}

export async function askDeleteData(ctx: Ctx, userId: number): Promise<void> {
  await ctx.tg.sendMessage(userId, t().deleteConfirm, {
    reply_markup: inline([[[t().btn.confirm, 'st:delete!'], [t().btn.cancel, 'st:menu']]]),
  });
}

/**
 * Deletes everything stored about a person. If they are in the group they are
 * removed (not banned), because participation can no longer be tracked.
 * An anonymous event without user id is kept so totals remain explainable.
 */
export async function deleteUserData(ctx: Ctx, userId: number): Promise<void> {
  const open = await getOpenMembership(ctx, userId);
  const groupId = ctx.settings.group_chat_id;
  if (open && groupId && open.tg_role !== 'administrator' && open.tg_role !== 'creator') {
    try {
      await ctx.tg.banChatMember(groupId, userId, ctx.now + 60);
      await ctx.tg.unbanChatMember(groupId, userId);
    } catch (e) {
      await logError(ctx, 'data_deletion', e, { step: 'remove_from_group' });
    }
  }
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM submissions WHERE user_id = ?', userId),
    ctx.db.prepare('DELETE FROM events WHERE user_id = ?', userId),
    ctx.db.prepare('DELETE FROM memberships WHERE user_id = ?', userId),
    ctx.db.prepare('DELETE FROM invite_links WHERE user_id = ?', userId),
    ctx.db.prepare('DELETE FROM registrations WHERE user_id = ?', userId),
    ctx.db.prepare('DELETE FROM chat_state WHERE user_id = ?', userId),
    ctx.db.prepare('DELETE FROM users WHERE id = ?', userId),
    eventStmt(ctx, 'data_deleted', null, null),
  ]);
  await ctx.tg.sendMessage(userId, t().deleteDone, { reply_markup: { remove_keyboard: true } });
}
