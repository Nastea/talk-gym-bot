# Architecture

## Components

```
Telegram ──webhook (HTTPS, secret header)──▶ Cloudflare Worker ──▶ D1 (SQLite)
                                              ▲
                     Cron Trigger (every min) ─┘ reminders, removals, daily prompts, cleanup
GitHub Actions: tests on every push; manual "Deploy"; weekly "Backup database"
```

- **Worker** (`src/index.ts`): `POST /telegram` receives updates; `GET /` liveness; `scheduled()` runs every minute.
- **D1** database: schema in `migrations/`. All times are Unix seconds; calendar days are `YYYY-MM-DD` in Europe/Chisinau.
- **No runtime dependencies.** Telegram is called with `fetch` (`src/telegram/api.ts`). `@grammyjs/types` provides types only.

## Source layout

| Path | Purpose |
|---|---|
| `src/router.ts` | Dispatches updates to services |
| `src/services/onboarding.ts` | /start, rules, accept, personal invite links, join requests |
| `src/services/membership.ts` | Join/leave tracking (`chat_member`), membership periods |
| `src/services/submissions.ts` | Recording validation and counting |
| `src/services/feedback.ts` | Per-recording feedback preference buttons |
| `src/services/inactivity.ts` | Cron: reminders, (dry-run) removals, safety guards |
| `src/services/progress.ts` | Personal statistics |
| `src/services/admin.ts`, `setup.ts` | Admin menu, `/setup` in the group |
| `src/services/analytics.ts` | Community metrics and CSV exports |
| `src/services/privacy.ts` | Notification settings, research consent, data deletion |
| `src/domain/*` | Pure logic (inactivity decisions, streaks) — easy to test |
| `src/config/settings.ts` | Defaults; runtime overrides live in the `settings` table |
| `src/i18n/*` | All texts (Romanian). Add languages here |
| `src/content/prompts.ro.ts` | „Inspiră-mă” prompts |

## Data model

- `users` — Telegram identity (id, first name, username, whether the bot can DM them).
- `registrations` — per community: rules accepted (+version), notification preferences, research consent.
- `memberships` — **one row per membership period**. Rejoining creates a new row; history is never overwritten.
  Holds the inactivity clock (`last_activity_at`), reminder stage, exemptions, end reason
  (`left`, `removed_inactivity`, `removed_admin`, `missing`, `data_deleted`, `group_changed`).
- `submissions` — metadata of each evaluated recording: type, duration, time, local day, status
  (`counted`/`rejected`/`voided`), reject reason, feedback preference (`pending`/`feedback_requested`/`practice_only`)
  and the id of the bot's feedback message. `UNIQUE(chat_id, message_id)`.
- `events` — append-only analytics log (joins, rule acceptance, reminders, removals, returns, settings changes...).
- `invite_links`, `processed_updates`, `update_failures`, `error_log`, `chat_state`, `system_state`, `settings`.
- Every community-scoped table has `community_id` (only `1` is used today) so multiple communities can be added later.

## Main flows

### Onboarding
1. `/start` → welcome + rules + „Accept regulile”.
2. Accept → `createChatInviteLink` with `creates_join_request=true`, 24 h expiry, named `cg-<userId>`.
3. The person requests to join → `chat_join_request` → approved only if they accepted the rules; otherwise
   declined and told (via `user_chat_id`, allowed for 5 minutes) to start the bot.
4. `chat_member` update → membership period opens; inactivity clock starts (new members have `new_member_hours`).

Because the person must start the bot to get a link, the bot can always send them private reminders.

### Recording
Group message → `classify` (video, video_note, voice, audio; documents have no duration) → `judge`
(forwarded? duration ≥ minimum?) → duplicate-file check → one atomic D1 batch inserts the submission
(`INSERT OR IGNORE` on chat+message id) and updates the membership. The membership update is **idempotent**:
`last_activity_at = MAX(...)`, contribution count recomputed with `COUNT(*)`, reminders reset only if the
recording is newer. Then: feedback buttons replied under the recording; private confirmation if enabled.

### Inactivity (cron)
`evaluate()` (pure) decides per membership: `reminder1` (72 h), `reminder2` (96 h), `remove` (120 h, and at
least `min_notice_hours` after the final reminder). Reminders are **claimed** with a conditional UPDATE before
sending (at-most-once, no duplicates).

Before any removal (also in dry run) `removalGuard` checks: not paused, no downtime hold, no processing errors
in the last 6 h, Telegram webhook has **no pending updates** and no recent delivery errors. Then per person:
re-read membership and latest recording, `getChatMember` (skip admins/bots, close if already gone), dry run →
record once; live → claim (`status='removing'` only if `last_activity_at` unchanged) → ban → unban → close →
re-check for a recording that arrived meanwhile (if so, apologise and re-invite). A recording sent before but
processed after a removal also reverts it.

Downtime: if the cron was silent > 30 min, removals are held for 24 h.

### Duplicates, edits, deletions, ordering
- Retried webhooks: `processed_updates` table (update_id). Same message under a new update id: `UNIQUE(chat_id, message_id)`.
- Same file uploaded twice: second is `rejected/duplicate_file` (Telegram `file_unique_id`).
- Edits: ignored (`edited_message` is received but never changes counts).
- Deletions: **Telegram does not notify bots** about deleted messages; counts stay. Admin can void manually.
- Out of order: times use the Telegram message date and `MAX()`, so late deliveries never move the clock back.
- Failed processing: logged; Telegram is asked to retry (HTTP 500) up to 3 times, then the update is skipped.

## Security
- Webhook authenticated by `X-Telegram-Bot-Api-Secret-Token` (HMAC of the bot token; constant-time compare).
- Bot token only in Cloudflare secrets / GitHub secrets. Nothing secret in the repository.
- Only the group connected with `/setup` is processed; the bot leaves other groups added by non-admins.
- Admins = the group owner who ran `/setup` + `ADMIN_USER_IDS`. **Every** admin action re-checks this.
- Sensitive admin actions need a confirmation step. Members never see other members' data.
- Inputs validated (ranges, threshold order); DB has CHECK constraints and unique indexes.
- Telegram 429 handled (one retry when wait ≤ 3 s); per-run budget keeps cron under the free plan's 50 subrequests.

## Extending later
- **Multiple communities**: add rows to `communities`, pass a community id through `Ctx` instead of `COMMUNITY_ID`.
- **Programs/levels/paid memberships**: new tables keyed by `(community_id, user_id)`; `memberships` already has periods.
- **Web dashboards**: add routes to the same Worker (or a separate one) reading the same D1 database.
- **Languages**: add `src/i18n/<lang>.ts` and pick per user/community.
