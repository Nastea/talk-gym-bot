# First-time setup

1. **Telegram bot**: @BotFather → `/newbot`. Keep the token private. Optional: `/setprivacy` is not needed (the bot is a group admin).
2. **Cloudflare**: free account at dash.cloudflare.com. Create an API token:
   *My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template → Use template*.
   Add a permission row **Account · D1 · Edit**. Account Resources: your account. Continue → Create. Copy the token.
   Your **Account ID** is shown on the Workers & Pages overview page (right side) or in the dashboard URL.
3. **GitHub secrets** (repository → Settings → Secrets and variables → Actions → New repository secret):
   - `CLOUDFLARE_API_TOKEN` — the Cloudflare token
   - `CLOUDFLARE_ACCOUNT_ID` — your account id
   - `TELEGRAM_BOT_TOKEN` — the BotFather token
4. **Deploy**: Actions → Deploy → Run workflow. (For the test phase choose "Allow test mode: true".)
5. **Group**: create the Telegram group, add the bot, make it **administrator** with at least
   *Invite users via link* and *Ban users*. Then write `/setup` in the group (as the group owner).
6. In the group settings: set **Members → Add members** to off for regular members, and don't share a
   public link; people should join through the bot.
7. Open a private chat with the bot, send `/start` to try onboarding, and `/admin` → Starea sistemului.
8. Moving from the test group to the real one: add the bot to the real group as admin, write `/setup` there,
   and confirm in the private chat ("Mută și șterge datele de test"). Then redeploy with test mode `false`.
