#!/usr/bin/env bash
# Points Telegram at the Worker. Needs TELEGRAM_BOT_TOKEN and WORKER_URL.
# The webhook secret is derived from the bot token exactly like src/index.ts does.
set -euo pipefail
SECRET="$(printf '%s' 'talk-gym-webhook' | openssl dgst -sha256 -hmac "$TELEGRAM_BOT_TOKEN" -r | cut -c1-64)"
echo "::add-mask::$SECRET"
BODY="$(node -e 'console.log(JSON.stringify({
  url: process.argv[1] + "/telegram",
  secret_token: process.argv[2],
  allowed_updates: ["message", "edited_message", "callback_query", "chat_member", "my_chat_member", "chat_join_request"],
  max_connections: 10,
  drop_pending_updates: false,
}))' "$WORKER_URL" "$SECRET")"
curl -sS -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" -H 'content-type: application/json' --data "$BODY" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log("setWebhook:", r.ok ? "OK" : r.description);if(!r.ok)process.exit(1)})'
curl -sS "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).result;console.log("Webhook:", r.url, "| pending:", r.pending_update_count, "| last error:", r.last_error_message || "none")})'
