import type { Message } from '@grammyjs/types';
import { COMMUNITY_ID, type Ctx } from '../context';
import { eventStmt, getLatestMembership, getOpenMembership, getRegistration, getUser, logError, upsertUser } from '../db/repo';
import { t } from '../i18n';
import { localDay } from '../time';
import { TelegramError } from '../telegram/api';
import { feedbackKeyboard } from './feedback';
import { openMembership } from './membership';
import { safeDm } from './notify';
import { issueInvite } from './onboarding';

export type MediaType = 'video' | 'video_note' | 'voice' | 'audio' | 'document' | 'animation';

export interface Classified {
  mediaType: MediaType;
  duration: number | null;
  fileUniqueId: string | null;
}

/** Recognises recordings in a message. Returns null for text, photos, stickers, links... */
export function classify(msg: Message): Classified | null {
  if (msg.video) return { mediaType: 'video', duration: msg.video.duration ?? null, fileUniqueId: msg.video.file_unique_id };
  if (msg.video_note) return { mediaType: 'video_note', duration: msg.video_note.duration ?? null, fileUniqueId: msg.video_note.file_unique_id };
  if (msg.voice) return { mediaType: 'voice', duration: msg.voice.duration ?? null, fileUniqueId: msg.voice.file_unique_id };
  if (msg.audio) return { mediaType: 'audio', duration: msg.audio.duration ?? null, fileUniqueId: msg.audio.file_unique_id };
  if (msg.animation) return null; // GIFs are not recordings
  if (msg.document) {
    const mime = msg.document.mime_type ?? '';
    if (mime.startsWith('video/') || mime.startsWith('audio/')) {
      // Telegram gives no duration for files sent "as document".
      return { mediaType: 'document', duration: null, fileUniqueId: msg.document.file_unique_id };
    }
  }
  return null;
}

export type Verdict = { ok: true } | { ok: false; reason: 'forwarded' | 'no_duration' | 'too_short' | 'duplicate_file' };

/** Pure rule check (the duplicate-file rule is applied separately). */
export function judge(msg: Message, c: Classified, minSec: number): Verdict {
  const forwarded = Boolean((msg as { forward_origin?: unknown }).forward_origin) || Boolean((msg as { forward_date?: number }).forward_date);
  if (forwarded) return { ok: false, reason: 'forwarded' };
  if (c.duration === null) return { ok: false, reason: 'no_duration' };
  if (c.duration < minSec) return { ok: false, reason: 'too_short' };
  return { ok: true };
}

/**
 * A message in the community group. Only recordings are looked at; nothing
 * is downloaded or stored except metadata. No public reply except the
 * feedback-preference buttons under counted recordings.
 */
export async function handleGroupMessage(ctx: Ctx, msg: Message): Promise<void> {
  const from = msg.from;
  if (!from || from.is_bot || msg.sender_chat || msg.is_automatic_forward) return;
  const c = classify(msg);
  if (!c) return;

  await upsertUser(ctx, from);
  const verdict = judge(msg, c, ctx.settings.min_duration_sec);
  const sentAt = msg.date;

  // Find (or create) the membership this recording belongs to.
  let membership = await getOpenMembership(ctx, from.id);
  let reverted = false;
  if (!membership) {
    const latest = await getLatestMembership(ctx, from.id);
    if (verdict.ok && latest?.end_reason === 'removed_inactivity' && latest.ended_at !== null && sentAt <= latest.ended_at) {
      // Sent just before an inactivity removal but processed after it: undo.
      membership = latest;
      reverted = true;
    } else {
      membership = (await openMembership(ctx, from, 'pre_existing', 'member', { notify: false })).membership;
    }
  }

  let status: 'counted' | 'rejected' = verdict.ok ? 'counted' : 'rejected';
  let reason: string | null = verdict.ok ? null : verdict.reason;
  if (verdict.ok && c.fileUniqueId) {
    const dup = await ctx.db.first(
      `SELECT id FROM submissions WHERE user_id = ? AND file_unique_id = ? AND status = 'counted' AND NOT (chat_id = ? AND message_id = ?) LIMIT 1`,
      from.id, c.fileUniqueId, msg.chat.id, msg.message_id,
    );
    if (dup) { status = 'rejected'; reason = 'duplicate_file'; }
  }

  const insert = ctx.db.prepare(
    `INSERT OR IGNORE INTO submissions (community_id, user_id, membership_id, chat_id, message_id, media_type, duration_sec, file_unique_id,
       sent_at, processed_at, local_day, status, reject_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    COMMUNITY_ID, from.id, membership.id, msg.chat.id, msg.message_id, c.mediaType, c.duration, c.fileUniqueId,
    sentAt, ctx.now, localDay(sentAt), status, reason,
  );

  if (status === 'rejected') {
    const [r] = await ctx.db.batch([insert]);
    if ((r.meta.changes ?? 0) === 0) return; // duplicate update
    await notifyRejected(ctx, from.id, reason!, c.duration ?? 0);
    return;
  }

  // Idempotent membership update: safe to repeat; handles out-of-order messages
  // (uses MAX) and resets reminders only when this recording is newer.
  const update = ctx.db.prepare(
    `UPDATE memberships SET
       reminder_stage = CASE WHEN ? > last_activity_at THEN 0 ELSE reminder_stage END,
       reminder1_at = CASE WHEN ? > last_activity_at THEN NULL ELSE reminder1_at END,
       reminder2_at = CASE WHEN ? > last_activity_at THEN NULL ELSE reminder2_at END,
       dry_run_flagged_at = CASE WHEN ? > last_activity_at THEN NULL ELSE dry_run_flagged_at END,
       last_activity_at = MAX(last_activity_at, ?),
       last_contribution_at = MAX(COALESCE(last_contribution_at, 0), ?),
       contributions = (SELECT COUNT(*) FROM submissions WHERE membership_id = ? AND status = 'counted')
     WHERE id = ?`,
    sentAt, sentAt, sentAt, sentAt, sentAt, sentAt, membership.id, membership.id,
  );
  const [ins] = await ctx.db.batch([insert, update]);
  if ((ins.meta.changes ?? 0) === 0) return; // retried webhook / repeated processing
  const sub = await ctx.db.first<{ id: number }>('SELECT id FROM submissions WHERE chat_id = ? AND message_id = ?', msg.chat.id, msg.message_id);

  if (reverted) await revertRemoval(ctx, membership.id, from.id);

  if (ctx.settings.feedback_buttons_enabled && sub) {
    try {
      const reply = await ctx.tg.sendMessage(msg.chat.id, t().feedbackPending, {
        reply_to_message_id: msg.message_id, disable_notification: true, reply_markup: feedbackKeyboard(ctx, sub.id, 'initial'),
      });
      await ctx.db.run('UPDATE submissions SET feedback_message_id = ? WHERE id = ?', reply.message_id, sub.id);
    } catch (e) {
      if (!(e instanceof TelegramError && /replied message not found|message to be replied not found/i.test(e.description))) {
        await logError(ctx, 'feedback_buttons', e, { submission: sub.id });
      }
    }
  }

  if (ctx.settings.private_confirmations_enabled) {
    const [reg, user] = await Promise.all([getRegistration(ctx, from.id), getUser(ctx, from.id)]);
    if (user?.can_dm && (reg?.notify_confirmations ?? 1)) {
      const total = await ctx.db.first<{ n: number }>(
        `SELECT COUNT(*) AS n FROM submissions WHERE community_id = ? AND user_id = ? AND status = 'counted'`, COMMUNITY_ID, from.id,
      );
      await safeDm(ctx, from.id, t().submissionCounted(t().mediaName[c.mediaType], c.duration ?? 0, total?.n ?? 1), { disable_notification: true });
    }
  }
}

async function notifyRejected(ctx: Ctx, userId: number, reason: string, duration: number): Promise<void> {
  const user = await getUser(ctx, userId);
  if (!user?.can_dm) return;
  const fn = t().rejected[reason] ?? t().rejected.unsupported;
  await safeDm(ctx, userId, fn(duration, ctx.settings.min_duration_sec), { disable_notification: true });
}

/** The person was removed while their recording was in flight: restore them. */
async function revertRemoval(ctx: Ctx, membershipId: number, userId: number): Promise<void> {
  await ctx.db.batch([
    ctx.db.prepare(
      `UPDATE memberships SET end_reason = 'missing' WHERE id = ? AND end_reason = 'removed_inactivity'`, membershipId,
    ),
    eventStmt(ctx, 'removal_reverted', userId, membershipId),
  ]);
  await safeDm(ctx, userId, t().removalReverted(ctx.settings.community_name));
  await issueInvite(ctx, userId);
}
