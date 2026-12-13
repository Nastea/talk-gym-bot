# Backup and recovery

## Automatic backups
GitHub → Actions → **Backup database** runs every Monday and can be started by hand ("Run workflow").
Each run stores a file `talk-gym-YYYY-MM-DD.sql` as an artifact for 90 days (open the run → "Artifacts").
The file contains personal data of members: keep it private and don't share it.

Cloudflare D1 also keeps its own point-in-time history ("Time Travel") for a limited period on the free plan.

## Restore
On a computer with Node.js, in the repository folder:
```bash
npm ci
export CLOUDFLARE_API_TOKEN=...   # typed in your terminal, never saved in a file in the repo
export CLOUDFLARE_ACCOUNT_ID=...
# Option A — restore to a point in time (last days):
npx wrangler d1 time-travel restore talk-gym --timestamp=2026-12-20T10:00:00Z
# Option B — restore from a backup file into an EMPTY database:
npx wrangler d1 create talk-gym-restored
npx wrangler d1 execute talk-gym-restored --remote --file=talk-gym-2026-12-20.sql
```
For option B, point `wrangler.jsonc` to the new database (or rename) and redeploy. Pause removals first
(/admin → Eliminări automate → Pune pe pauză) and resume after checking the data.

## Data retention and deletion
- Data is kept while the community exists, so returning members keep their progress.
- A member can delete their data at any time: bot → Setări notificări → Șterge datele mele.
  This removes their records from the database immediately. Copies inside older backups expire after 90 days
  (GitHub artifacts) and D1 Time Travel history; Telegram messages in the group are not controlled by the bot.
- Error logs are deleted after 90 days; technical deduplication records after 3 days.
