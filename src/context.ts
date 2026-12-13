import { loadSettings, type Settings, hourUnit, isTestModeActive } from './config/settings';
import { Db } from './db/db';
import type { Env } from './env';
import { TelegramApi } from './telegram/api';

export const COMMUNITY_ID = 1;

/** Everything a handler needs. Created once per request / scheduled run. */
export interface Ctx {
  env: Env;
  db: Db;
  tg: TelegramApi;
  settings: Settings;
  now: number;
  allowTestMode: boolean;
}

export interface CtxOptions {
  now?: number;
  fetchFn?: typeof fetch;
}

export async function createCtx(env: Env, opts: CtxOptions = {}): Promise<Ctx> {
  const db = new Db(env.DB);
  const tg = new TelegramApi(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_API_BASE || 'https://api.telegram.org', opts.fetchFn);
  const settings = await loadSettings(db, COMMUNITY_ID);
  return { env, db, tg, settings, now: opts.now ?? Math.floor(Date.now() / 1000), allowTestMode: env.ALLOW_TEST_MODE === 'true' };
}

export function unit(ctx: Ctx): number {
  return hourUnit(ctx.settings, ctx.allowTestMode, ctx.now);
}

export function testMode(ctx: Ctx): boolean {
  return isTestModeActive(ctx.settings, ctx.allowTestMode, ctx.now);
}

/** Admins: the owner who connected the group + ADMIN_USER_IDS. Checked on every privileged action. */
export function isAdmin(ctx: Ctx, userId: number | undefined): boolean {
  if (!userId) return false;
  if (ctx.settings.owner_user_id === userId) return true;
  const ids = (ctx.env.ADMIN_USER_IDS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isSafeInteger(n) && n > 0);
  return ids.includes(userId);
}

/** Total subrequests used so far in this invocation. */
export function used(ctx: Ctx): number {
  return ctx.db.calls + ctx.tg.calls;
}
