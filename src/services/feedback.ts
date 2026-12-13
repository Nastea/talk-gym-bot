import type { CallbackQuery, InlineKeyboardMarkup } from '@grammyjs/types';
import type { Ctx } from '../context';
import { logError, logEvent } from '../db/repo';
import { t } from '../i18n';
import { TelegramError } from '../telegram/api';

export type FeedbackPref = 'pending' | 'feedback_requested' | 'practice_only';

/** Buttons under a recording. Callback data: fb:<submissionId>:<f|p|c>. */
export function feedbackKeyboard(submissionId: number, pref: FeedbackPref | 'choose'): InlineKeyboardMarkup {
  const b = t().btn;
  if (pref === 'pending' || pref === 'choose') {
    return { inline_keyboard: [[
      { text: b.feedbackYes, callback_data: `fb:${submissionId}:f` },
      { text: b.feedbackNo, callback_data: `fb:${submissionId}:p` },
    ]] };
  }
  return { inline_keyboard: [[{ text: b.feedbackChange, callback_data: `fb:${submissionId}:c` }]] };
}

export function feedbackText(pref: FeedbackPref): string {
  if (pref === 'feedback_requested') return t().feedbackRequested;
  if (pref === 'practice_only') return t().feedbackPracticeOnly;
  return t().feedbackPending;
}

/**
 * Handles a press on the feedback buttons. Only the author of the recording
 * may choose; the existing bot message is edited (no new messages).
 */
export async function handleFeedbackCallback(ctx: Ctx, cq: CallbackQuery, data: string): Promise<void> {
  const m = /^fb:(\d+):([fpc])$/.exec(data);
  if (!m) { await ctx.tg.answerCallbackQuery(cq.id); return; }
  const subId = Number(m[1]);
  const action = m[2];
  const sub = await ctx.db.first<{ id: number; user_id: number; feedback_pref: FeedbackPref; feedback_message_id: number | null; status: string }>(
    'SELECT id, user_id, feedback_pref, feedback_message_id, status FROM submissions WHERE id = ?', subId,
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

  if (action === 'c') {
    await edit(ctx, msg.chat.id, msg.message_id, `${feedbackText(sub.feedback_pref)}\n\n${t().feedbackChoose}`, feedbackKeyboard(sub.id, 'choose'));
    await ctx.tg.answerCallbackQuery(cq.id);
    return;
  }

  const pref: FeedbackPref = action === 'f' ? 'feedback_requested' : 'practice_only';
  if (pref !== sub.feedback_pref) {
    await ctx.db.run('UPDATE submissions SET feedback_pref = ?, feedback_updated_at = ? WHERE id = ?', pref, ctx.now, sub.id);
    await logEvent(ctx, 'feedback_pref_set', sub.user_id, null, { submission: sub.id, pref, previous: sub.feedback_pref });
  }
  // Edit even if unchanged (the message may still show the choice buttons); "not modified" is harmless.
  const ok = await edit(ctx, msg.chat.id, msg.message_id, feedbackText(pref), feedbackKeyboard(sub.id, pref));
  await ctx.tg.answerCallbackQuery(cq.id, ok ? t().feedbackSaved : t().feedbackUnavailable);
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
