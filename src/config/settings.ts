import type { Db } from '../db/db';

/**
 * COMMUNITY SETTINGS
 * ------------------
 * These are the default values. Administrators can change most of them from
 * the bot (/admin → Setări) without redeploying; a changed value is stored in
 * the database and overrides the default below.
 */
export const DEFAULT_SETTINGS = {
  /** Name shown in all messages. */
  community_name: 'Talk Gym',

  /** Telegram group connected with /setup (set automatically). */
  group_chat_id: null as number | null,
  /** The person who connected the group (always an admin). */
  owner_user_id: null as number | null,

  /** Minimum recording length that counts, in seconds. */
  min_duration_sec: 60,

  /** Inactivity thresholds, in HOURS of elapsed time since the last contribution. */
  reminder1_hours: 72,
  reminder2_hours: 96,
  removal_hours: 120,
  /** Time a new member has for the first contribution. */
  new_member_hours: 120,
  /** Minimum time between the final reminder and a removal (protects people whose reminder was delayed). */
  min_notice_hours: 12,

  /** 'dry_run' = only report who would be removed. 'live' = really remove. */
  removal_mode: 'dry_run' as 'dry_run' | 'live',
  /** Pause switch for removals (applies to dry-run reports too). */
  removals_paused: false,
  /** Max removals per scheduled run (Cloudflare free plan limits work per run). */
  max_removals_per_run: 3,
  max_reminders_per_run: 8,

  /** Feature switches. */
  reminders_enabled: true,
  feedback_buttons_enabled: true,
  /** Show a second button "Feedback de la <feedback_admin_name>" (sends the admin a private notice). */
  feedback_admin_option: false,
  /** Name shown on that button. */
  feedback_admin_name: 'Anastasia',
  private_confirmations_enabled: true,
  daily_prompts_enabled: false,
  /** Local hour (Europe/Chisinau) when opted-in members receive the daily prompt. */
  daily_prompt_hour: 9,

  /** How long a personal invite link stays valid, in hours. */
  invite_ttl_hours: 24,

  /** Test mode: all *_hours values are read as MINUTES. Only possible if ALLOW_TEST_MODE=true. */
  test_mode: false,
  /** Test mode switches itself off at this time (Unix seconds). */
  test_mode_until: 0,

  /** In normal mode the inactivity check runs every N minutes. */
  sweep_every_minutes: 5,

  /** Safety: removals are suspended if errors happened in the last N hours. */
  error_hold_hours: 6,
  /** Safety: if the scheduler was silent for longer than this, removals pause for `downtime_grace_hours`. */
  downtime_threshold_minutes: 30,
  downtime_grace_hours: 24,
  /** Set automatically by the safety checks. */
  removals_hold_until: 0,

  /** Bump when the rules change meaningfully. */
  rules_version: 1,
};

export type Settings = typeof DEFAULT_SETTINGS;
export type SettingKey = keyof Settings;

/** Settings that admins can edit as numbers from the bot, with allowed ranges. */
export const NUMERIC_EDITABLE: Partial<Record<SettingKey, { min: number; max: number }>> = {
  min_duration_sec: { min: 5, max: 3600 },
  reminder1_hours: { min: 1, max: 2000 },
  reminder2_hours: { min: 1, max: 2000 },
  removal_hours: { min: 1, max: 2000 },
  new_member_hours: { min: 1, max: 2000 },
  min_notice_hours: { min: 0, max: 200 },
  daily_prompt_hour: { min: 0, max: 23 },
  invite_ttl_hours: { min: 1, max: 168 },
  max_removals_per_run: { min: 1, max: 5 },
};

export const BOOLEAN_FEATURES: SettingKey[] = [
  'reminders_enabled', 'feedback_buttons_enabled', 'feedback_admin_option', 'private_confirmations_enabled', 'daily_prompts_enabled',
];

export async function loadSettings(db: Db, communityId = 1): Promise<Settings> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE community_id = ?', communityId);
  const s: Settings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in s) {
      try {
        (s as Record<string, unknown>)[r.key] = JSON.parse(r.value);
      } catch {
        /* ignore corrupt values: default stays */
      }
    }
  }
  return s;
}

export function saveSettingStmt(db: Db, key: SettingKey, value: unknown, now: number, by?: number, communityId = 1) {
  return db.prepare(
    `INSERT INTO settings (community_id, key, value, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (community_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    communityId, key, JSON.stringify(value), now, by ?? null,
  );
}

export async function saveSetting(db: Db, key: SettingKey, value: unknown, now: number, by?: number): Promise<void> {
  db.calls++;
  await saveSettingStmt(db, key, value, now, by).run();
}

/** Validates threshold consistency. Returns an error key or null. */
export function validateThresholds(s: Settings): string | null {
  if (!(s.reminder1_hours < s.reminder2_hours && s.reminder2_hours < s.removal_hours)) return 'order';
  if (s.new_member_hours < s.removal_hours - s.reminder1_hours) return 'new_member_too_short';
  return null;
}

/** Seconds per configured "hour": 3600 normally, 60 in test mode. */
export function hourUnit(s: Settings, allowTestMode: boolean, now: number): number {
  return isTestModeActive(s, allowTestMode, now) ? 60 : 3600;
}

export function isTestModeActive(s: Settings, allowTestMode: boolean, now: number): boolean {
  return allowTestMode && s.test_mode && s.test_mode_until > now;
}
