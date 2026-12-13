# Administrator guide

Open a private chat with the bot and send **/admin**. Only the group owner (who ran `/setup`) and IDs in
`ADMIN_USER_IDS` can use it. Send **/id** to the bot to learn your Telegram ID.

## Sections
- **Statistici** — members now, who practised in the last 7 days, joining funnel, total and median durations,
  retention after 5/7/14/30/60/90 days, voluntary departures vs removals, returns after removal.
- **Participanți** — everyone in the group, newest first. Each line: last contribution and time left before removal.
- **Inactivi** — people who already received the first reminder.
- **Aproape de eliminare** — people who received the final reminder.
- **Noi (7 zile)** — joined in the last week.
- **Caută** — type a name, @username or ID.
- **Person page** — history of membership periods and recordings, plus:
  - *Scutire 7 / 30 zile / nelimitată* — pauses reminders and removal for this person. *Anulează scutirea* ends it.
  - *Adaugă contribuție manuală* — e.g. the bot missed a recording. (Asks for confirmation.)
  - *Anulează ultima contribuție* — e.g. a recording was deleted or didn't follow the rules. (Asks for confirmation.)
  - *Repornește cronometrul* — gives the person a fresh 5 days without adding a recording.
- **Eliminări automate**
  - Shows the mode: **SIMULARE** (default; nobody is removed, the bot only notes who *would* be removed) or **REAL**.
  - *Listă simulare* — who would be removed now.
  - *Pune pe pauză / Reia* — stops/starts removals (reminders continue).
  - *Activează eliminarea reală* — switches to real removals after a confirmation. *Revino la simulare* switches back.
  - *Ridică suspendarea de siguranță* — appears after an outage; removals are held for 24 h automatically.
- **Setări** — minimum duration, thresholds (hours), time for new members, notice period, invite-link validity,
  daily-prompt hour, community name, and on/off switches: reminders, feedback buttons, private confirmations,
  daily prompts. *Modul test* (only when deployed with test mode allowed): for 3 hours every "hour" setting is read
  as **minutes**, so you can watch a full 3-4-5 cycle in minutes. Use it only in the test group.
- **Export CSV** — Participanți, Înregistrări (with names, for administration), Statistici agregate (no persons),
  Cercetare (only members who consented, pseudonymous IDs).
- **Erori recente** — the latest problems (failed messages, Telegram errors…).
- **Starea sistemului** — scheduler, webhook, bot rights in the group, errors in 24 h, last inactivity check.

## Tips
- Before switching to REAL removals, check *Listă simulare* for a few days.
- To excuse someone for a holiday, use *Scutire*; they keep their history.
- Removal is never a ban. People rejoin via the bot („Intră în comunitate”).
