import type { CallbackQuery, Message, Update } from '@grammyjs/types';
import { type Ctx } from './context';
import { takeChatState, upsertUser } from './db/repo';
import { t } from './i18n';
import { ta } from './i18n';
import { handleAdminCallback, handleAdminCommand, handleAdminInput } from './services/admin';
import { handleFeedbackCallback } from './services/feedback';
import { handleChatMember, handleMyChatMember } from './services/membership';
import { acceptRules, handleJoinRequest, handleStart, issueInvite, sendRules } from './services/onboarding';
import { askDeleteData, deleteUserData, showSettings, toggleSetting } from './services/privacy';
import { computeProgress, renderProgress } from './services/progress';
import { sendPrompt } from './services/prompts';
import { handleGroupMessage } from './services/submissions';
import { handleMigration, handleSetupCommand } from './services/setup';
import { mainMenu } from './services/ui';

/** Dispatches one Telegram update to the right handler. */
export async function handleUpdate(ctx: Ctx, update: Update): Promise<void> {
  if (update.message) return onMessage(ctx, update.message);
  if (update.callback_query) return onCallback(ctx, update.callback_query);
  if (update.chat_member) return handleChatMember(ctx, update.chat_member);
  if (update.my_chat_member) return handleMyChatMember(ctx, update.my_chat_member);
  if (update.chat_join_request) return handleJoinRequest(ctx, update.chat_join_request);
  // edited_message is deliberately ignored: edits never create, remove or
  // change counted contributions (see ARCHITECTURE.md → "Edits and deletions").
}

function command(text: string): { cmd: string; arg: string } | null {
  const m = /^\/([a-zA-Z_]+)(?:@\w+)?(?:\s+(.*))?$/s.exec(text.trim());
  return m ? { cmd: m[1].toLowerCase(), arg: (m[2] ?? '').trim() } : null;
}

async function onMessage(ctx: Ctx, msg: Message): Promise<void> {
  const from = msg.from;
  if (msg.chat.type === 'private') {
    if (!from || from.is_bot) return;
    return onPrivateMessage(ctx, msg);
  }
  if (msg.chat.type !== 'group' && msg.chat.type !== 'supergroup') return;
  if (msg.migrate_to_chat_id) return handleMigration(ctx, msg.chat.id, msg.migrate_to_chat_id);
  const c = msg.text ? command(msg.text) : null;
  if (c?.cmd === 'setup' && from && !from.is_bot) return handleSetupCommand(ctx, msg, from);
  if (msg.chat.id === ctx.settings.group_chat_id) return handleGroupMessage(ctx, msg);
}

async function onPrivateMessage(ctx: Ctx, msg: Message): Promise<void> {
  const from = msg.from!;
  const text = (msg.text ?? '').trim();
  const b = t().btn;
  const c = command(text);
  if (c?.cmd === 'start') return handleStart(ctx, msg, from);
  // Any private message proves we can write to this person.
  await upsertUser(ctx, from, true);
  if (c?.cmd === 'admin') return handleAdminCommand(ctx, msg, from);
  if (c?.cmd === 'id') { await ctx.tg.sendMessage(from.id, ta().yourId(from.id)); return; }
  if (c?.cmd === 'progres' || text === b.progress) {
    const p = await computeProgress(ctx, from.id);
    await ctx.tg.sendMessage(from.id, renderProgress(ctx, from.first_name, p), { reply_markup: mainMenu() });
    return;
  }
  if (c?.cmd === 'reguli' || text === b.rules) return sendRules(ctx, from.id, false);
  if (c?.cmd === 'inspiratie' || text === b.inspire) return sendPrompt(ctx, from.id);
  if (c?.cmd === 'setari' || text === b.settings) return showSettings(ctx, from.id);
  if (c?.cmd === 'intra' || text === b.join) return issueInvite(ctx, from.id);
  const state = await takeChatState(ctx, from.id);
  if (state && text) return handleAdminInput(ctx, from, state.state, state.data, text);
  await ctx.tg.sendMessage(from.id, t().unknownCommand, { reply_markup: mainMenu() });
}

async function onCallback(ctx: Ctx, cq: CallbackQuery): Promise<void> {
  const data = cq.data ?? '';
  if (data.startsWith('fb:')) return handleFeedbackCallback(ctx, cq, data);
  if (data.startsWith('ad:')) return handleAdminCallback(ctx, cq, data);
  // Everything else is a private-chat action.
  const from = cq.from;
  const messageId = cq.message?.message_id;
  await ctx.tg.answerCallbackQuery(cq.id).catch(() => undefined);
  switch (data) {
    case 'ob:accept': return acceptRules(ctx, from);
    case 'ob:privacy': await ctx.tg.sendMessage(from.id, t().privacy(ctx.settings.community_name)); return;
    case 'ob:join': await upsertUser(ctx, from, true); return issueInvite(ctx, from.id);
    case 'ob:rules': return sendRules(ctx, from.id, true);
    case 'st:conf': return toggleSetting(ctx, from, 'conf', messageId);
    case 'st:daily': return toggleSetting(ctx, from, 'daily', messageId);
    case 'st:research': return toggleSetting(ctx, from, 'research', messageId);
    case 'st:menu': return showSettings(ctx, from.id, messageId);
    case 'st:delete': return askDeleteData(ctx, from.id);
    case 'st:delete!': return deleteUserData(ctx, from.id);
    default:
      if (data.startsWith('pr:')) return sendPrompt(ctx, from.id, Number(data.slice(3)));
  }
}
