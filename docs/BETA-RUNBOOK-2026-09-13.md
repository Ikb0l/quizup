# Small real-user beta and measurement — September 13, 2026

Status: human pilot preparation; no recruited human cohort has run as part of this work. September 14 update: progression is implemented and enabled in production; see [deployment evidence](VPS-DEPLOYMENT-2026-09-14.md). Credential rotation, AI activation and the Nakama upgrade remain deferred. This runbook does not authorize contacting people or deploying changes.

## Evidence available now

- [The local concurrency rehearsal](BETA-REHEARSAL-2026-09-13.md) measures ranked queue wait, cancellation/requeue, overlapping tournaments, SDK disconnect/rejoin, outcomes, durable history and fixture cleanup. Its dated report states the actual tested scale and hardware limits. Synthetic clients on one host do not establish production capacity or player retention.
- `server/scripts/beta-metrics.mjs` reads an explicit account cohort from `player_match_archive` in one PostgreSQL `REPEATABLE READ READ ONLY` transaction. It emits aggregate JSON; account identifiers, match identifiers, answers, messages and credentials are absent from output.
- `server/tests/beta/beta-metrics.test.js` covers cohort validation, missing evidence, UTC day boundaries, duplicate participant perspectives, inconsistent end reasons and right-censored return measurements. Its opt-in SQL test uses a disposable local schema and checks the real report queries, including read-only transaction state.

Verification on September 13: all **7 metrics tests passed**, including real SQL on the isolated PostgreSQL at port 5443. A separate read-only report of four restored local test accounts saw 161 participant snapshots: 100 legacy summaries were excluded, leaving 61 modern snapshots and 43 distinct matches. Most endings were deliberate surrenders from prior testing. This is a report validation example, not a human completion or retention result. Its D7 percentage was correctly `null` because no target day was fully observed. Evidence stays in ignored `logs/beta-metrics-restored-local-report.json`; its roster is also ignored.

The current analytics dashboard is insufficient for beta measurement: `user_activity_daily` and `retention_cohorts` have readers but no writer in the reviewed runtime. They must not be interpreted as reliable app-use or retention counts. `match_history` records ended PvP matches but has no all-start denominator or queue timestamp. The participant archive has modes and end reasons, but omits zero-question matches, unfinished matches and failed persistence. Legacy imported rows (`review IS NULL`) are excluded from every measured metric below.

## Cohort and preparation

An operator should recruit **8–12 willing players**, covering English and Uzbek, both newer and stronger learners, and the actual browser/Telegram and mobile/desktop combinations the product is intended to support. Use actual people and their normal account identity. Keep staff and automated accounts in a separate `rehearsal` roster. Record participant codes (P01, P02), platform, language and approximate skill privately; never put passwords or session tokens in the observation sheet.

Draft invitation, not sent: “We are testing a quiz app with a small group. Try choosing a topic, playing, reviewing mistakes and entering a tournament. Tell us when something is confusing or incorrect. Participation is optional; you can stop at any time. We will use your gameplay results and your feedback to improve the app.” Explain any additional recording separately before recording it.

Before invitations, choose one or two topics that passed the question-quality review. A human reviewer must verify their active answers, explanations and configured difficulty distribution. Record the deployed version, question-pool version, configured questions per match/timers, environment, intended cohort and session dates. Do not shorten live matches or enable bot filling solely to improve a latency result. The local rehearsal uses owned fixtures; it does not validate the factual quality of deployed questions.

Use an environment where normal participant outcomes are acceptable and an operator can respond to issues. Check basic account entry, a full practice game, ranked pairing, results/review, report submission and tournament entry before the supervised session. A local SDK recovery test does not substitute for browser/Telegram automatic reconnect testing.

## Session sequence

1. **First visit, 45–60 minutes:** let each person choose a topic, complete practice, explain one reviewed mistake and find the question-report action. Observe the first attempt without coaching, then help if blocked. Record where help was necessary.
2. **Controlled pairing:** put compatible pairs in the same category/selection at overlapping times. Record every queue attempt, including cancellation, failure and no opponent. Then try natural topic choice separately to reveal low-population waiting. Do not mix those latency samples.
3. **Concurrent tournaments:** run two separate four-player events with overlapping rounds. Verify participant isolation, readiness, brackets, champion, correct result and durable history. Finish a second session if the configured game length does not fit the first session.
4. **Recovery drills:** with the participating pair informed, test a brief network loss during a question, reload and mobile background/foreground. Record platform, phase, interruption length and whether the same match/question, score and earlier review recover. Test timeout/forfeit separately; deliberate drills do not enter ordinary-play completion or spontaneous-disconnect denominators.
5. **Seven-day observation:** leave play available. For a voluntary-return measurement, do not send scheduled “come back today” reminders during the observation week. If reminders or arranged sessions are needed, record them and label that cohort's returns prompted. After the week, ask what they wanted to do next, which questions felt wrong, and why they did or did not return.

Keep unassisted behavior, coached recovery, deliberate disruption, automation and operator-created fixtures distinct. Collect at least 40 ordinary started matches across the pilot before evaluating the proposed completion threshold. Extend the pilot rather than shortening questions or counting fixture games to reach that denominator.

## Observer records

Use these CSV headers in private, ignored `logs/` files or the operator's restricted sheet. One queue attempt has one row per player; one match has one row per unique match.

```csv
participant_code,platform,locale,attempt_code,topic,cohort_condition,queued_at_utc,matched_at_utc,queue_outcome,elapsed_ms,help_needed,notes
```

`queue_outcome`: matched, cancelled, no_opponent_timeout, error. For failed/cancelled attempts, `elapsed_ms` is the observed time until that outcome; do not pretend it is a successful queue wait. Use a proposed 60-second observation timeout and show its count alongside matched p50/p95/max. Define “controlled” as compatible humans queued at overlapping times; natural topic choice has its own rows.

```csv
match_code,mode,started_at_utc,expected_players,result_seen_by_all,archive_seen_by_all,ordinary_or_drill,end_reason,correct_outcome,issue_code
```

Start means the expected players entered the first question. Keep queue and no-show failures separately so they cannot disappear from the session record. Completion means all expected players reached the normal result and can retrieve the matching history; deliberate surrender/disconnect drills are reported separately. Keep unfinished starts in the denominator.

```csv
participant_code,match_code,platform,phase,drill_or_spontaneous,disconnected_at_utc,restored_at_utc,same_match,same_question,score_preserved,prior_review_preserved,automatic_or_manual,outcome
```

Recovery time spans observed disconnect to usable restored state. Distinguish successful automatic recovery, successful manual reconnect, expected grace expiry and failed recovery. The SDK rehearsal's explicit fresh-socket join does not test the client's automatic retry UI.

## Proposed pilot gates — not measured product guarantees

These are initial decision rules for this small pilot, not statistically established service targets. Always publish numerators, denominators, platform, environment and the observation window. A zero or immature denominator means “insufficient evidence”.

| Area | Proposed gate | Evidence and action |
| --- | --- | --- |
| Questions | Zero unresolved verified wrong answers or ambiguous correct options in the chosen beta pool; all chosen questions have a reviewed explanation | Review every question in the selected pool before play, and resolve every confirmed report. Remove/repair flagged items through the usual editorial workflow. |
| Controlled queue | Matched-attempt p95 ≤30 seconds, at least 20 attempts, no unexplained pairing failures | Show matched/cancelled/timeout/error counts together. Natural low-population wait is a separate product finding. |
| Ordinary match completion | At least 95% of at least 40 ordinary started matches reach matching results/history | Observer denominator includes unfinished games. Archive completion share alone cannot satisfy this gate. |
| Tournament correctness | Two overlapping four-player events finish with correct separate brackets and champions; no cross-event pairing or duplicate advancement | Observe all rounds and compare results/history. Repeat after a relevant fix. |
| Recovery | All 10 planned short-interruption drills restore the correct state before the configured grace expires | Include each supported platform being claimed. Treat loss of score/history, duplicate outcomes or inability to return as a blocker. Report spontaneous incidents separately. |
| Returning play | Observe at least 8 eligible people; investigate if exact UTC D1 is below 40% or D7 below 25% | These are exploratory product signals. Compare prompted versus voluntary follow-up using observer records; a small cohort or invited visit is not evidence of sustained retention. |

Any unresolved wrong winner, score/history corruption or repeatable inability to finish should pause expansion. If queue wait is dominated by an empty topic, test coordinated play times/topic focus before interpreting it as server slowness. Use feedback and return behavior to choose the next feature. Progression is active; exclude the owner's maxed visual-test fixture from ordinary-player earning and return measurements.

## Read-only archive report

Create an ignored roster file such as `logs/beta-cohort.json`. Replace the placeholder with actual Nakama account UUIDs; the script rejects empty, duplicate or invalid rosters. Use `human_beta` only after recruitment. The operator supplies the label; the database cannot prove that a cohort is human.

```json
{
  "label": "September pilot",
  "kind": "human_beta",
  "userIds": ["<actual Nakama account UUID>"]
}
```

Provide database credentials through the operator environment; the report does not load a production `.env` or choose a target automatically. With `PGPASSWORD` already supplied, this example reads the dedicated local rehearsal database:

```bash
PGHOST=127.0.0.1 PGPORT=5443 PGDATABASE=nakama PGUSER=postgres \
  node server/scripts/beta-metrics.mjs \
  --cohort-file logs/beta-cohort.json --since 2026-09-13 \
  > logs/beta-metrics.json
```

`BETA_DATABASE_URL` is an alternative to the explicit PG connection settings. `--as-of 2026-09-21T00:00:00Z` can reproduce an earlier exclusive cutoff **after that time has actually elapsed**; future cutoffs are rejected. `--since` is inclusive UTC midnight. Maximum window is 90 days and maximum roster is 500 accounts. Keep the same roster, start date and source database for daily/D8 comparisons. Retain the output with the environment and release record. Do not reuse a synthetic roster for human reporting.

| Output | Exact meaning and limit |
| --- | --- |
| `coverage` | Snapshot rows in the window, legacy rows excluded and unknown/inconsistent outcomes. Fix missing roster IDs or investigate archive gaps before conclusions. |
| `activity.playersWithArchivedPlay` | Roster members with at least one modern archive in the window, including practice, bot and cancelled play. This is not DAU, app opens or sessions. |
| `activity.playersOnMultipleUtcDays` | Members with qualifying archives on at least two UTC dates; no claim about why they returned. |
| `returningPlay.day1/day7` | A qualifying archive on exactly UTC day 1/7 after each member's first qualifying archive **inside the selected beta window**. Only members whose entire target day elapsed enter the denominator. No eligible members yields `percent: null`. It is not signup retention or first-ever-use retention. |
| `outcomes.distinctArchivedMatches` | Distinct match IDs across the roster; a two-player match is counted once. Opponents outside the roster may participate. Modes and bot-opponent matches are shown separately. |
| `completedReasonShareOfArchives` | `reason=completed` matches divided by archived matches, retaining unknown outcomes in the denominator. It is not completion among all starts. |
| `forfeitOrAllDisconnectedMatches` | Archived endings with those reasons. Successfully recovered disconnects are not counted, and zero-question starts are absent. |
| `unavailableFromArchives` | Explicit nulls for all-start completion, queue waits, disconnect incidence, reconnect success, app-open and signup retention. Use observation/rehearsal measurements, not invented zeros. |

Imports, deleted accounts and archive persistence gaps can change later reports for the same time window. The script does not mutate data or add tracking vendors/runtime instrumentation. A cohort whose only rows are legacy summaries correctly produces no measured activity.

## Verification commands

```bash
node --test server/tests/beta/beta-metrics.test.js
```

With an explicitly configured loopback database and credentials, opt into the SQL fixture test. It creates and removes only a randomly named `beta_metrics_test_*` schema; it never creates users in the application's schema or calls the runtime:

```bash
BETA_METRICS_SQL_TESTS=1 PGHOST=127.0.0.1 PGPORT=5443 \
  PGDATABASE=nakama PGUSER=postgres \
  node --test server/tests/beta/beta-metrics.test.js
```

The normal server suite discovers these tests. SQL integration is skipped unless explicitly enabled. Production deployment, human recruitment and the D1/D7 observation period remain separate work; a successful local check does not complete those steps.
