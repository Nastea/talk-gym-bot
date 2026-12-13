import type { ChatJoinRequest, Message, User } from '@grammyjs/types';
import { COMMUNITY_ID, type Ctx } from '../context';
import { eventStmt, getOpenMembership, getRegistration, logError, logEvent, upsertUser } from '../db/repo';
import { formatThreshold } from '../i18n/format';
import { t } from '../i18n';
import { TelegramError } from '../telegram/api';
import { endMembership, isInChat, openMembership } from './membership';
import { safeDm } from './notify';
import { inline, mainMenu, rulesParams, startLink } from './ui';

/** /start in private chat: welcome, rules, and the main menu. */
export async function handleStart(ctx: Ctx, msg: Message, from: User): Promise<void> {
  await upsertUser(ctx, from, true);
  const reg = await getRegistration(ctx, from.id);
  if (!reg) {
    await ctx.db.batch([
      ctx.db.prepare('INSERT OR IGNORE INTO registrations (community_id, user_id, started_at) VALUES (?, ?, ?)', COMMUNITY_ID, from.id, ctx.now),
      eventStmt(ctx, 'bot_started', from.id, null),
    ]);
  }
  const p = rulesParams(ctx);
  if (reg?.rules_accepted_at) {
    const open = await getOpenMembership(ctx, from.id);
    if (open) {
      await ctx.tg.sendMessage(from.id, t().alreadyMember, { reply_markup: mainMenu() });
    } else {
      await ctx.tg.sendMessage(from.id, t().welcomeBack(from.first_name), { reply_markup: mainMenu() });
      await issueInvite(ctx, from.id);
    }
    return;
  }
  await ctx.tg.sendMessage(from.id, t().welcome(from.first_name, p), { reply_markup: mainMenu() });
  await sendRules(ctx, from.id, true);
}

export async function sendRules(ctx: Ctx, chatId: number, withAccept: boolean): Promise<void> {
  const b = t().btn;
  const rows: [string, string][][] = withAccept ? [[[b.acceptRules, 'ob:accept']], [[b.privacy, 'ob:privacy']]] : [[[b.privacy, 'ob:privacy']]];
  await ctx.tg.sendMessage(chatId, t().rules(rulesParams(ctx)), { reply_markup: inline(rows) });
}

/** "Accept regulile" pressed. */
export async function acceptRules(ctx: Ctx, from: User): Promise<void> {
  await upsertUser(ctx, from, true);
  const res = await ctx.db.batch([
    ctx.db.prepare('INSERT OR IGNORE INTO registrations (community_id, user_id, started_at) VALUES (?, ?, ?)', COMMUNITY_ID, from.id, ctx.now),
    ctx.db.prepare(
      `UPDATE registrations SET rules_accepted_at = ?, rules_version = ? WHERE community_id = ? AND user_id = ? AND (rules_accepted_at IS NULL OR rules_version != ?)`,
      ctx.now, ctx.settings.rules_version, COMMUNITY_ID, from.id, ctx.settings.rules_version,
    ),
  ]);
  if ((res[1].meta.changes ?? 0) > 0) {
    await logEvent(ctx, 'rules_accepted', from.id, null, { version: ctx.settings.rules_version });
    // If they were already in the group without onboarding, mark them registered.
    await ctx.db.run(`UPDATE memberships SET registered = 1 WHERE community_id = ? AND user_id = ? AND status != 'ended'`, COMMUNITY_ID, from.id);
  }
  await issueInvite(ctx, from.id);
}

/**
 * Sends the person a personal, expiring invite link. The link creates a
 * join request; the bot approves it only for people who accepted the rules,
 * so a shared link is useless to anyone else.
 */
export async function issueInvite(ctx: Ctx, userId: number): Promise<void> {
  const groupId = ctx.settings.group_chat_id;
  if (!groupId) {
    await ctx.tg.sendMessage(userId, t().groupNotConfigured);
    return;
  }
  const reg = await getRegistration(ctx, userId);
  if (!reg?.rules_accepted_at) {
    await ctx.tg.sendMessage(userId, t().needRulesFirst);
    await sendRules(ctx, userId, true);
    return;
  }
  const open = await getOpenMembership(ctx, userId);
  if (open) {
    // Double-check with Telegram, in case we missed a "left" update.
    try {
      const cm = await ctx.tg.getChatMember(groupId, userId) as { status: string; is_member?: boolean };
      if (isInChat(cm.status, cm.is_member)) {
        await ctx.tg.sendMessage(userId, t().alreadyMember, { reply_markup: mainMenu() });
        return;
      }
      await endMembership(ctx, open, 'missing');
    } catch (e) {
      await logError(ctx, 'invite', e, { userId });
      await ctx.tg.sendMessage(userId, t().alreadyMember, { reply_markup: mainMenu() });
      return;
    }
  }
  const ttlSec = ctx.settings.invite_ttl_hours * 3600;
  try {
    const link = await ctx.tg.createChatInviteLink(groupId, `cg-${userId}`, ctx.now + ttlSec);
    await ctx.db.batch([
      ctx.db.prepare(
        'INSERT OR REPLACE INTO invite_links (link, community_id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        link.invite_link, COMMUNITY_ID, userId, ctx.now, ctx.now + ttlSec,
      ),
      eventStmt(ctx, 'invite_issued', userId, null),
    ]);
    await ctx.tg.sendMessage(
      userId,
      t().rulesAccepted(ctx.settings.community_name) + '\n\n' + t().inviteLink(formatThreshold(ctx.settings.invite_ttl_hours, false)),
      { reply_markup: { inline_keyboard: [[{ text: t().btn.openGroup, url: link.invite_link }]] } },
    );
  } catch (e) {
    await logError(ctx, 'invite', e, { userId });
    await ctx.tg.sendMessage(userId, t().inviteFailed);
  }
}

/** A join request for the group: approve registered people, decline others with directions. */
export async function handleJoinRequest(ctx: Ctx, req: ChatJoinRequest): Promise<void> {
  if (req.chat.id !== ctx.settings.group_chat_id) return;
  const user = req.from;
  if (user.is_bot) return;
  await upsertUser(ctx, user);
  const reg = await getRegistration(ctx, user.id);
  if (reg?.rules_accepted_at) {
    try {
      await ctx.tg.approveChatJoinRequest(req.chat.id, user.id);
    } catch (e) {
      if (!(e instanceof TelegramError && /USER_ALREADY_PARTICIPANT|HIDE_REQUESTER_MISSING/i.test(e.description))) throw e;
    }
    if (req.invite_link?.invite_link) {
      await ctx.db.run('UPDATE invite_links SET used_at = COALESCE(used_at, ?) WHERE link = ?', ctx.now, req.invite_link.invite_link);
    }
    await logEvent(ctx, 'join_request_approved', user.id, null);
    // chat_member update will normally do this too; openMembership is idempotent.
    await openMembership(ctx, user, 'join_request', 'member');
    return;
  }
  try {
    await ctx.tg.declineChatJoinRequest(req.chat.id, user.id);
  } catch (e) {
    await logError(ctx, 'join_request', e, { userId: user.id });
  }
  await logEvent(ctx, 'join_request_declined', user.id, null);
  // Telegram lets the bot write to the requester for 5 minutes via user_chat_id.
  await safeDm(ctx, req.user_chat_id, t().joinRequestDeclined(ctx.settings.community_name), {
    reply_markup: { inline_keyboard: [[{ text: t().btn.readRules, url: await startLink(ctx) }]] },
  });
}

