-- Talk Gym — initial schema.
-- All timestamps are Unix epoch SECONDS (UTC).
-- Calendar days (local_day) are 'YYYY-MM-DD' in Europe/Chisinau.
-- Recordings themselves are NEVER stored: only metadata.

-- One row per community. Only community 1 is used today; the column exists
-- on every table so that multiple communities can be added later.
CREATE TABLE communities (
  id         INTEGER PRIMARY KEY,
  slug       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
INSERT INTO communities (id, slug, created_at) VALUES (1, 'main', unixepoch());

-- Editable settings (thresholds, feature switches). Defaults live in code
-- (src/config/settings.ts); a row here overrides the default.
CREATE TABLE settings (
  community_id INTEGER NOT NULL REFERENCES communities(id),
  key          TEXT NOT NULL,
  value        TEXT NOT NULL,               -- JSON-encoded
  updated_at   INTEGER NOT NULL,
  updated_by   INTEGER,
  PRIMARY KEY (community_id, key)
);

-- Runtime state written by the system (heartbeats, cached bot username...).
CREATE TABLE system_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Telegram identity (minimal).
CREATE TABLE users (
  id          INTEGER PRIMARY KEY,           -- Telegram user id
  first_name  TEXT NOT NULL DEFAULT '' CHECK (length(first_name) <= 256),
  username    TEXT CHECK (username IS NULL OR length(username) <= 64),
  is_bot      INTEGER NOT NULL DEFAULT 0 CHECK (is_bot IN (0, 1)),
  can_dm      INTEGER NOT NULL DEFAULT 0 CHECK (can_dm IN (0, 1)),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Onboarding + personal preferences, per community.
CREATE TABLE registrations (
  community_id         INTEGER NOT NULL REFERENCES communities(id),
  user_id              INTEGER NOT NULL REFERENCES users(id),
  started_at           INTEGER NOT NULL,     -- first /start
  rules_accepted_at    INTEGER,
  rules_version        INTEGER,
  notify_confirmations INTEGER NOT NULL DEFAULT 1 CHECK (notify_confirmations IN (0, 1)),
  notify_daily_prompt  INTEGER NOT NULL DEFAULT 0 CHECK (notify_daily_prompt IN (0, 1)),
  last_prompt_day      TEXT,
  research_consent     INTEGER NOT NULL DEFAULT 0 CHECK (research_consent IN (0, 1)),
  research_consent_at  INTEGER,
  PRIMARY KEY (community_id, user_id)
);

-- One row per membership PERIOD. Leaving and rejoining creates a new row,
-- so history and retention statistics stay correct.
CREATE TABLE memberships (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id         INTEGER NOT NULL REFERENCES communities(id),
  user_id              INTEGER NOT NULL REFERENCES users(id),
  joined_at            INTEGER NOT NULL,
  join_source          TEXT NOT NULL CHECK (join_source IN ('join_request', 'invite_link', 'added', 'pre_existing', 'unknown')),
  registered           INTEGER NOT NULL DEFAULT 0 CHECK (registered IN (0, 1)),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removing', 'ended')),
  tg_role              TEXT NOT NULL DEFAULT 'member' CHECK (tg_role IN ('member', 'restricted', 'administrator', 'creator')),
  -- Inactivity clock: max(joined_at, latest counted recording time).
  last_activity_at     INTEGER NOT NULL,
  last_contribution_at INTEGER,
  contributions        INTEGER NOT NULL DEFAULT 0 CHECK (contributions >= 0),
  reminder_stage       INTEGER NOT NULL DEFAULT 0 CHECK (reminder_stage BETWEEN 0 AND 2),
  reminder1_at         INTEGER,
  reminder2_at         INTEGER,
  exempt_until         INTEGER,             -- inactivity rules paused until this time
  exempt_note          TEXT CHECK (exempt_note IS NULL OR length(exempt_note) <= 200),
  dry_run_flagged_at   INTEGER,             -- last time dry-run said "would remove"
  ended_at             INTEGER,
  end_reason           TEXT CHECK (end_reason IS NULL OR end_reason IN ('left', 'removed_inactivity', 'removed_admin', 'data_deleted', 'missing', 'group_changed')),
  unban_pending        INTEGER NOT NULL DEFAULT 0 CHECK (unban_pending IN (0, 1)),
  CHECK ((status = 'ended') = (ended_at IS NOT NULL))
);
CREATE UNIQUE INDEX memberships_one_open ON memberships (community_id, user_id) WHERE status != 'ended';
CREATE INDEX memberships_activity ON memberships (community_id, last_activity_at) WHERE status = 'active';
CREATE INDEX memberships_user ON memberships (user_id, joined_at);
CREATE INDEX memberships_joined ON memberships (community_id, joined_at);

-- Metadata of each recording the bot evaluated (counted or not).
CREATE TABLE submissions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id        INTEGER NOT NULL REFERENCES communities(id),
  user_id             INTEGER NOT NULL REFERENCES users(id),
  membership_id       INTEGER REFERENCES memberships(id),
  chat_id             INTEGER,              -- NULL for manual corrections
  message_id          INTEGER,
  media_type          TEXT NOT NULL CHECK (media_type IN ('video', 'video_note', 'voice', 'audio', 'document', 'animation', 'manual')),
  duration_sec        INTEGER CHECK (duration_sec IS NULL OR duration_sec >= 0),
  file_unique_id      TEXT,
  sent_at             INTEGER NOT NULL,      -- Telegram message date
  processed_at        INTEGER NOT NULL,
  local_day           TEXT NOT NULL CHECK (length(local_day) = 10),
  status              TEXT NOT NULL CHECK (status IN ('counted', 'rejected', 'voided')),
  reject_reason       TEXT,
  feedback_pref       TEXT NOT NULL DEFAULT 'pending' CHECK (feedback_pref IN ('pending', 'feedback_requested', 'practice_only')),
  feedback_message_id INTEGER,
  feedback_updated_at INTEGER,
  note                TEXT CHECK (note IS NULL OR length(note) <= 200),
  UNIQUE (chat_id, message_id)
);
CREATE INDEX submissions_user ON submissions (user_id, community_id, status, local_day);
CREATE INDEX submissions_file ON submissions (user_id, file_unique_id);
CREATE INDEX submissions_time ON submissions (community_id, status, sent_at);

-- Append-only event log for analytics (joins, reminders, removals...).
CREATE TABLE events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id  INTEGER NOT NULL REFERENCES communities(id),
  user_id       INTEGER,
  membership_id INTEGER,
  type          TEXT NOT NULL,
  at            INTEGER NOT NULL,
  data          TEXT
);
CREATE INDEX events_type_at ON events (community_id, type, at);
CREATE INDEX events_user ON events (user_id, at);

-- Personal invite links issued after the rules are accepted.
CREATE TABLE invite_links (
  link         TEXT PRIMARY KEY,
  community_id INTEGER NOT NULL REFERENCES communities(id),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  used_at      INTEGER,
  revoked_at   INTEGER
);
CREATE INDEX invite_links_user ON invite_links (user_id, created_at);

-- Telegram update ids already processed (protects against webhook retries).
CREATE TABLE processed_updates (
  update_id    INTEGER PRIMARY KEY,
  processed_at INTEGER NOT NULL
);

-- Counts failed attempts so a broken update cannot be retried forever.
CREATE TABLE update_failures (
  update_id INTEGER PRIMARY KEY,
  attempts  INTEGER NOT NULL,
  last_at   INTEGER NOT NULL
);

-- Recent errors and failed operations, visible in the admin menu.
CREATE TABLE error_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      INTEGER NOT NULL,
  scope   TEXT NOT NULL,
  message TEXT NOT NULL,
  detail  TEXT
);
CREATE INDEX error_log_scope_at ON error_log (scope, at);

-- Short-lived conversation state (e.g. "admin is typing a search query").
CREATE TABLE chat_state (
  user_id    INTEGER PRIMARY KEY,
  state      TEXT NOT NULL,
  data       TEXT,
  expires_at INTEGER NOT NULL
);
