import type { InlineKeyboardMarkup, ReplyKeyboardMarkup } from '@grammyjs/types';
import { testMode, type Ctx } from '../context';
import { getState, setState } from '../db/repo';
import type { RulesParams } from '../i18n/ro';
import { t } from '../i18n';

export function mainMenu(): ReplyKeyboardMarkup {
  const b = t().btn;
  return {
    keyboard: [
      [{ text: b.progress }, { text: b.inspire }],
      [{ text: b.join }, { text: b.rules }],
      [{ text: b.settings }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function inline(rows: [string, string][][]): InlineKeyboardMarkup {
  return { inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) };
}

export function rulesParams(ctx: Ctx): RulesParams {
  const s = ctx.settings;
  return {
    community: s.community_name, minSec: s.min_duration_sec, r1: s.reminder1_hours, r2: s.reminder2_hours,
    removal: s.removal_hours, newMember: s.new_member_hours, test: testMode(ctx),
  };
}

/** Bot username (cached), used for t.me deep links. */
export async function botUsername(ctx: Ctx): Promise<string> {
  const cached = await getState(ctx, 'bot_username');
  if (cached) return cached;
  const me = await ctx.tg.getMe();
  await setState(ctx, 'bot_username', me.username ?? '');
  return me.username ?? '';
}

export async function startLink(ctx: Ctx): Promise<string> {
  return `https://t.me/${await botUsername(ctx)}?start=join`;
}
