declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    TELEGRAM_BOT_TOKEN: string;
    TELEGRAM_API_BASE: string;
    ALLOW_TEST_MODE: string;
    ADMIN_USER_IDS?: string;
    TEST_MIGRATIONS: { name: string; queries: string[] }[];
  }
}
