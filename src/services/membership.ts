import type { ChatMemberUpdated, User } from '@grammyjs/types';
import { COMMUNITY_ID, isAdmin, type Ctx } from '../context';
import {
  eventStmt, getLatestMembership, getOpenMembership, getRegistration, getUser, logError, upsertUser, type MembershipRow,
} from '../db/repo';
import { t } from '../i18n';
import { INTRO_PROMPT } from '../content/prompts.ro';
import { inline, mainMenu, rulesParams } from './ui';
import { safeDm } from './notify';

export type JoinSource = 'join_request' | 'invite_link' | 'added' | 'pre_existing' | 'unknown';

const IN_STATUSES = new Set(['member', 'administrator', 'creator']);

export function isInChat(status: string, isMember?: boolean): boolean {
  return IN_STATUSES.has(status) || (status === 'restricted' && isMember === true);
}

export function roleOf(status: string): 'member' | 'restricted' | 'administrator' | 'creator' {
  return status === 'administrator' || status === 'creator' || status === 'restricted' ? status : 'member';
}

export function botIdFromToken(token: string): number {
  return Number(token.split(':')[0]);
}

/**
 * Opens a membership period for a user who is now in the group.
 * Idempotent: if one is already open, returns it unchanged.
 */
export async function openMembership(
  ctx: Ctx, user: Pick<User, 'id'>, source: JoinSource, role: string, opts: { notify?: boolean; at?: number } = {},
): Promise<{ membership: MembershipRow; created: boolean }> {
  const existing = await getOpenMembership(ctx, user.id);
  if (existing) return { membership: existing, created: false };
  const reg = await getRegistration(ctx, user.id);
  const registered = reg?.rules_accepted_at ? 1 : 0;
  const previous = await getLatestMembership(ctx, user.id);
  const at = opts.at ?? ctx.now;
  const res = await ctx.db.run(
    `INSERT OR IGNORE INTO memberships (community_id, user_id, joined_at, join_source, registered, status, tg_role, last_activity_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    COMMUNITY_ID, user.id, at, source, registered, roleOf(role), at,
  );
  const membership = (await getOpenMembership(ctx, user.id))!;
  if (res.changes === 0) return { membership, created: false };

  const evts = [eventStmt(ctx, 'joined', user.id, membership.id, { source, registered: !!registered, returning: !!previous })];
  if (previous?.end_reason === 'removed_inactivity') {
    evts.push(eventStmt(ctx, 'rejoined_after_removal', user.id, membership.id, { previous: previous.id, gap_sec: at - (previous.ended_at ?? at) }));
  }
  await ctx.db.batch(evts);

  if (opts.notify !== false && source !== 'pre_existing') {
    const u = await getUser(ctx, user.id);
    if (u?.can_dm) {
      if (registered) {
        await safeDm(ctx, user.id, t().welcomeInGroupPrivate(ctx.settings.community_name, INTRO_PROMPT), { reply_markup: mainMenu() });
      } else {
        await safeDm(ctx, user.id, t().addedWithoutOnboarding(ctx.settings.community_name) + '\n\n' + t().rules(rulesParams(ctx)), {
          reply_markup: inline([[[t().btn.acceptRules, 'ob:accept']]]),
        });
      }
    }
  }
  return { membership, created: true };
}

/** Closes a membership period. Returns false if it was already closed. */
export async function endMembership(ctx: Ctx, m: Pick<MembershipRow, 'id' | 'user_id'>, reason: string, data?: unknown): Promise<boolean> {
  const res = await ctx.db.batch([
    ctx.db.prepare(
      `UPDATE memberships SET status = 'ended', ended_at = ?, end_reason = ? WHERE id = ? AND status != 'ended'`,
      ctx.now, reason, m.id,
    ),
  ]);
  if ((res[0].meta.changes ?? 0) === 0) return false;
  await ctx.db.batch([eventStmt(ctx, reason === 'left' ? 'left' : reason, m.user_id, m.id, data)]);
  return true;
}

/** Handles `chat_member` updates: joins, leaves, kicks, role changes. */
export async function handleChatMember(ctx: Ctx, upd: ChatMemberUpdated): Promise<void> {
  if (upd.chat.id !== ctx.settings.group_chat_id) return;
  const user = upd.new_chat_member.user;
  if (user.is_bot) return;
  const nm = upd.new_chat_member as { status: string; is_member?: boolean };
  const om = upd.old_chat_member as { status: string; is_member?: boolean };
  const nowIn = isInChat(nm.status, nm.is_member);
  const wasIn = isInChat(om.status, om.is_member);

  if (nowIn) {
    await upsertUser(ctx, user);
    const open = await getOpenMembership(ctx, user.id);
    if (open) {
      if (open.tg_role !== roleOf(nm.status)) {
        await ctx.db.run('UPDATE memberships SET tg_role = ? WHERE id = ?', roleOf(nm.status), open.id);
      }
      return;
    }
    if (wasIn && open === null) {
      // Missed join earlier (e.g. bot added after them): track from now.
      await openMembership(ctx, user, 'pre_existing', nm.status);
      return;
    }
    let source: JoinSource = 'unknown';
    if (upd.via_join_request || upd.invite_link?.creates_join_request) source = 'join_request';
    else if (upd.invite_link) source = 'invite_link';
    else if (upd.from.id !== user.id) source = 'added';
    if (upd.invite_link?.invite_link) {
      await ctx.db.run('UPDATE invite_links SET used_at = COALESCE(used_at, ?) WHERE link = ?', ctx.now, upd.invite_link.invite_link);
    }
    await openMembership(ctx, user, source, nm.status, { at: upd.date });
    return;
  }

  // Left or was removed.
  const open = await getOpenMembership(ctx, user.id);
  if (!open) return;
  const botId = botIdFromToken(ctx.env.TELEGRAM_BOT_TOKEN);
  if (upd.from.id === botId || open.status === 'removing') return; // our own removal: recorded by the code that did it
  const reason = upd.from.id === user.id ? 'left' : 'removed_admin';
  await endMembership(ctx, open, reason, { tg_status: nm.status });
}

/** Handles the bot itself being added to / removed from chats. */
export async function handleMyChatMember(ctx: Ctx, upd: ChatMemberUpdated): Promise<void> {
  const chatType = upd.chat.type;
  if (chatType !== 'group' && chatType !== 'supergroup') return;
  const status = (upd.new_chat_member as { status: string }).status;
  const configured = ctx.settings.group_chat_id;
  if (status === 'left' || status === 'kicked') {
    if (upd.chat.id === configured) await logError(ctx, 'group', 'Botul a fost scos din grupul comunității.', { chat: upd.chat.id });
    return;
  }
  if (configured && configured !== upd.chat.id) {
    // Restrict processing to the authorized group: leave any other group,
    // unless an admin added it (they may want to move the community there with /setup).
    if (!isAdmin(ctx, upd.from.id)) {
      try { await ctx.tg.leaveChat(upd.chat.id); } catch (e) { await logError(ctx, 'group', e); }
    }
  }
}
