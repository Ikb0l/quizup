Implementation follow-up: [functional repair report](PRODUCTION-FIX-REPORT-2026-09-19.md) records the current fixes, verification and remaining limitations. This document preserves the earlier audit evidence.

**External audits — functional reconciliation, September 19, 2026**

I read both supplied reports, including their corrections, evidence limitations, disposition appendix and proposed acceptance tests. They substantially extend the functional coverage of the earlier local audit. They also explicitly retract or narrow several earlier claims. This document preserves both the useful additions and those corrections.

Scope is application logic and production reliability, as requested. No application code, configuration, content database or deployment was changed. Security findings are excluded from this reconciliation. The only additions are audit documentation and isolated functional evidence.

**Inputs and evidence boundaries**

| Input | Scope |
| --- | --- |
| [quizzy-final-consolidated-audit.md](/mnt/c/Users/IKBOLJ0N/Downloads/audit/quizzy-final-consolidated-audit.md) | 1,772 lines; 95 consolidated repair groups; dated September 16 |
| [quizzy-audit-dispositions.md](/mnt/c/Users/IKBOLJ0N/Downloads/audit/quizzy-audit-dispositions.md) | 3,034 lines; dispositions for 240 earlier rows and mappings for 43 earlier findings |
| [Local production logic audit](PRODUCTION-LOGIC-AUDIT-2026-09-19.md) | 26 functional findings; current checkout `e561dcb`, application checkpoint `be7489a` |

The appendix maps 179 of the earlier 240 rows to retained findings. It leaves 61 outside the defect register as corrections, product choices, recommendations, verification candidates or a setup-documentation issue. These counts must not be added together. The external report's 95 groups are not 95 independently reproduced bugs, and its severities are not automatically the severity of every related local finding.

The supplied directory contains these two Markdown documents. The original audited ZIP, original 240-row and 43-finding reports, and the external report's probe scripts/raw evidence were not supplied there. I can evaluate the supplied claims, but cannot certify that the original ZIP is byte-identical to this checkout. The checked implementation paths align with the current code. References below use **EXT-F001–EXT-F095** for the external report and **LOCAL-F01–LOCAL-F26** for our earlier report.

Input SHA-256 fingerprints:

```text
quizzy-final-consolidated-audit.md
ec2b6e517180246756ee5a26dfe75253cb2b0bc78b8427c038e55e6db3ee38a2

quizzy-audit-dispositions.md
e258f5913a680d20b7a7c20a7dab37e00a773e49d4d15573ed4c99f141067847
```

**What the reports add to the understanding of the app**

The largest reliability problem is the completion of work across multiple independent operations. A match can update ratings before writing history or delivering its final result. A tournament can accept a game ordinal before updating participant totals. A reward can consume its claim before granting value. Publishing can create or delete content before the whole request succeeds. Recovery then checks the earlier completion marker and skips the missing later effects. These are related architectural problems, but each needs its own precise receipt and recovery rule.

A second problem is loss of meaning between layers. An absent question pool and a failed restricted-pool load become the same value. Disabled progression and failed progression initialization both become `null`. A technical cancellation becomes a draw. The ending answer streak is used as the maximum streak. A remembered match ID is treated as proof of connection. Correct repairs need to preserve these distinctions, rather than merely adding generic retries.

The newer progression subsystem already has durable sources, receipts and recovery. It should be preserved. Its recovery cannot reconstruct a source that was never captured because initialization failed. Likewise, tournament leases and ordinal deduplication exist, but do not establish that every participant effect committed. A durable accepted result needs to identify its participants, actual mode, outcome reason, frozen questions/rules and required effects.

The reports also clarify that content correctness has separate layers. Structurally playable questions may still be misclassified, lack a useful passage or explanation, or have an editorially wrong answer. The current game checks an answer against the stored key; that comparison does not validate the key itself. No database reseeding or full factual review was performed in this learning pass.

**Additional evidence reproduced in this checkout**

[external-audit-repros.cjs](audits/2026-09-19/external-audit-repros.cjs) ran successfully against the previously built, unchanged server modules. It contains eight runtime probes with synthetic Nakama/storage/SQL adapters and one read-only inspection of bundled seed files. [Machine-readable results](audits/2026-09-19/external-audit-results.json) retain the observations. The assertions deliberately demonstrate existing defects; a passing probe does not mean the application is correct. These are not live Nakama/PostgreSQL integration tests.

| External group | Observed result | Exact limit |
| --- | --- | --- |
| EXT-F031: technical cancellation accounting | `insufficient_questions`, zero questions: `gamesPlayed=1`, `draws=1`, and a zero-question history row. Rating remains 1000. | This demonstrates incorrect competitive counters/history, not a rating loss in this draw case. |
| EXT-F033: longest streak | Six correct answers followed by a wrong answer persist `longestStreak=0`. | The completion path receives a realistic answer history and ending streak of zero; the answer handler itself is not exercised by this probe. |
| EXT-F034: zero-question perfect game | A countdown surrender credits the other player's legacy `perfectGames` with 1 despite zero questions. | This does not establish an award from the newer progression achievement system. Forfeit rating policy is a separate decision. |
| EXT-F035: duplicate legacy history | Calling `saveMatchHistory` twice for the same match ID stores two entries. | This tests the history helper's replay contract; `endMatch` already guards a normally completed duplicate invocation. |
| EXT-F078: missing progression context | A temporary configuration read error returns `null`. Later completion/archive attempts perform zero retry queries, return no capture and create no source. | Recovery code depends on persisted source facts. The probe tests the local capture boundary, not a live maintenance cycle. |
| EXT-F059: featured-content replacement | With two existing featured items, failure on the first replacement insert leaves zero items after the handler's unconditional delete. | SQL effects are simulated. This is separate from the banner retry duplication in LOCAL-F22. |
| EXT-F056: rank reactivation | `{isActive:true}` updates an inactive tier successfully without issuing an overlap query. | The adapter contains an overlapping active tier if queried. Concurrency and actual database constraint enforcement were not executed here. |
| EXT-F023: restricted-pool fallback | A configured restricted pool returns no rows; the join path calls the general selector and starts countdown with `outside-pool`. | The selector is instrumented to identify the chosen branch. No real tournament or question bank was used. |
| EXT-F050: IELTS category assignment | 150 seed files contain 1,119 questions; 36 files mix categories. The importer's first-row category rule would misclassify 186 rows. | Computed from current bundled files. The destructive importer was never run; this is not a count of affected live database rows. |

Relevant current implementation boundaries:

- Cancellation/statistics/history: `server/src/main/match-helpers.ts:1234`, `:1395`, `:1452`, `:1517`, `:1528`; `server/src/main/mmr.ts:95`, `:344`, `:643`, `:650`.
- Progression capture: `server/src/main/progression/sources.ts:17`, `:35`, `:105`, `:151`, `:173`; recovery selects existing sources at `server/src/main/progression/recovery.ts:10`.
- Restricted pools: `server/src/main/match-handlers.ts:164`, `:298`, `:304`, `:748`.
- Featured replacement: `server/src/main/home-page.ts:571`; rank reactivation: `server/src/main/rank-tiers.ts:158`, `:180`.
- Seed classification: `server/scripts/seed-ielts.js:61`, `:74`, `:80`.

**Other important additions traced in the current source**

| External group | Current implementation and consequence | Treatment |
| --- | --- | --- |
| EXT-F012 | Single-topic search requires `properties.subcategory`; all-topic and multi-topic tickets omit that singular property. The later server intersection logic cannot recover compatible candidates excluded by the earlier query. `client/src/shared/lib/nakama.ts:1042`, `:1051`; `server/src/main/matchmaker.ts:222`. | Source contract mismatch. Validate the supported combinations with real paired tickets before considering matchmaking repaired. |
| EXT-F018 | Automatic disconnect handling checks access-token expiry before calling `connect`, with no refresh attempt on the expired branch. A failed match rejoin is caught, its ID cleared, then `onReconnected` still fires. `client/src/shared/lib/nakama.ts:877–905`. | Extends LOCAL-F16/F17 with separate automatic recovery failures. |
| EXT-F019 | Challenge acceptance stores only the UUID; accepted-request replay appends `.nakama`. `server/src/features/challenges.ts:52`, `:118`. | Conditional portability defect. Production Compose currently explicitly uses `--name nakama` at line 116, although `server/production.yml:1` has another name. Do not claim the supplied Compose path is already broken solely from that YAML name. |
| EXT-F015 | Busy state expires after five minutes and contains only phase/time. Completion clears it without identifying which match owns it. `server/src/main/friends.ts:27`, `:96`, `:112`. | Relevant to long games and overlapping flows; distributed/startup behavior still requires topology-specific validation. |
| EXT-F044 | Manual scores use `Number(value) || 0`; negative values pass this coercion and malformed values can become zero. `server/src/features/tournament-matches.ts:190`. | Numeric contract defect. Preserve existing winner-membership validation. |
| EXT-F045 | Admin cancellation updates only the tournament status. `server/src/features/tournaments.ts:1868`. | Cancellation needs an explicit policy for live runtimes, pending series, participant state and final results; current handler does not implement that lifecycle. |
| EXT-F051 | IELTS questions are deleted before files are parsed, then inserted individually. `server/scripts/seed-ielts.js:41`, `:53`, `:75`. | Destructive failure/retry boundary; never use rerunning this script as a casual repair. No import was executed. |
| EXT-F054 | Bulk import inserts fresh UUIDs per accepted row, records row errors, and returns partial results. `server/src/main/admin.ts:2002`, `:2089`, `:2113`. | Partial success is explicit and may be intentional. The concrete retry issue is that resending successful rows is not recognized as the same import. A repair should preserve the chosen partial/atomic contract. |
| EXT-F055 | Category parent assignments do not reject self-parenting or cycles; the parent foreign key checks existence only. `server/src/main/admin.ts:3568`, `:3822`; migration `007:52`. | Source validation gap. A full descendant-cycle test was not run. |
| EXT-F060 | Empty/error category results become hardcoded category objects with non-database IDs. `admin/src/hooks/useCategories.ts:35`. | The editor can display invented choices as usable records. Keep empty, loading, unavailable and real data distinct. |
| EXT-F061/F062/F064/F065 | AI jobs load their own settings, but execution takes publication/strictness from global/category configuration; claiming work is a separate update; publishing inserts a new question before updating its candidate; manual approval checks only that the parsed value is an object. `ai-questions.ts:1077`, `:1113`, `:1160`, `:1214`, `:1007`, `:2508`. | Source findings in a documented disabled feature. Preserve for its activation gate; no provider calls or spending. |
| EXT-F074 | Preferences use unversioned read/merge/write; internal read failures substitute defaults. `server/src/features/notifications.ts:279`, `:435`, `:475`. | Source consistency defect; concurrent-device execution was not rerun here. |
| EXT-F075 | Quiet hours use UTC integer hours; equal boundaries suppress all delivery. `server/src/features/notifications.ts:342`. | The current settings store does not establish a visible local-time quiet-hours promise. Keep this conditional on the intended UI/API contract. |
| EXT-F091 | Health is constant and version hardcoded; player and match counts come from capped samples. `server/src/main/rpc-core.ts:65`, `:87`, `:91`. | Metric meaning needs correction. This does not prove deployed routing lacks other health checks. |
| EXT-F095 | Root `build` excludes admin, but root `test:production` explicitly builds admin and CI covers all three packages. | Narrow the criticism to inconsistent verification coverage/toolchains. A combined production command already exists. |

**Cross-reference with the 26 local findings**

Related findings share a subsystem but are not necessarily the same defect. Preserve local reproduction evidence when consolidating tickets.

| Local finding | External relationship |
| --- | --- |
| LOCAL-F01: live tournament reset | EXT-F041; our probe demonstrates the 45-second reset without any runtime liveness query. |
| LOCAL-F02: human surrender credited as bot-game victory | No equivalent specific finding. Related to EXT-F040's reporting boundary; preserve this independent winner-mapping defect. |
| LOCAL-F03: accepted series result loses participant effects | EXT-F040 and the broader EXT-F029. |
| LOCAL-F04: history failure prevents final result | EXT-F032 and broader EXT-F029. |
| LOCAL-F05: simultaneous rating overwrite | EXT-F030 and broader EXT-F029. |
| LOCAL-F06: one participant's rating failure never repairs | EXT-F029; related projection inconsistency in EXT-F036. |
| LOCAL-F07: exhausted small solo pool | EXT-F022. |
| LOCAL-F08: full event rejects before waitlist | EXT-F037. |
| LOCAL-F09: `forfeit` status prevents round completion | No equivalent specific finding. Preserve independently from stale-repair issues. |
| LOCAL-F10: claim consumes failed MMR reward | EXT-F043. Our probe covers the active MMR bonus; external wallet examples are not the only affected reward. |
| LOCAL-F11: pause consumes readiness window | No equivalent specific finding. |
| LOCAL-F12: paused structural edits invalidate brackets | No equivalent specific finding. |
| LOCAL-F13: accepted long timers clamp to 60 seconds | No equivalent specific finding. |
| LOCAL-F14: question-count/cache cap mismatch | EXT-F021 also covers undersized rounds below the requested count. |
| LOCAL-F15: reconciliation batch contract mismatch | No equivalent specific finding. |
| LOCAL-F16: manual reconnect does nothing | Related to EXT-F018; its automatic reconnect defects are distinct. |
| LOCAL-F17: resume age/bot persistence | Related to EXT-F018; the 60-second initial-join expiry is distinct. |
| LOCAL-F18: web/restored queue uses default MMR | EXT-F011 describes the wider queue-criteria problem. |
| LOCAL-F19: bot response overrides cancellation | EXT-F014 also covers other search-generation races. |
| LOCAL-F20: friends state crosses accounts | EXT-F070. |
| LOCAL-F21: admin saved-view cache crosses accounts | No equivalent specific finding. |
| LOCAL-F22: partial Home retry duplicates banners | Related to EXT-F059; that finding concerns server featured-item replacement, not this client banner retry. |
| LOCAL-F23: campaign advances past failed recipient | EXT-F076. Our probe specifically establishes a lost inbox notification. |
| LOCAL-F24: migration replay rejects retained stickers | EXT-F087. Our real PostgreSQL repro adds a different populated-data failure from the report's notification example. |
| LOCAL-F25: Stars ignores environment-only bot token | No equivalent specific configuration finding. Keep separate from transaction pagination. |
| LOCAL-F26: Stars scans only first transaction page | EXT-F081. |

**Remaining functional groups and their evidence status**

Together with the two tables above, this accounts for all 75 external groups retained for functional review. The other 20 groups are outside this requested scope. The entries below are learned review leads, existing deferred features or broader requirements; they are not additional locally reproduced defects.

| External group(s) | Learned issue and remaining qualification |
| --- | --- |
| EXT-F008 | Account provisioning spans account creation, credentials and initial application records. A partial bootstrap needs a recoverable completion state. No new provisioning reproduction in this pass. |
| EXT-F013 | Empty authoritative match IDs may interact with platform relayed-match fallback. Exact behavior requires the pinned live Nakama version; do not treat a report assertion as a reproduced runtime result. |
| EXT-F017 | Rating lookup errors can be mistaken for missing data; zero/default coercion also needs review. Keep absent, failed and valid zero distinct. |
| EXT-F020 | Challenge lease/CAS already exists. The remaining lead is the crash gap around runtime creation and database acceptance, plus inconsistent busy-result wording. |
| EXT-F024/F025 | Optional answer identity and differing phase/grace deadlines require delayed/stale-message tests. Normal clients already send identity fields; avoid claiming ordinary answers are always misattributed. |
| EXT-F026/F027 | Mode metadata, rematch rules and no-show classification need one documented outcome contract. Friend challenges already intentionally skip MMR. Voluntary surrender and failed startup need not have identical penalties. |
| EXT-F028 | Zero-valued score updates, duplicate-result handling and rematch error fields deserve client contract tests. External source finding, not a new browser reproduction here. |
| EXT-F036 | Activity/leaderboard projections can disagree with rating writes; displayed intentions and committed values need distinct states and recovery. |
| EXT-F038 | Waitlist position allocation and successful no-op promotion conflicts need real concurrent SQL tests. An ordinary trigger error is not a partial commit. |
| EXT-F039 | Tournament start leases/CAS exist. Remaining cross-system crash/runtime association recovery is narrower than an unguarded start. |
| EXT-F042 | Tournament status can become completed before placement/reward work finishes. Define durable finalization progress without duplicating EXT-F040/F043 tickets. |
| EXT-F046/F047/F048/F049 | Season activation, ranking writes and reward finalization are not a connected completed feature. Season IDs/date/tie policies also need validation when this documented deferred feature is implemented. |
| EXT-F052 | Bundled structural/editorial warnings are useful leads, not proof every warned answer is wrong. Their overlapping warning count is not a count of distinct bad questions or a live-bank audit. |
| EXT-F053 | Cache invalidation is process-local. Impact depends on deployed nodes and cache reload/TTL; frozen questions in already-started matches need an explicit revision policy. |
| EXT-F058 | Admin change and audit-record durability are separate. The external report identifies a failure boundary; no new failure injection here. |
| EXT-F063/F067 | AI usage accounting omits/overwrites attempts and slow synchronous jobs can delay the shared maintenance loop. Assess before enabling AI; no provider or maintenance timing experiment was run. |
| EXT-F069 | Block insertion and relationship/challenge cleanup can leave contradictory social state after partial failure. Preserve the block while repairing pending cleanup. |
| EXT-F071 | Friends-feed selection examines an arbitrary subset; search wildcard interpretation and per-result reads need correctness tests. Scale impact has not been measured. |
| EXT-F072 | Report quota is committed before the report receipt. Decide whether quota intentionally counts attempts or accepted reports before changing it. |
| EXT-F077 | Push-token collection does not establish delivery after the browser is closed. Existing in-app/Telegram delivery should not be described as entirely absent. |
| EXT-F079 | Progression conditional-fetch inputs are accepted but ignored. Primarily a cache/performance contract issue; not evidence of wrong XP by itself. |
| EXT-F080 | Donation totals mix currencies/units and rankings can split the same donor by display choices. The donation journey is currently unexposed/incomplete; currency aggregation was already a deferred local concern. |
| EXT-F082/F083 | Stars invoice confirmation and generic manual donation records need a truthful complete lifecycle before exposure. External provider/deployed services were not supplied or exercised. |
| EXT-F088 | Startup performs schema/data repair and catches failures. Required schema compatibility should be checked explicitly. No new broken-startup experiment here. |
| EXT-F092 | RPC errors, empty data and success use inconsistent contracts. Consolidate concrete client-visible failures; the general pattern is not an extra bug for every endpoint. |
| EXT-F094 | Existing CI omits the live multi-client/runtime and populated-upgrade failure scenarios needed for these guarantees. Preserve existing package/unit/admin coverage. |

**Corrections and product choices to retain**

1. Existing challenge/tournament locks, strict participant checks and ordinal deduplication are real. Repair their remaining failure boundaries instead of removing them.
2. Our earlier real SQL check did not reproduce the suspected withdrawal counter problem. Preserve that retraction; do not revive it from statement ordering in old prose.
3. Manual tournament results reject unrelated winner IDs. Numeric score validation is the narrower defect.
4. All-bye entrants do not satisfy the current achievement requirement of two qualifying human games and eight human entrants. Missing completion facts do not establish a lost earned current award.
5. PvP intentionally skips recent-question exclusions. Solo exhaustion is a separate availability problem. Repeating a question is not universally a defect.
6. Fixed MMR deltas, floors, explicit bonuses, seed tiebreaks and single-region deployment can all be valid. Repair incorrect application of the chosen rules without silently replacing product policy.
7. A successful withdrawal that changes nothing can be valid idempotent behavior. An import that explicitly reports partial success can also be intentional. Define retry semantics rather than declaring every partial/no-op response invalid.
8. `heading_match` can represent one best heading for one passage. Its name does not establish a requirement for a multi-pair matching UI.
9. Root `build` omits admin, but admin CI and `test:production`'s admin build exist. The old report's dependency-loading failures were environmental, not failed application assertions.
10. Migration 051's concurrent index matters when designing a replacement transactional migration runner. It does not prove the existing `psql -f` runner fails from an enclosing transaction it does not use.
11. Optional economy, daily challenges, clans, powerups, advanced discovery and multi-region features are scope choices. Documented disabled/deferred AI, seasons and donations should not silently become mandatory implementation work.
12. Never repair failed rewards by deleting every claim and replaying all grants. Missing and completed effects need evidence-based reconciliation, because indiscriminate replay can duplicate value.

**Verification reconciliation**

The external report ran in a different environment with missing dependencies/services and a global compiler. Its failed test-file loads are not the present checkout's test results. The earlier local pass successfully ran the server/client/admin checks and builds, 403 server tests, 120 client tests, 58 admin tests, 106 additional disposable PostgreSQL tests and 80 browser fixtures. The local report records their individual limits and overlaps; these counts should not be summed as unique functional coverage.

This learning pass adds only the eight isolated runtime probes and seed inspection above. The broad suites were not rerun because application code did not change. Live Nakama multiplayer, provider delivery, realistic load, deployed configuration and PostgreSQL 15 behavior remain unproven by these probes. The earlier disposable SQL work used PostgreSQL 16. No claim is made that every external finding is independently verified or that all possible defects have been found.

**Resulting repair priorities when implementation is requested**

First establish recoverable accepted results and tournament effects: concurrent ratings, final-result delivery, winner identity, participant totals, source capture and reward receipts. Include technical cancellation, streak, perfect-game and history replay tests in that work.

Next make admission, recovery and game configuration agree: compatible topic tickets, current MMR, search cancellation, reconnect/resume, tournament liveness, readiness/pause, exact question/timer contracts and restricted pools.

Then make content/admin mutations and background delivery recoverable: migration history, seed/import safety, Home publishing, account-specific caches, category/rank validation, preference changes and campaign recipient status. Keep disabled/deferred product modules in separate activation work.

This is a learning and reconciliation deliverable. The previous 26-item report remains an evidence snapshot; this document adds coverage without pretending that 26 plus 95 is a valid defect total. No fixes have been applied.
