/**
 * Talk Gym — Cloudflare Worker entry point.
 *  - POST /telegram : Telegram webhook (verified with a secret header)
 *  - GET  /         : simple liveness check
 *  - cron           : reminders, (dry-run) removals, daily prompts, cleanup
 */
import type { Update } from '@grammyjs/types';
import { createCtx, type CtxOptions } from './context';
import type { Env } from './env';
import { logError } from './db/repo';
import { handleUpdate } from './router';
import { runScheduled } from './services/inactivity';

/** Webhook secret derived from the bot token (so no extra secret is needed). */
export async function webhookSecret(token: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('talk-gym-webhook')));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const MAX_ATTEMPTS = 3;

export async function handleWebhook(request: Request, env: Env, opts: CtxOptions = {}): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN) return new Response('not configured', { status: 503 });
  const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!safeEqual(got, await webhookSecret(env.TELEGRAM_BOT_TOKEN))) return new Response('unauthorized', { status: 401 });
  let update: Update;
  try {
    update = (await request.json()) as Update;
  } catch {
    return new Response('bad request', { status: 400 });
  }
  if (!Number.isSafeInteger(update?.update_id)) return new Response('bad request', { status: 400 });

  let ctx;
  try {
    ctx = await createCtx(env, opts);
  } catch (e) {
    console.error('database unavailable', e);
    return new Response('temporarily unavailable', { status: 503 }); // Telegram will retry
  }
  // Deduplicate retried deliveries.
  const fresh = await ctx.db.run('INSERT OR IGNORE INTO processed_updates (update_id, processed_at) VALUES (?, ?)', update.update_id, ctx.now)
    .catch(() => null);
  if (fresh === null) return new Response('temporarily unavailable', { status: 503 });
  if (fresh.changes === 0) return new Response('ok');
  try {
    await handleUpdate(ctx, update);
    return new Response('ok');
  } catch (e) {
    await logError(ctx, 'update', e, { update_id: update.update_id });
    // Let Telegram retry a few times (transient errors), then give up on this update.
    try {
      await ctx.db.run('DELETE FROM processed_updates WHERE update_id = ?', update.update_id);
      await ctx.db.run(
        `INSERT INTO update_failures (update_id, attempts, last_at) VALUES (?, 1, ?)
         ON CONFLICT (update_id) DO UPDATE SET attempts = attempts + 1, last_at = excluded.last_at`, update.update_id, ctx.now,
      );
      const f = await ctx.db.first<{ attempts: number }>('SELECT attempts FROM update_failures WHERE update_id = ?', update.update_id);
      if ((f?.attempts ?? MAX_ATTEMPTS) >= MAX_ATTEMPTS) {
        await ctx.db.run('INSERT OR IGNORE INTO processed_updates (update_id, processed_at) VALUES (?, ?)', update.update_id, ctx.now);
        return new Response('ok');
      }
    } catch { /* database is failing too: ask for a retry */ }
    return new Response('error', { status: 500 });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/telegram') return handleWebhook(request, env);
    if (request.method === 'GET' && url.pathname === '/') return new Response('Talk Gym bot: OK');
    return new Response('not found', { status: 404 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      const c = await createCtx(env);
      try {
        await runScheduled(c);
      } catch (e) {
        await logError(c, 'scheduled', e);
      }
    })());
  },
} satisfies ExportedHandler<Env>;
