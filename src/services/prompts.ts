import { INTRO_PROMPT, PROMPTS } from '../content/prompts.ro';
import { COMMUNITY_ID, type Ctx, used } from '../context';
import { t } from '../i18n';
import { localDay, localHour } from '../time';
import { safeDm } from './notify';
import { inline } from './ui';

export function randomPrompt(exclude?: number): { index: number; text: string } {
  let i = Math.floor(Math.random() * PROMPTS.length);
  if (exclude !== undefined && PROMPTS.length > 1 && i === exclude) i = (i + 1) % PROMPTS.length;
  return { index: i, text: PROMPTS[i].text };
}

export async function sendPrompt(ctx: Ctx, chatId: number, exclude?: number): Promise<void> {
  // Until the first counted recording, the suggestion is always the introduction video.
  const first = await ctx.db.first('SELECT 1 FROM submissions WHERE community_id = ? AND user_id = ? AND status = ? LIMIT 1', COMMUNITY_ID, chatId, 'counted');
  if (!first) {
    await ctx.tg.sendMessage(chatId, `${t().promptFirst}\n\n<i>${INTRO_PROMPT}</i>`);
    return;
  }
  const p = randomPrompt(exclude);
  await ctx.tg.sendMessage(chatId, `${t().promptIntro}\n\n<i>${p.text}</i>`, {
    reply_markup: inline([[[t().btn.anotherPrompt, `pr:${p.index}`]]]),
  });
}

/** Optional daily prompt for members who opted in. Disabled by default. */
export async function sendDailyPrompts(ctx: Ctx, budget: number): Promise<number> {
  if (!ctx.settings.daily_prompts_enabled) return 0;
  if (localHour(ctx.now) < ctx.settings.daily_prompt_hour) return 0;
  const today = localDay(ctx.now);
  const rows = await ctx.db.all<{ user_id: number }>(
    `SELECT r.user_id FROM registrations r JOIN users u ON u.id = r.user_id
     JOIN memberships m ON m.user_id = r.user_id AND m.community_id = r.community_id AND m.status = 'active'
     WHERE r.community_id = ? AND r.notify_daily_prompt = 1 AND u.can_dm = 1 AND (r.last_prompt_day IS NULL OR r.last_prompt_day != ?)
     LIMIT 10`, COMMUNITY_ID, today,
  );
  let sent = 0;
  for (const r of rows) {
    if (used(ctx) >= budget) break;
    const claim = await ctx.db.run(
      `UPDATE registrations SET last_prompt_day = ? WHERE community_id = ? AND user_id = ? AND (last_prompt_day IS NULL OR last_prompt_day != ?)`,
      today, COMMUNITY_ID, r.user_id, today,
    );
    if (claim.changes === 0) continue;
    const p = randomPrompt();
    if (await safeDm(ctx, r.user_id, `${t().dailyPrompt}\n\n<i>${p.text}</i>`, { disable_notification: true })) sent++;
  }
  return sent;
}
