import type { CallbackQuery, InlineKeyboardMarkup } from '@grammyjs/types';
import type { Ctx } from '../context';
import { displayName, getUser, logError, logEvent } from '../db/repo';
import { t } from '../i18n';
import { TelegramError } from '../telegram/api';
import { safeDm } from './notify';

/**
 * Stored states: feedback_pref = 'pending' (default: no corrective feedback),
 * 'feedback_requested' (+ feedback_from = 'group' | 'admin'), or
 * 'practice_only' (explicitly chose no feedback after a change of mind).
 */
export type FeedbackPref = 'pending' | 'feedback_requested' | 'practice_only';
export type FeedbackFrom = 'group' | 'admin' | null;
export type FeedbackChoice = 'none' | 'group' | 'admin';

export function choiceOf(pref: FeedbackPref, from: FeedbackFrom): FeedbackChoice {
  if (pref !== 'feedback_requested') return 'none';
  return from === 'admin' ? 'admin' : 'group';
}

/**
 * Buttons under a recording. Callback data: fb:<submissionId>:<g|a|p|c>
 * (g = from group, a = from admin, p = no feedback, c = show choices again).
 */
export function feedbackKeyboard(ctx: Ctx, submissionId: number, mode: 'initial' | 'choose' | 'chosen'): InlineKeyboardMarkup {
  const b = t().btn;
  if (mode === 'chosen') return { inline_keyboard: [[{ text: b.feedbackChange, callback_data: `fb:${submissionId}:c` }]] };
  const row = [{ text: b.feedbackGroup, callback_data: `fb:${submissionId}:g` }];
  if (ctx.settings.feedback_admin_option && ctx.settings.owner_user_id) {
    row.push({ text: b.feedbackAdmin(ctx.settings.feedback_admin_name), callback_data: `fb:${submissionId}:a` });
  } else {
    row[0] = { text: b.feedbackYes, callback_data: `fb:${submissionId}:g` };
  }
  const rows = [row];
  if (mode === 'choose') rows.push([{ text: b.feedbackNo, callback_data: `fb:${submissionId}:p` }]);
  return { inline_keyboard: rows };
}

export function feedbackText(ctx: Ctx, choice: FeedbackChoice, explicitNone = false): string {
  if (choice === 'group') return t().feedbackRequested;
  if (choice === 'admin') return t().feedbackRequestedAdmin(ctx.settings.feedback_admin_name);
  return explicitNone ? t().feedbackPracticeOnly : t().feedbackPending;
}

/** t.me link to a message in a supergroup (works for members of the group). */
export function messageLink(chatId: number, messageId: number): string | null {
  const s = String(chatId);
  return s.startsWith('-100') ? `https://t.me/c/${s.slice(4)}/${messageId}` : null;
}

interface SubRow { id: number; user_id: number; chat_id: number | null; message_id: number | null; feedback_pref: FeedbackPref; feedback_from: FeedbackFrom; status: string }

/**
 * Handles a press on the feedback buttons. Only the author of the recording
 * may choose; the existing bot message is edited (no new group messages).
 */
export async function handleFeedbackCallback(ctx: Ctx, cq: CallbackQuery, data: string): Promise<void> {
  const m = /^fb:(\d+):([gapcf])$/.exec(data);
  if (!m) { await ctx.tg.answerCallbackQuery(cq.id); return; }
  const subId = Number(m[1]);
  const action = m[2] === 'f' ? 'g' : m[2]; // 'f' = legacy "Vreau feedback" buttons
  const sub = await ctx.db.first<SubRow>(
    'SELECT id, user_id, chat_id, message_id, feedback_pref, feedback_from, status FROM submissions WHERE id = ?', subId,
  );
  if (!sub || sub.status === 'voided') {
    await ctx.tg.answerCallbackQuery(cq.id, t().feedbackUnavailable);
    return;
  }
  if (cq.from.id !== sub.user_id) {
    await ctx.tg.answerCallbackQuery(cq.id, t().feedbackOnlyAuthor, true);
    return;
  }
  const msg = cq.message;
  if (!msg || msg.date === 0) { // 0 = inaccessible message
    await ctx.tg.answerCallbackQuery(cq.id, t().feedbackUnavailable);
    return;
  }
  const current = choiceOf(sub.feedback_pref, sub.feedback_from);

  if (action === 'c') {
    await edit(ctx, msg.chat.id, msg.message_id, `${feedbackText(ctx, current, sub.feedback_pref === 'practice_only')}\n\n${t().feedbackChoose}`,
      feedbackKeyboard(ctx, sub.id, 'choose'));
    await ctx.tg.answerCallbackQuery(cq.id);
    return;
  }

  const next: FeedbackChoice = action === 'g' ? 'group' : action === 'a' ? 'admin' : 'none';
  if (next === 'admin' && !(ctx.settings.feedback_admin_option && ctx.settings.owner_user_id)) {
    await ctx.tg.answerCallbackQuery(cq.id, t().feedbackUnavailable);
    return;
  }
  const pref: FeedbackPref = next === 'none' ? 'practice_only' : 'feedback_requested';
  const from: FeedbackFrom = next === 'none' ? null : next;
  const changed = pref !== sub.feedback_pref || from !== sub.feedback_from;
  if (changed) {
    await ctx.db.run('UPDATE submissions SET feedback_pref = ?, feedback_from = ?, feedback_updated_at = ? WHERE id = ?', pref, from, ctx.now, sub.id);
    await logEvent(ctx, 'feedback_pref_set', sub.user_id, null, { submission: sub.id, choice: next, previous: current });
  }
  // Edit even if unchanged (the message may still show the choice buttons); "not modified" is harmless.
  const ok = await edit(ctx, msg.chat.id, msg.message_id, feedbackText(ctx, next, true), feedbackKeyboard(ctx, sub.id, 'chosen'));
  await ctx.tg.answerCallbackQuery(cq.id, ok ? t().feedbackSaved : t().feedbackUnavailable);

  if (changed && next === 'admin') {
    const author = await getUser(ctx, sub.user_id);
    const link = sub.chat_id && sub.message_id ? messageLink(sub.chat_id, sub.message_id) : null;
    await safeDm(ctx, ctx.settings.owner_user_id!, t().feedbackAdminNotice(author ? displayName(author) : `#${sub.user_id}`, link));
  }
}

async function edit(ctx: Ctx, chatId: number, messageId: number, text: string, kb: InlineKeyboardMarkup): Promise<boolean> {
  try {
    await ctx.tg.editMessageText(chatId, messageId, text, kb);
    return true;
  } catch (e) {
    if (e instanceof TelegramError && e.notModified) return true;
    if (e instanceof TelegramError && e.messageGone) return false;
    await logError(ctx, 'feedback_edit', e);
    return false;
  }
}
