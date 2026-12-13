import type { Ctx } from '../context';
import { logError } from '../db/repo';
import { TelegramError, type SendOptions } from '../telegram/api';

/**
 * Sends a private message without ever throwing.
 * If the person blocked the bot (or never started it) we remember that, so
 * we don't keep trying, and return false. Other failures go to the error log.
 */
export async function safeDm(ctx: Ctx, userId: number, text: string, opts: SendOptions = {}): Promise<boolean> {
  try {
    await ctx.tg.sendMessage(userId, text, opts);
    return true;
  } catch (e) {
    if (e instanceof TelegramError && e.cannotMessageUser) {
      try {
        await ctx.db.run('UPDATE users SET can_dm = 0, updated_at = ? WHERE id = ?', ctx.now, userId);
      } catch { /* ignore */ }
      return false;
    }
    await logError(ctx, 'notify', e, { userId });
    return false;
  }
}
