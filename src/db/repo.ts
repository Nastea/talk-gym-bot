import { COMMUNITY_ID, type Ctx } from '../context';

export interface UserRow {
  id: number; first_name: string; username: string | null; is_bot: number; can_dm: number; created_at: number; updated_at: number;
}
export interface RegistrationRow {
  community_id: number; user_id: number; started_at: number; rules_accepted_at: number | null; rules_version: number | null;
  notify_confirmations: number; notify_daily_prompt: number; last_prompt_day: string | null; research_consent: number; research_consent_at: number | null;
}
export interface MembershipRow {
  id: number; community_id: number; user_id: number; joined_at: number; join_source: string; registered: number; status: string;
  tg_role: string; last_activity_at: number; last_contribution_at: number | null; contributions: number; reminder_stage: number;
  reminder1_at: number | null; reminder2_at: number | null; exempt_until: number | null; exempt_note: string | null;
  dry_run_flagged_at: number | null; ended_at: number | null; end_reason: string | null; unban_pending: number;
}
export interface SubmissionRow {
  id: number; user_id: number; membership_id: number | null; chat_id: number | null; message_id: number | null; media_type: string;
  duration_sec: number | null; file_unique_id: string | null; sent_at: number; local_day: string; status: string;
  reject_reason: string | null; feedback_pref: string; feedback_message_id: number | null;
}

interface TgUserLike { id: number; first_name?: string; username?: string; is_bot?: boolean }

/** Creates or refreshes the user's minimal identity record. */
export async function upsertUser(ctx: Ctx, u: TgUserLike, canDm?: boolean): Promise<void> {
  await ctx.db.run(
    `INSERT INTO users (id, first_name, username, is_bot, can_dm, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username, is_bot = excluded.is_bot,
       can_dm = CASE WHEN ? IS NULL THEN users.can_dm ELSE excluded.can_dm END, updated_at = excluded.updated_at`,
    u.id, (u.first_name ?? '').slice(0, 256), u.username?.slice(0, 64) ?? null, u.is_bot ? 1 : 0, canDm ? 1 : 0, ctx.now, ctx.now,
    canDm === undefined ? null : 1,
  );
}

export function getUser(ctx: Ctx, id: number) {
  return ctx.db.first<UserRow>('SELECT * FROM users WHERE id = ?', id);
}

export function getRegistration(ctx: Ctx, userId: number) {
  return ctx.db.first<RegistrationRow>('SELECT * FROM registrations WHERE community_id = ? AND user_id = ?', COMMUNITY_ID, userId);
}

export function getOpenMembership(ctx: Ctx, userId: number) {
  return ctx.db.first<MembershipRow>(
    `SELECT * FROM memberships WHERE community_id = ? AND user_id = ? AND status != 'ended'`, COMMUNITY_ID, userId,
  );
}

export function getLatestMembership(ctx: Ctx, userId: number) {
  return ctx.db.first<MembershipRow>(
    'SELECT * FROM memberships WHERE community_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1', COMMUNITY_ID, userId,
  );
}

export function eventStmt(ctx: Ctx, type: string, userId: number | null, membershipId: number | null, data?: unknown) {
  return ctx.db.prepare(
    'INSERT INTO events (community_id, user_id, membership_id, type, at, data) VALUES (?, ?, ?, ?, ?, ?)',
    COMMUNITY_ID, userId, membershipId, type, ctx.now, data === undefined ? null : JSON.stringify(data),
  );
}

export async function logEvent(ctx: Ctx, type: string, userId: number | null, membershipId: number | null, data?: unknown) {
  ctx.db.calls++;
  await eventStmt(ctx, type, userId, membershipId, data).run();
}

/** Records an error for the admin "Erori recente" screen. Never throws. */
export async function logError(ctx: Ctx, scope: string, err: unknown, detail?: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[${scope}]`, message, detail ?? '');
  try {
    await ctx.db.run(
      'INSERT INTO error_log (at, scope, message, detail) VALUES (?, ?, ?, ?)',
      ctx.now, scope, message.slice(0, 500), detail === undefined ? null : JSON.stringify(detail).slice(0, 1000),
    );
  } catch (e) {
    console.error('could not write error_log', e);
  }
}

export async function getState(ctx: Ctx, key: string): Promise<string | null> {
  const r = await ctx.db.first<{ value: string }>('SELECT value FROM system_state WHERE key = ?', key);
  return r?.value ?? null;
}

export async function setState(ctx: Ctx, key: string, value: string): Promise<void> {
  await ctx.db.run(
    `INSERT INTO system_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key, value, ctx.now,
  );
}

export async function setChatState(ctx: Ctx, userId: number, state: string, data?: string): Promise<void> {
  await ctx.db.run(
    `INSERT INTO chat_state (user_id, state, data, expires_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET state = excluded.state, data = excluded.data, expires_at = excluded.expires_at`,
    userId, state, data ?? null, ctx.now + 600,
  );
}

export async function takeChatState(ctx: Ctx, userId: number): Promise<{ state: string; data: string | null } | null> {
  const r = await ctx.db.first<{ state: string; data: string | null; expires_at: number }>('SELECT * FROM chat_state WHERE user_id = ?', userId);
  if (!r) return null;
  await ctx.db.run('DELETE FROM chat_state WHERE user_id = ?', userId);
  return r.expires_at > ctx.now ? { state: r.state, data: r.data } : null;
}

export function displayName(u: { first_name?: string | null; username?: string | null; id: number }): string {
  const n = (u.first_name ?? '').trim();
  if (n && u.username) return `${n} (@${u.username})`;
  if (n) return n;
  if (u.username) return `@${u.username}`;
  return `#${u.id}`;
}
