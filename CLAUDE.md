# Notes for AI coding agents (Talk Gym bot)

The owner is not a programmer. Keep changes small, explain them simply, and never break the safety rules below.

## Commands
- `npm ci` then `npm run check` (tsc + Vitest in the Workers runtime). Run it before every commit.
- Deploy only through GitHub Actions → "Deploy" (manual). Never deploy without the owner's explicit approval.

## Hard rules
- **Never** commit secrets. The bot token lives only in GitHub secrets / Cloudflare secrets. Never ask the owner to paste it in chat.
- **Automatic removal stays `dry_run`** unless the owner explicitly approves `live`. Do not change the default in `src/config/settings.ts`.
- Do not store, download, transcribe or analyse recordings. Metadata only.
- No paid services, no AI APIs at runtime, no new runtime dependencies without a strong reason.
- All member/admin-facing text is Romanian and lives in `src/i18n/`. Never hard-code texts in services.
- Tone: warm, direct, adult, no clichés, few emojis, no rankings or public comparisons.
- Keep the safety checks in `src/services/inactivity.ts` (`removalGuard`, re-checks, claim, race revert). If unsure, prefer not removing.
- Inactivity uses elapsed time; calendar statistics use Europe/Chisinau (`src/time.ts`).
- Schema changes: add a new file in `migrations/` (never edit an applied migration). Keep `community_id` on new tables.

## Where things are
See ARCHITECTURE.md. Tests: `test/` (`helpers.ts` has a fake Telegram API and simulated time).
Free-plan limits to respect: 50 subrequests (Telegram + D1 calls) per invocation, 10 ms CPU. The cron uses `RUN_BUDGET`.
