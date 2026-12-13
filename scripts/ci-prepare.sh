#!/usr/bin/env bash
# Used by the deploy workflow. Finds (or creates) the D1 database and the
# workers.dev subdomain, and writes the database id into wrangler.jsonc.
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
set -euo pipefail
DB_NAME="talk-gym"

find_db_id() {
  npx wrangler d1 list --json 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      const start = s.indexOf("[");
      const list = start >= 0 ? JSON.parse(s.slice(start)) : [];
      const db = list.find(x => x.name === process.argv[1]);
      process.stdout.write(db ? db.uuid : "");
    });' "$DB_NAME"
}

DB_ID="$(find_db_id)"
if [ -z "$DB_ID" ]; then
  echo "Creating D1 database $DB_NAME (free plan)…"
  npx wrangler d1 create "$DB_NAME" >/dev/null
  DB_ID="$(find_db_id)"
fi
if [ -z "$DB_ID" ]; then echo "Could not find or create the D1 database" >&2; exit 1; fi
sed -i "s/00000000-0000-0000-0000-000000000000/$DB_ID/" wrangler.jsonc
echo "D1 database: $DB_NAME ($DB_ID)"

# workers.dev subdomain (a free address like talk-gym-bot.<name>.workers.dev)
API="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain"
SUB="$(curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$API" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).result?.subdomain??"")}catch{}})')"
if [ -z "$SUB" ]; then
  SUB="talkgym-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  echo "Registering workers.dev subdomain $SUB…"
  curl -sS -X PUT -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "content-type: application/json" \
    --data "{\"subdomain\":\"$SUB\"}" "$API" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);if(!r.success){console.error(JSON.stringify(r.errors));process.exit(1)}})'
fi
echo "WORKER_URL=https://talk-gym-bot.$SUB.workers.dev" >> "${GITHUB_ENV:-/dev/null}"
echo "Worker URL: https://talk-gym-bot.$SUB.workers.dev"
