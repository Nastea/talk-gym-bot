# Talk Gym — Telegram community bot

Talk Gym is a private Telegram community where people practise speaking on camera.
Every member shares one original recording (at least 60 seconds) as often as they can,
ideally every day. This bot runs the community automatically:

- **Onboarding**: explains the rules, asks for acceptance, gives a personal invite link.
- **Tracking**: counts recordings posted in the group (only metadata; recordings are never downloaded or stored).
- **Feedback preference**: under each recording the author chooses „Vreau feedback” or „Doar practic”.
- **Reminders**: kind private reminders after 3 and 4 days without a recording.
- **Removal**: after 5 days, removal from the group (no ban; they can come back). **Starts in dry-run mode.**
- **Progress**: members see their own statistics privately (no rankings).
- **Admin menu** in the bot: statistics, participants, exemptions, corrections, settings, CSV exports, health check.

It runs on Cloudflare's free plan (Workers + D1 database + Cron Triggers). No server, no paid
services, nothing has to stay switched on.

---

## Everyday operation (for the administrator)

Everything is done from Telegram. Open a private chat with the bot and send **/admin**.
See [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) for every button.

| I want to… | How |
|---|---|
| See if the bot works | /admin → **Starea sistemului**. All lines should be ✅. |
| See statistics | /admin → **Statistici** or **Export CSV** |
| Stop automatic removals immediately | /admin → **Eliminări automate** → **Pune pe pauză** |
| Change minimum duration or inactivity thresholds | /admin → **Setări** → tap the setting, type the new number |
| Excuse someone (holiday, illness) | /admin → **Participanți** / **Caută** → open the person → **Scutire 7 zile** etc. |
| Fix a wrong count | Open the person → **Adaugă contribuție manuală** or **Anulează ultima contribuție** |
| Turn on real removals | /admin → **Eliminări automate** → **Activează eliminarea reală** (asks for confirmation) |

### Changing community rules
- **Numbers** (60 seconds, 72/96/120 hours, time for new members): /admin → Setări. No redeploy needed.
- **Rule texts** shown to members: edit `src/i18n/ro.ts` (function `rules`), then redeploy.
  If the change is important, also increase `rules_version` in `src/config/settings.ts`.

### Editing bot messages
All participant texts are in `src/i18n/ro.ts`; admin texts in `src/i18n/admin.ro.ts`.
Change the words between the quotes; keep anything that looks like `${...}`. Then redeploy.
You can edit files directly on github.com (open the file → pencil icon → "Commit changes").
The **Tests** workflow runs automatically and tells you if something broke.

### Adding recording prompts („Inspiră-mă”)
Edit `src/content/prompts.ro.ts`: copy one line, change the text, keep the quotes and the comma. Redeploy.

### Redeploying after changes
GitHub → repository → **Actions** → **Deploy** → **Run workflow** (leave "Allow test mode" on `false`
for the real community). The workflow runs all tests first and stops if any fail.

### Backups
A backup of the database is made every Monday automatically (GitHub → Actions → **Backup database**).
See [docs/BACKUP.md](docs/BACKUP.md) for restoring.

---

## What happens during outages?

- **Telegram down**: Telegram keeps undelivered updates for up to 24 hours and sends them when it is back.
  While updates are pending, the bot does **not** remove anyone.
- **Cloudflare down**: the bot is unavailable. When it comes back, it notices the gap in its scheduler and
  **suspends removals for 24 hours**, so nobody is removed because of the outage.
- **Errors while processing messages**: removals are suspended for 6 hours after any such error and the
  error appears in /admin → **Erori recente**.
- **Free-plan limits reached** (very unlikely below several thousand members): requests are refused until
  midnight UTC; Telegram retries later. No charges are possible on the free plan.

## Known limitations

- The bot checks **duration only**. It cannot verify that a recording is original or that the person speaks.
- Telegram does **not** tell bots when messages are deleted. A deleted recording stays counted; an admin can
  undo it with **Anulează ultima contribuție**.
- Edited messages are ignored (editing a message never adds or removes a contribution).
- Videos/audio sent as a **file** ("send as document") have no duration information and do not count.
- If an admin adds someone directly (not via the bot), that person is tracked but cannot receive private
  reminders until they write to the bot. Turn off "Add members" for regular members in the group settings.
- Removal uses ban + immediate unban (Telegram's way of "kick"). The person can rejoin through the bot at any time.
- Invite links are personal join-request links; even if shared, the bot approves only people who accepted the rules.

## Costs

Expected recurring cost: **$0**. Cloudflare Workers Free (100,000 requests/day, 10 ms CPU per request),
D1 Free (5 million row reads and 100,000 row writes per day, 5 GB), GitHub Actions (free minutes for
private repositories). The bot uses one cron trigger (limit: 5 per account). No custom domain, no paid APIs.

## For developers

```bash
npm ci
npm run check        # TypeScript + 100+ automated tests (Vitest inside the Workers runtime)
npm run dev          # local Worker (needs .dev.vars, see .dev.vars.example)
```

- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- Analytics definitions: [docs/ANALYTICS.md](docs/ANALYTICS.md)
- Notes for AI coding agents: [CLAUDE.md](CLAUDE.md)
- First-time setup: [docs/SETUP.md](docs/SETUP.md)
