export interface Env {
  DB: D1Database;
  /** Secret. Set with `wrangler secret put TELEGRAM_BOT_TOKEN`. Never commit it. */
  TELEGRAM_BOT_TOKEN: string;
  /** Comma-separated Telegram user ids with admin rights (optional). */
  ADMIN_USER_IDS?: string;
  /** "true" allows switching test mode on (short intervals). */
  ALLOW_TEST_MODE?: string;
  /** Only used by tests to point at a fake Telegram server. */
  TELEGRAM_API_BASE?: string;
}
