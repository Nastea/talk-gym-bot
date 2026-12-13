# Analytics definitions

All metrics are computed on demand from operational tables (`src/services/analytics.ts`).
Research use is separate: only members with `research_consent = 1` appear in the research export.

| Metric | Definition |
|---|---|
| Joined | Distinct users with at least one membership period. |
| Made first contribution | Distinct users with ≥ 1 counted recording. |
| Time to first contribution | Per user: first counted recording time − first join time. Median reported. |
| Recordings before inactivity | Distribution of `contributions` of periods that ended `left` or `removed_inactivity` (0, 1, 2–4, 5–9, 10–29, 30+). |
| Participation frequency / consistency | Practised days per week of membership, per period (periods ≥ 1 day), averaged; first periods vs return periods. |
| Retention after N days (5,7,14,30,60,90) | Cohort = each user's **first** membership period that started ≥ N days ago. Retained = still a member N days after joining. Return periods are excluded so returning members don't distort retention. |
| Where people stop | Same distribution as "recordings before inactivity". |
| Voluntary vs inactivity departures | `end_reason` = `left` vs `removed_inactivity` (`removed_admin` separate). |
| Returns after removal | Users with a `rejoined_after_removal` event / users ever removed for inactivity. |
| Average / median duration | Over counted recordings. |
| Accumulated practice time | Sum of durations of counted recordings. |
| Changes over time | Monthly recordings, active people and minutes (aggregate CSV, section `lunar`). |

Event types in `events`: `bot_started`, `rules_accepted`, `invite_issued`, `join_request_approved`,
`join_request_declined`, `joined`, `left`, `removed_admin`, `removed_inactivity`, `missing`, `rejoined_after_removal`,
`removal_dry_run`, `removal_reverted`, `reminder1_sent`, `reminder2_sent`, `reminder*_not_delivered`,
`feedback_pref_set`, `research_consent_given/withdrawn`, `exemption_set/cleared`, `admin_*`, `setting_changed`,
`downtime_detected`, `data_deleted`, `group_connected`, `group_moved`.
