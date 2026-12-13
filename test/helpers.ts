import { env } from 'cloudflare:test';
import type { Update } from '@grammyjs/types';
import { createCtx, type Ctx } from '../src/context';
import type { Env } from '../src/env';
import { handleWebhook, webhookSecret } from '../src/index';
import { runScheduled } from '../src/services/inactivity';

export const BOT_ID = 999000;
export const GROUP = -1001234567890;
export const OWNER = 1000;
export const HOUR = 3600;
/** 2026-12-14 08:00 UTC = 10:00 in Chisinau (winter, UTC+2). */
export const T0 = Date.UTC(2026, 11, 14, 8, 0, 0) / 1000;

export const testEnv = env as unknown as Env;

export interface Call { method: string; params: Record<string, unknown> }
type Handler = (p: Record<string, unknown>) => unknown | Promise<unknown>;

export class TgError { constructor(readonly error_code: number, readonly description: string) {} }

/** In-memory fake of the Telegram Bot API, used through fetch injection. */
export class FakeTelegram {
  calls: Call[] = [];
  members = new Map<number, string>();
  overrides = new Map<string, Handler>();
  webhook = { url: 'https://bot.example/telegram', pending_update_count: 0, last_error_date: undefined as number | undefined };
  private nextMsg = 5000;
  private nextLink = 1;

  fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = url.split('/').pop()!;
    let params: Record<string, unknown> = {};
    if (init?.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) params[k] = typeof v === 'string' ? v : await (v as Blob).text();
    } else if (init?.body) params = JSON.parse(String(init.body));
    this.calls.push({ method, params });
    try {
      const o = this.overrides.get(method);
      const result = o ? await o(params) : this.default(method, params);
      return Response.json({ ok: true, result });
    } catch (e) {
      if (e instanceof TgError) return Response.json({ ok: false, error_code: e.error_code, description: e.description });
      throw e;
    }
  };

  private default(method: string, p: Record<string, unknown>): unknown {
    switch (method) {
      case 'getMe': return { id: BOT_ID, is_bot: true, first_name: 'TalkGym', username: 'TalkGym_bot' };
      case 'sendMessage': case 'sendDocument':
        return { message_id: this.nextMsg++, date: 0, chat: { id: Number(p.chat_id), type: 'private' } };
      case 'createChatInviteLink':
        return { invite_link: `https://t.me/+link${this.nextLink++}`, creator: { id: BOT_ID }, creates_join_request: true, is_primary: false, is_revoked: false, name: p.name, expire_date: p.expire_date };
      case 'getChatMember': {
        const uid = Number(p.user_id);
        if (uid === BOT_ID) return { status: 'administrator', user: { id: BOT_ID, is_bot: true }, can_invite_users: true, can_restrict_members: true };
        const st = this.members.get(uid) ?? 'left';
        return { status: st, user: { id: uid, is_bot: false, first_name: 'U' } };
      }
      case 'banChatMember': this.members.set(Number(p.user_id), 'kicked'); return true;
      case 'unbanChatMember': if (this.members.get(Number(p.user_id)) === 'kicked') this.members.set(Number(p.user_id), 'left'); return true;
      case 'approveChatJoinRequest': this.members.set(Number(p.user_id), 'member'); return true;
      case 'getWebhookInfo': return { ...this.webhook, has_custom_certificate: false };
      default: return true;
    }
  }

  of(method: string): Call[] { return this.calls.filter((c) => c.method === method); }
  dmsTo(userId: number): string[] { return this.of('sendMessage').filter((c) => Number(c.params.chat_id) === userId).map((c) => String(c.params.text)); }
  reset() { this.calls = []; }
}

export function user(id: number, first = `User${id}`) {
  return { id, is_bot: false, first_name: first };
}

let updateId = 1;
let messageId = 100;
export function nextUpdateId() { return updateId++; }
export function nextMessageId() { return messageId++; }

export function privateText(from: ReturnType<typeof user>, text: string, date = T0): Update {
  return { update_id: nextUpdateId(), message: { message_id: nextMessageId(), date, chat: { id: from.id, type: 'private', first_name: from.first_name }, from, text } } as Update;
}

export function groupMessage(from: ReturnType<typeof user>, extra: Record<string, unknown>, date = T0, mid = nextMessageId()): Update {
  return { update_id: nextUpdateId(), message: { message_id: mid, date, chat: { id: GROUP, type: 'supergroup', title: 'Test' }, from, ...extra } } as Update;
}

export const video = (duration: number, uid = `v${Math.random()}`) => ({ video: { file_id: 'f', file_unique_id: uid, width: 1, height: 1, duration } });
export const voice = (duration: number) => ({ voice: { file_id: 'f', file_unique_id: `a${Math.random()}`, duration } });
export const videoNote = (duration: number) => ({ video_note: { file_id: 'f', file_unique_id: `n${Math.random()}`, length: 1, duration } });

export function chatMember(u: ReturnType<typeof user>, oldStatus: string, newStatus: string, date = T0, opts: { by?: number; viaJoinRequest?: boolean } = {}): Update {
  return {
    update_id: nextUpdateId(),
    chat_member: {
      chat: { id: GROUP, type: 'supergroup', title: 'Test' }, from: { id: opts.by ?? u.id, is_bot: opts.by === BOT_ID, first_name: 'X' }, date,
      old_chat_member: { status: oldStatus, user: u }, new_chat_member: { status: newStatus, user: u },
      ...(opts.viaJoinRequest ? { via_join_request: true } : {}),
    },
  } as unknown as Update;
}

export function joinRequest(u: ReturnType<typeof user>, date = T0): Update {
  return { update_id: nextUpdateId(), chat_join_request: { chat: { id: GROUP, type: 'supergroup', title: 'Test' }, from: u, user_chat_id: u.id, date } } as unknown as Update;
}

export function callback(from: ReturnType<typeof user>, data: string, message?: { chat: number; id: number }): Update {
  return {
    update_id: nextUpdateId(),
    callback_query: {
      id: `cq${Math.random()}`, from, chat_instance: 'x', data,
      message: message ? { message_id: message.id, date: T0, chat: { id: message.chat, type: message.chat < 0 ? 'supergroup' : 'private' } } : undefined,
    },
  } as unknown as Update;
}

export async function send(tg: FakeTelegram, update: Update, now = T0, e: Env = testEnv): Promise<Response> {
  const req = new Request('https://bot.example/telegram', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': await webhookSecret(e.TELEGRAM_BOT_TOKEN) },
    body: JSON.stringify(update),
  });
  return handleWebhook(req, e, { now, fetchFn: tg.fetch });
}

export async function ctxAt(tg: FakeTelegram, now: number, e: Env = testEnv): Promise<Ctx> {
  return createCtx(e, { now, fetchFn: tg.fetch });
}

/** Runs the scheduled job as if the cron fired at `now` (forces a sweep). */
export async function cron(tg: FakeTelegram, now: number, e: Env = testEnv) {
  const aligned = now - (now % 300); // sweeps run on 5-minute boundaries in normal mode
  const ctx = await ctxAt(tg, aligned, e);
  // keep heartbeat fresh so tests don't trigger the downtime protection unless they want to
  return runScheduled(ctx);
}

export async function heartbeatAt(now: number) {
  await testEnv.DB.prepare(`INSERT OR REPLACE INTO system_state (key, value, updated_at) VALUES ('last_cron_at', ?, ?)`).bind(String(now), now).run();
}

const TABLES = ['settings', 'system_state', 'submissions', 'events', 'invite_links', 'memberships', 'registrations', 'users', 'processed_updates', 'update_failures', 'error_log', 'chat_state'];

/** Clean database with the group connected and the owner set. */
export async function resetDb(opts: { group?: boolean } = {}) {
  await testEnv.DB.batch(TABLES.map((t) => testEnv.DB.prepare(`DELETE FROM ${t}`)));
  if (opts.group !== false) {
    await setSettings({ group_chat_id: GROUP, owner_user_id: OWNER });
  }
}

export async function setSettings(values: Record<string, unknown>) {
  await testEnv.DB.batch(Object.entries(values).map(([k, v]) =>
    testEnv.DB.prepare(`INSERT OR REPLACE INTO settings (community_id, key, value, updated_at) VALUES (1, ?, ?, 0)`).bind(k, JSON.stringify(v)),
  ));
}

export async function q<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
  return (await testEnv.DB.prepare(sql).bind(...params).all<T>()).results;
}

/** Full onboarding: /start, accept rules, join request, chat_member join. */
export async function onboard(tg: FakeTelegram, u: ReturnType<typeof user>, at = T0) {
  await send(tg, privateText(u, '/start', at), at);
  await send(tg, callback(u, 'ob:accept', { chat: u.id, id: 1 }), at);
  await send(tg, joinRequest(u, at), at);
  tg.members.set(u.id, 'member');
  await send(tg, chatMember(u, 'left', 'member', at, { viaJoinRequest: true }), at);
}

export async function membership(userId: number) {
  return (await q<Record<string, number | string | null>>('SELECT * FROM memberships WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId))[0];
}
