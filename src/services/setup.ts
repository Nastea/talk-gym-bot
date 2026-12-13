import type { Message, User } from '@grammyjs/types';
import { saveSettingStmt } from '../config/settings';
import { COMMUNITY_ID, isAdmin, type Ctx } from '../context';
import { eventStmt, logError } from '../db/repo';
import { t, ta } from '../i18n';
import { botIdFromToken } from './membership';

/** Rights the bot needs in the group. */
export async function missingRights(ctx: Ctx, chatId: number): Promise<string[]> {
  const me = (await ctx.tg.getChatMember(chatId, botIdFromToken(ctx.env.TELEGRAM_BOT_TOKEN))) as {
    status: string; can_invite_users?: boolean; can_restrict_members?: boolean;
  };
  if (me.status !== 'administrator') return ['administrator'];
  const missing: string[] = [];
  if (!me.can_invite_users) missing.push('invitare utilizatori prin link');
  if (!me.can_restrict_members) missing.push('blocare/eliminare utilizatori');
  return missing;
}

export async function setBotCommands(ctx: Ctx): Promise<void> {
  try {
    await ctx.tg.setMyCommands([
      { command: 'start', description: 'Începe / meniul principal' },
      { command: 'progres', description: 'Progresul meu' },
      { command: 'reguli', description: 'Regulile comunității' },
      { command: 'inspiratie', description: 'O idee de înregistrare' },
      { command: 'setari', description: 'Setări notificări și date' },
    ], { type: 'all_private_chats' });
  } catch (e) {
    await logError(ctx, 'setup', e);
  }
}

/** /setup written inside a group by its owner: connects the bot to this group. */
export async function handleSetupCommand(ctx: Ctx, msg: Message, from: User): Promise<void> {
  const a = ta();
  const chatId = msg.chat.id;
  let isCreator = false;
  try {
    const cm = (await ctx.tg.getChatMember(chatId, from.id)) as { status: string };
    isCreator = cm.status === 'creator';
  } catch (e) {
    await logError(ctx, 'setup', e);
  }
  const configured = ctx.settings.group_chat_id;

  if (configured && configured !== chatId) {
    if (!isAdmin(ctx, from.id)) { await ctx.tg.sendMessage(chatId, a.setupNotAllowed); return; }
    const title = (msg.chat as { title?: string }).title ?? '';
    await ctx.tg.sendMessage(from.id, a.setupMovePrivate(title), {
      reply_markup: { inline_keyboard: [
        [{ text: a.btn.moveWipe, callback_data: `ad:do:move:${chatId}:wipe` }],
        [{ text: a.btn.moveKeep, callback_data: `ad:do:move:${chatId}:keep` }],
        [{ text: t().btn.cancel, callback_data: 'ad:home' }],
      ] },
    }).catch(() => undefined);
    await ctx.tg.sendMessage(chatId, a.setupMoveAsk);
    return;
  }

  const allowed = isAdmin(ctx, from.id) || (isCreator && ctx.settings.owner_user_id === null);
  if (!allowed) { await ctx.tg.sendMessage(chatId, a.setupNotAllowed); return; }

  if (!configured) {
    const stmts = [saveSettingStmt(ctx.db, 'group_chat_id', chatId, ctx.now, from.id), eventStmt(ctx, 'group_connected', from.id, null, { chat: chatId })];
    if (ctx.settings.owner_user_id === null) stmts.push(saveSettingStmt(ctx.db, 'owner_user_id', from.id, ctx.now, from.id));
    await ctx.db.batch(stmts);
    ctx.settings.group_chat_id = chatId;
    if (ctx.settings.owner_user_id === null) ctx.settings.owner_user_id = from.id;
    await setBotCommands(ctx);
  }
  const missing = await missingRights(ctx, chatId);
  await ctx.tg.sendMessage(chatId, missing.length ? a.setupMissingRights(missing.join(', ')) : a.setupDone(ctx.settings.community_name));
}

/** Moves the community to another group (e.g. from the test group to the real one). */
export async function moveGroup(ctx: Ctx, from: User, newChatId: number, keepData: boolean): Promise<void> {
  if (!isAdmin(ctx, from.id) || !Number.isSafeInteger(newChatId) || newChatId >= 0) return;
  const stmts = [
    ctx.db.prepare(
      `UPDATE memberships SET status = 'ended', ended_at = ?, end_reason = 'group_changed' WHERE community_id = ? AND status != 'ended'`,
      ctx.now, COMMUNITY_ID,
    ),
  ];
  if (!keepData) {
    stmts.push(
      ctx.db.prepare('DELETE FROM submissions WHERE community_id = ?', COMMUNITY_ID),
      ctx.db.prepare('DELETE FROM memberships WHERE community_id = ?', COMMUNITY_ID),
      ctx.db.prepare('DELETE FROM events WHERE community_id = ?', COMMUNITY_ID),
      ctx.db.prepare('DELETE FROM invite_links WHERE community_id = ?', COMMUNITY_ID),
    );
  }
  stmts.push(
    saveSettingStmt(ctx.db, 'group_chat_id', newChatId, ctx.now, from.id),
    saveSettingStmt(ctx.db, 'test_mode', false, ctx.now, from.id),
    eventStmt(ctx, 'group_moved', from.id, null, { chat: newChatId, keepData }),
  );
  await ctx.db.batch(stmts);
  ctx.settings.group_chat_id = newChatId;
  ctx.settings.test_mode = false;
  const missing = await missingRights(ctx, newChatId).catch(() => ['?']);
  await ctx.tg.sendMessage(from.id, missing.length ? ta().setupMissingRights(missing.join(', ')) : ta().setupDone(ctx.settings.community_name));
}

/** A basic group was upgraded to a supergroup: Telegram changes its id. */
export async function handleMigration(ctx: Ctx, oldId: number, newId: number): Promise<void> {
  if (ctx.settings.group_chat_id !== oldId) return;
  await ctx.db.batch([
    saveSettingStmt(ctx.db, 'group_chat_id', newId, ctx.now),
    eventStmt(ctx, 'group_migrated', null, null, { from: oldId, to: newId }),
  ]);
  ctx.settings.group_chat_id = newId;
}
