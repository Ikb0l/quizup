Implementation follow-up: [functional repair report](PRODUCTION-FIX-REPORT-2026-09-19.md) records the current fixes, verification and remaining limitations. This document preserves the earlier audit evidence.

**Production logic audit — September 19, 2026**

Subsequent reading of the two supplied external reports, corrected cross-references and additional functional evidence are recorded in [AUDIT-RECONCILIATION-2026-09-19.md](AUDIT-RECONCILIATION-2026-09-19.md). The 26 findings below retain their original evidence/count scope.

**Assessment: the app is not ready for a reliable production release.** The ordinary suites pass, but targeted failure, retry, configuration-boundary and account-switch checks expose defects that can change winners, lose ratings and rewards, strand players, and partially publish content.

This report covers application functionality and data consistency, following the final requested focus. It records **26 distinct functional defects: 7 P1, 18 P2 and 1 P3**. Twenty-four affect core functionality or supporting operations; two concern the currently unexposed Telegram Stars module. **21 were reproduced in isolated execution; 5 are confirmed source/contract inconsistencies.** One additional text-decoding problem has conditional runtime impact and is listed separately. This is an evidence-based audit, not a claim that every possible bug has been found.

Audited checkout: `workspace/`, commit `e561dcb`; application checkpoint `be7489a`. The original `source/` archive is a restoration snapshot, not the active application. The working tree was initially clean. Two parallel reviewers examined backend gameplay and client/admin workflows while the primary review covered additional data flows and verification. No application source, production accounts, production data or deployment was changed. Only this report and its functional evidence were added.

**How the app works**

The player app is React with Zustand stores; its Nakama adapter carries RPCs and realtime match messages. A separate React/TanStack Query admin app edits the same server configuration and application records. The server compiles TypeScript into a Nakama runtime. PostgreSQL holds tournaments, relationships, conversations, reports and the newer progression ledger; Nakama storage separately holds ratings, profile overrides, recent questions and parts of match history.

The key consistency boundary is match completion: it computes a winner, updates two rating records, writes history, captures progression evidence, delivers results and advances tournament state. These effects use several independent writes. Many serious findings arise because an earlier write marks work complete while a later required write can fail and never be retried. The newer progression SQL has stronger transaction and replay coverage than several older match/rating paths.

Tournament progression also spans an in-memory match runtime, database readiness/series state and periodic maintenance. Current recovery treats time since a database activity update as proof a runtime died, while ordinary answer activity does not refresh that timestamp. Client recovery independently confuses a remembered match ID with a connected socket and match age with disconnect duration.

**Priority index**

P1 means a release blocker for results or ordinary match recovery. P2 means a substantial functional defect to fix before the affected workflow is advertised as reliable. P3 means a narrower administrative contract defect. Severity reflects the described trigger; it does not claim measured production incident frequency.

| ID | Priority | Functional failure | Evidence |
| --- | --- | --- | --- |
| F01 | P1 | Maintenance resets a still-running tournament after 45 seconds | Executed |
| F02 | P1 | Human surrendering while ahead against a bot receives the tournament win | Executed |
| F03 | P1 | Partial tournament result loses participant accounting permanently | Executed |
| F04 | P1 | History failure prevents final results after ratings have changed | Executed |
| F05 | P1 | Simultaneous matches overwrite earned MMR | Executed |
| F06 | P2 | One player's failed rating update is never recovered | Executed |
| F07 | P2 | Small question banks become permanently unplayable after use | Executed |
| F08 | P2 | Full events reject players before waitlist insertion | Executed |
| F09 | P2 | Abandoned-match status blocks a tournament round indefinitely | Executed |
| F10 | P2 | Reward claim succeeds while failed payout can never retry | Executed |
| F11 | P2 | Pausing consumes players' readiness time | Source trace |
| F12 | P2 | Paused structural edits invalidate existing brackets | Source/UI contract |
| F13 | P2 | Accepted 61–200 second timers silently become 60 seconds | Executed |
| F14 | P2 | Accepted question counts above 200 are truncated by the cache | Source trace |
| F15 | P3 | Reconcile accepts a batch size its service rejects after job claim | Source contract |
| F16 | P1 | Manual Reconnect does not reconnect and disables further attempts | Executed |
| F17 | P1 | Reload loses recovery after one minute of play; bot fallback has none | Executed |
| F18 | P2 | Normal web/restored sessions queue with 1000 MMR instead of current rating | Client/server contract |
| F19 | P2 | Late bot-creation response overrides successful Cancel | Executed |
| F20 | P2 | Account switches retain and repopulate the wrong friends state | Executed |
| F21 | P2 | Admin accounts reuse another account's saved-view cache | Executed |
| F22 | P2 | Retrying a partially failed Home publish duplicates banners | Executed |
| F23 | P2 | Notification campaign permanently skips a recipient after a transient failure | Executed |
| F24 | P2 | Legacy migration replay fails on valid retained sticker messages | PostgreSQL execution |
| F25 | P2 | Stars ignores otherwise valid environment-only bot configuration | Executed; optional module |
| F26 | P2 | Stars confirmation never looks beyond the first transaction page | Executed; optional module |

**Verification results**

| Check | Result | Meaning / limit |
| --- | --- | --- |
| `npm run check` | Passed | Server type check, client/admin ESLint |
| `npm run test:server` | 403 passed; 30 optional skips | Includes successful server compile/bundle; 433 reported tests |
| `npm run build:client` and `npm run build:admin` | Passed | Production frontend compilation and bundling |
| `node --test client/tests/*.test.cjs` | 120 passed | Client unit/control-flow checks |
| `npm --prefix admin test` | 58 passed | Eleven admin test files |
| Additional PostgreSQL reliability and tournament suites | 81 passed | Real SQL/transactions against a fresh disposable local database |
| Additional progression accounting PostgreSQL suite | 25 passed | Ledger, duplicate prevention, corrections, rollback and concurrent application |
| Client browser fixtures | 80 passed | Chromium, local fixture server, backend responses stubbed |
| Targeted audit reproductions | 21 functional failures reproduced | Successful repro assertions demonstrate existing bugs, not that bugs are fixed |

The isolated database used PostgreSQL 16; the project deployment is documented as PostgreSQL 15. Docker and a live Nakama service were unavailable. An audit-only adapter redirected hardcoded WSL Docker database discovery and port selection to the disposable database; SQL and assertions were unchanged. The progression test required `pgcrypto`, which was added to that disposable database before its successful run. The separate admin SQL suite expects an installed application schema and was not run. Test counts are listed per suite rather than claimed as unique coverage.

Browser coverage included mobile startup/layout, match sequence, dialogs, chat/inbox/gestures/presentation, progression, owner/public profile awards, live arena, motion and audio. The first browser run used an incorrect working directory that prevented Tailwind content discovery; the corrected run passed. This was a harness issue, not an app defect. Build warnings include a player chunk of about 541 kB (152 kB gzip); no latency or low-end-device performance claim is inferred from that size.

**Detailed findings**


**F01 — P1: Routine recovery resets live tournament matches after 45 seconds**

**Evidence:** [server/src/features/tournament-experience.ts:597](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournament-experience.ts:597) selects active runtimes whose database activity is older than 45 seconds (`:613`). It does not select the runtime ID or ask `nk.matchGet`. The human/bot path resets to ready at `:723`; human/human does so at `:775`, clearing runtime ID and both ready flags. Runtime activity is only written on join/leave at [server/src/main/match-handlers.ts:710](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:710) and `:888`; answers and round transitions do not heartbeat SQL. The DB trigger [server/migrations/024_tournament_integrity_hardening.sql:134](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/migrations/024_tournament_integrity_hardening.sql:134) runs on status/runtime/ready/score/game-count changes, not ordinary answer ticks. `autoForfeitNoShowMatches` calls this repair first (`tournament-experience.ts:1035`); its later liveness check cannot protect a row already reset. Starting/rejoining also independently resets an active row after 90 seconds at [server/src/main/tournament-match-start.ts:287](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/tournament-match-start.ts:287).

**Trigger/impact:** A completely ordinary multi-question match takes longer than 45 seconds without a join/leave. Recovery resets its database row while both humans still answer, allowing duplicate runtimes, new no-show deadlines, interrupted rejoin and competing reports for the same series ordinal. If the maintenance process resumes after a longer gap,300/600s branches can eliminate active participants. Rejoin APIs also equate old join timestamps with death (`tournament-experience.ts:439`,`:966`).

**Executed:** A fixture whose runtime liveness adapter returns two connected players and whose last join was60s ago was reset to ready; the liveness adapter was called zero times.

**Fix:** Check authoritative runtime existence/occupancy before repair, add throttled runtime heartbeats, and claim repair using a version/status/runtime-ID predicate or lease. Use the same liveness policy for repair, starts, and current-action/rejoin APIs. Never overwrite a result committed after a stale scan.**

**F02 — P1: Surrendering while ahead against a tournament bot can win the tournament game**

**Evidence:** Forced surrender picks the opponent in [server/src/main/match-handlers.ts:1153](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:1153). Both the legacy reporter ([server/src/main/match-helpers.ts:1746](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:1746),`:1750`) and the current durable progression reporter ([server/src/main/progression/sources.ts:96](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/progression/sources.ts:96)) map a bot winner to `winnerId:null`. [server/src/main/tournament-advance.ts:493](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/tournament-advance.ts:493) treats null as a draw and reconstructs the winner from scores at `:495`, then seeds.

**Trigger/impact:** Human leads 100–0, presses surrender or disconnects until the bot is declared winner. Runtime result says loss, but tournament reporting receives null with 100–0 and credits the human. Repeating this can win a best-of series early. Also affects a tied-score surrender when the human has the higher seed.

**Executed:** Current reporter with the exact null/100/0 output of the bot-winner mapping incremented human series wins to 1 and bot wins to 0.

**Fix:** Carry an authoritative tournament participant ID or explicit winning slot, including bots; distinguish a draw from a bot victory in both live and durable report contracts. Add end-to-end tests for surrender/disconnect with the human ahead, tied and behind, in both slot positions.**

**F03 — P1: Tournament result commits before participant accounting; replay cannot repair a partial failure**

**Evidence:** [server/src/main/tournament-advance.ts:605](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/tournament-advance.ts:605) commits completed match, scores and incremented game count before independent participant total-score writes (`:632`, helper`:535`), winner stats (`:634`), loser losses/elimination (`:648`) and bot-influence flags (`:700`). The ongoing-series branch has the same split (`:599`). Ordinal replay returns at `:413`; completed-match replay returns at `:431`. Durable recovery explicitly excludes completed/bye rows and already-incremented ordinals ([server/src/main/progression/recovery.ts:16](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/progression/recovery.ts:16)). Runtime retry clears its pending report as soon as game count/status indicates completion ([server/src/main/match-helpers.ts:1787](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:1787)).

**Trigger/impact:** SQL timeout or process failure after the match update but before any participant update permanently loses total score, wins, losses, elimination or bot-influence state. It can change placements, MMR bonus eligibility and double-elimination reset behavior. Bracket maintenance reconstructs subsequent rounds but does not reconstruct these missing participant side effects.

**Executed:** Injected failure at the first participant write left match completed / game_count 1. Replaying the same ordinal did not attempt a single participant repair.

**Fix:** Commit game result, participant effects and an advancement/outbox record in one database transaction/function, keyed by tournament match+game ordinal. A completion flag must attest to all required accounting, not just the match row.**

**F04 — P1: A match-history write failure aborts completion after MMR changed**

**Evidence:** [server/src/main/match-helpers.ts:1132](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:1132) sets phase ended first. Both ratings update at `:1395`. `saveMatchHistory` calls at `:1452` and `:1470` are unguarded, and [server/src/main/mmr.ts:371](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/mmr.ts:371) rethrows any non-version error or exhausted version conflict. Final payload/broadcast only happen later (`match-helpers.ts:1686`), as does tournament reporting. [server/src/main/match-history.ts:118](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-history.ts:118) refuses archive recovery without `lastMatchEnd`. Ended-loop recovery (`match-handlers.ts:1400`) does not call endMatch again.

**Trigger/impact:** A transient write timeout in the auxiliary storage match-history record produces an ended runtime with already-adjusted ratings but no final message/archive/live tournament report. Users may wait or be disconnected without results. When the early progression capture succeeds, its cron can still recover tournament advancement; it does not recreate the missing final result delivery or legacy rating accounting.

**Executed:** Injected history-only storage failure produced phase ended, ratings 1030/970, absent lastMatchEnd, zero broadcasts and no saved archive.

**Fix:** Persist the authoritative completion/outbox before optional projections, make rating/report effects independently idempotent, and ensure a legacy history projection cannot prevent final result delivery. Add a restart/failure test at every completion boundary.**

**F05 — P1: Concurrent matches overwrite a user's MMR using the rating captured at join**

**Evidence:** Join loads rating snapshots ([server/src/main/match-handlers.ts:632](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:632)). End calculates the new absolute ratings from those snapshots ([server/src/main/match-helpers.ts:1290](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:1290),`:1355`). [server/src/main/mmr.ts:75](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/mmr.ts:75) reads fresh storage but overwrites its rating with the stale absolute result at `:92` and `:136`; writes carry no CAS version (`:145`). `beforeMatchmakerAdd` only prevents the same account pairing with itself ([server/src/main/matchmaker.ts:27](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/matchmaker.ts:27)); it does not prevent multiple matches for the same account across devices or between ranked/tournament play.

**Trigger/impact:** Two matches join at 1000. Each win calculates 1030. Whichever ends last writes 1030, losing one +30 while incrementing wins twice. Opposite results depend on finish order; a late draw can erase another match's gain. Actual concurrent storage writes can additionally lose counters/category entries. Tournament bonuses/admin adjustments during an already-running match are also overwritten by that match's old snapshot.

**Executed:** Two states created at 1000, sequentially finished as wins, leave rating 1030 / wins 2 instead of1060. No exact interleaving was required.

**Fix:** Use an idempotent authoritative result ledger and atomic delta application against the latest account state, serialized per user. Enforce an active competitive-match lease if parallel participation is unsupported. CAS alone is insufficient if retries still write a stale absolute rating.**

**F06 — P2: One participant's ranked rating failure is permanently ignored**

**Evidence:** [server/src/main/match-helpers.ts:1395](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:1395) and `:1396` update players separately. [server/src/main/mmr.ts:168](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/mmr.ts:168) catches failed writes and returns false at `:202`; endMatch logs and continues at `:1398`. Completed endMatch is thereafter skipped at `:1121`. No durable failed-rating job exists; ended-loop retries archives/progression only. Leaderboard failures are separately swallowed at `mmr.ts:182` and `:189`.

**Trigger/impact:** A transient failure for player2 leaves player1's +30 committed and player2's loss unapplied forever. Storage and leaderboard can also diverge after a leaderboard failure. Client refresh cannot repair a missing server write.

**Executed:** Injected player2 rating-write failure left winner 1030, loser 1000 instead of 970; final result exists, and a second endMatch call never retries the failed write.

**Fix:** Account for both players transactionally where possible; otherwise persist one idempotent per-player rating effect plus retryable leaderboard projections. Reconcile against a durable match result.**

**F07 — P2: Completing a small question bank permanently exhausts practice/bot play**

**Evidence:** Recent 50 IDs are read with no expiry ([server/src/main/match-handlers.ts:1021](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:1021),`:1037`). Both fixed-list and cached selectors unconditionally discard excluded questions ([server/src/main/match-helpers.ts:588](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:588),`:691`) without falling back to older seen real questions. Match join calls selectors with synthetic fallback disabled and ends on zero (`match-handlers.ts:747`,`:760`). `updateRecentQuestions` retains the same IDs when no new questions were played (`match-helpers.ts:750`).

**Trigger/impact:** A valid topic has 7 active questions. After one 7-question practice session all 7 are in recent history; every subsequent practice/bot match selects 0 and immediately ends insufficient_questions. Pools with up to 50 questions eventually suffer the same dead end; human/bot tournaments with fixed small pools can also be affected. PvP deliberately bypasses recent IDs.

**Executed:** 7-question bank, recent 7: selected 0; retry after the empty completion still selected 0.

**Fix:** Treat recent history as a preference: fill from unseen real questions first, then least-recently-seen eligible questions until the configured count is met. Keep invalid/deactivated questions excluded.**

**F08 — P2: Full tournaments reject registrations before the waitlist path**

**Evidence:** [server/src/features/tournaments.ts:766](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournaments.ts:766) throws Tournament is full before eligibility/atomic registration. Waitlist insertion exists only after a failed guarded enrollment (`:897`–`:923`). There is no independent join-waitlist RPC; the separate waitlist RPC is withdrawal.

**Trigger/impact:** Once a tournament is visibly full, normal applicants can never join its waitlist. Only a race where the initial count still had capacity can reach the intended waitlist branch. Automatic promotion therefore has few/no eligible waiting users.

**Executed:** Full 8/8 fixture returned Tournament is full and made zero waitlist insert attempts.

**Fix:** Remove the early capacity rejection and atomically choose enrollment or waiting after identity/eligibility checks. Make withdrawn/promoted waitlist re-entry consistent with the unique(tournament,user) constraint.**

**F09 — P2: Double-abandoned recovery creates a terminal status advancement never accepts**

**Evidence:** [server/src/features/tournament-experience.ts:743](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournament-experience.ts:743) writes status forfeit for human/human rows stale >600 seconds and forfeits both participants. [server/src/main/tournament-advance.ts:1292](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/tournament-advance.ts:1292) counts every status other than completed/bye as pending; winner selection similarly reads only completed/bye at `:1314`. Repair/participant cleanup only selects ready/in_progress (`tournament-experience.ts:497`,`:609`), and the later dead-man path selects ready (`:1418`).

**Trigger/impact:** After a cron outage/restart or a long-stale runtime, this branch leaves a round blocked indefinitely. The intended empty-slot/bye propagation never occurs, unlike the separate ready-match dead-man branch which uses completed.

**Executed:** Recovery wrote forfeit and current isRoundComplete returned false. Source tracing confirms subsequent automatic repair scans exclude it.

**Fix:** Represent a double abandonment as the canonical resolved empty slot (completed/bye with explicit no-winner semantics), or consistently include forfeit in every terminal/advancement path. Test whole-bracket recovery after maintenance downtime.**

**F10 — P2: Tournament MMR reward claims are consumed before payout succeeds**

**Evidence:** [server/src/main/tournament-advance.ts:255](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/tournament-advance.ts:255) inserts the unique reward claim; payout occurs later at `:2301`. `awardMmrBonus` swallows failures at `:2355`. Future calls see the unique claim and skip. Default active rewards include100/50/25/10MMR ([server/src/features/tournaments.ts:1175](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournaments.ts:1175)); this is not the disabled legacy coin/badge feature. Completion also marks the event completed before placements/rewards (`tournament-advance.ts:2125`), while ordinary maintenance exits for non-in-progress events (`:1802`).

**Trigger/impact:** A temporary storage error after claim permanently removes a legitimate player's MMR prize, even if completion/reward distribution is replayed. A missing global_mmr storage row also silently consumes the claim without creating/applying a reward.

**Executed:** A 100 MMR reward claim committed, payout storage write failed; replay made no second payout attempt, leaving 1000 instead of 1100.

**Fix:** Store pending/applied reward effects and retry idempotently; atomically apply the bonus and record fulfillment against its unique key. Do not mark a claim fulfilled before the effect is durable. Scan unfinished completion effects for completed tournaments.**

**F11 — P2: Admin pause consumes the remaining readiness window**

**Evidence:** Pause updates only status/updated_at ([server/src/features/tournaments.ts:1970](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournaments.ts:1970)); resume similarly only changes status (`:2031`) then runs maintenance (`:2053`). No pause timestamp/duration or ready_at adjustment is made. No-show selection compares now to ready_at ([server/src/features/tournament-experience.ts:1067](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournament-experience.ts:1067)–`:1079`), while readiness RPCs are blocked during pause.

**Trigger/impact:** Pause an event 20 seconds into a 60-second readiness window for several minutes; on resume, the next sweep immediately forfeits/replaces the human, even though only 20 seconds of usable readiness time elapsed. Matches becoming ready during a pause are affected too.

**Static confirmed.**

**Fix:** Persist paused_at and shift applicable ready deadlines on resume, or store remaining readiness duration and restart it consistently. Existing active game timers may intentionally continue; distinguish those from disabled readiness.**

**F12 — P2: Paused tournaments allow changes that invalidate an existing bracket**

**Evidence:** [server/src/features/tournaments.ts:1304](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournaments.ts:1304) rejects editing only in_progress/completed; paused is editable. Format/category/status/seeding fields are updated at `:1333`–`:1346`,`:1402`,`:1446` with no existing-bracket guard or transformation. Maintenance branches on the current format ([server/src/main/tournament-advance.ts:1867](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/tournament-advance.ts:1867),`:1945`). Frontend enables edit for paused ([admin/src/pages/TournamentDetailPage.tsx:291](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/admin/src/pages/TournamentDetailPage.tsx:291)) and exposes format/status (`:1093`–`:1115`) and category (`:1154`).

**Trigger/impact:** In a double-elimination event, finish the winners bracket while losers rounds remain, pause, change format to single-elimination, resume. Single-elimination maintenance may crown the winners finalist without honoring the remaining losers bracket. Changing single→double does create some loser rows through maintenance, but previously eliminated participant statuses/loss accounting are not reconstituted. Setting status back to registration similarly bypasses lifecycle guarantees.

**Static confirmed; the full mixed-format bracket scenario was not executed.**

**Fix:** Freeze structural fields once any bracket is generated/started. Restrict paused edits to an explicit allowlist, and route status transitions exclusively through lifecycle operations. If format conversion is supported, implement a separately validated atomic migration with clear competitive rules.**

**F13 — P2: Valid 61–200s admin timers silently become60s in gameplay**

**Evidence:** Game settings validation accepts5..200s ([server/src/main/game-settings.ts:418](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/game-settings.ts:418)), tournament settings accept5000..200000ms ([server/src/features/tournaments.ts:1309](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/tournaments.ts:1309)), and UI explicitly exposes max200 ([admin/src/pages/TournamentsPage.tsx:769](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/admin/src/pages/TournamentsPage.tsx:769), `TournamentDetailPage.tsx:1346`, `GameSettingsPage.tsx:775`). Runtime hard cap is 60000ms ([server/src/main/match-handlers.ts:36](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:36)) and is applied to global/tournament settings (`:157`,`:200`).

**Executed:** matchInit with a valid 90000ms configuration returned 60000ms.

**Fix:** Use a shared supported timer range and preserve the accepted configured value, or reject unsupported values consistently in UI/API rather than silently shortening gameplay.**

**F14 — P2: Configured large question counts are truncated by a fixed200-row cache**

**Evidence:** Config permits up to 1000 questions ([server/src/main/game-settings.ts:386](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/game-settings.ts:386)); default vocabulary cap is 300 ([server/src/main/config.ts:56](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/config.ts:56)). `refreshQuestionCache` always reads LIMIT 200 ([server/src/main/match-helpers.ts:386](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:386)). Requests above 200 keep refreshing because cache length < requested (`:657`) but can never satisfy the request. Join silently shrinks the session to selected length ([server/src/main/match-handlers.ts:763](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:763)). Tournament explicit pools separately truncate at 500 (`:232`).

**Trigger/impact:** A configured 300-question vocabulary session with thousands of active real questions still runs at most 200, and forces needless refreshes for every such start. It contradicts accepted configuration and advertised question counts.

**Static confirmed.**

**Fix:** Size/paginate cache loading against requested count plus exclusions, or align allowed configuration with an intentional documented cap. Do not silently classify cache truncation as question-bank scarcity.**

**F15 — P3: Progression admin reconcile accepts limits the service rejects after claiming the job**

**Evidence:** [server/src/main/progression/admin.ts:172](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/progression/admin.ts:172) accepts limit 1..100, claims the durable reconcile request at `:173`, then calls service at `:175`; [server/src/main/progression/service.ts:121](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/progression/service.ts:121) rejects limit >50. The finish request is never called.

**Trigger/impact:** An authorized limit 51..100 request throws INVALID_LIMIT after leaving a running request claim; retries cannot complete the advertised operation and may show running until its lease expires.

**Static confirmed.**

**Fix:** Validate the exact downstream range before durable claim (or make both accept the same range), and finalize failed admin jobs with a recoverable failure state.**

**F16 — P1 — Manual Reconnect treats stale match identity as a live socket membership**

Evidence: VM verified plus disconnect-path source trace.

Locations:
- `client/src/stores/gameStore.ts:1516-1531` returns early solely because `getCurrentMatchId()` equals the target; it does not require connected state/socket, clears `lastDisconnectAt`, and only requests time sync.
- `client/src/shared/lib/nakama.ts:859-915` retains `currentMatchId` when connect attempts fail; clearing it at 889 happens only after successful socket connect followed by failed rejoin.
- `client/src/overlays/GameOverlays.tsx:32-35` and `55` disable Reconnect when `lastDisconnectAt` is cleared.

Trigger: lose the socket during a match; let automatic reconnect attempts fail (or press Reconnect while retrying), restore network within the 60-second grace window, press Reconnect.

Result/impact: no connect or join is attempted, connection remains disconnected, and the button becomes unavailable for subsequent attempts. A recoverable game can become a forfeit.

Repro: real manualReconnect action with disconnected state, retained current match, and disconnect timestamp 31 seconds ago resulted in `connect=0, join=0, timeSync=1, lastDisconnectAt=null, connection=disconnected`.

Recommendation: require healthy connection and valid membership for the shortcut; clear disconnect timestamp only after successful connection/rejoin, and invalidate old socket membership when disposal/reconnect fails.

**F17 — P1 — Reload recovery expires one minute after joining, regardless of actual downtime**

Evidence: VM verified and all persistence call sites inspected.

Locations:
- `client/src/stores/gameStore.ts:32-35` ties resume TTL to the 60-second disconnect grace.
- `client/src/stores/gameStore.ts:157-159` deletes stored match when `Date.now() - savedAt > TTL`.
- `client/src/stores/gameStore.ts:190-199` stamps savedAt at save time; saves only occur on join/rejoin at 992,1053,1105,1443,1577,1669,1733,1780, not during ongoing play.
- Bot fallback `client/src/stores/gameStore.ts:861-863` does not call saveStoredMatch at all.

Trigger: play an ordinary game for >60 seconds, then refresh/reopen immediately; for bot fallback, refresh at any age.

Result/impact: the resume record is deleted before recovery UI can use it even though server disconnect grace just began. Ordinary non-tournament games have no server discovery fallback, so the player loses rejoin access and may forfeit. Bot fallback has no reload record from the start.

Repro: import actual game store with a valid match record saved 61 seconds ago; record is removed from storage and loadStoredMatch returns null. The bot-fallback repro also proves storage remains null after a successful join.

Recommendation: separate match-record validity from disconnect time, refresh last-active metadata during play or use server active-match validation, start grace at actual disconnection, and persist every join path (including bot fallback).

**F18 — P2 — Web/restored clients queue at 1000 MMR; new Telegram clients keep login-time rating**

Evidence: static cross-contract; shared with backend audit (avoid double-counting).

Locations:
- `client/src/stores/gameStore.ts:726-741`: rating initializes to 1000 and only uses `nakama.getAuthResponse()?.profile.mmr`, unless the optional specific-subcategory RPC runs.
- `client/src/shared/lib/nakama.ts:474,513,579,609`: authResponse is private Telegram-login state, assigned only by the two Telegram authentication methods; web login/session restoration/profile refresh do not populate/update it.
- `server/src/main/matchmaker.ts:27-36`: before-add canonicalizes only account ID; numeric MMR and client query are retained.
- `server/src/main/matchmaker.ts:315-325`: mismatched supplied/stored MMR merely logs after players have already been paired.

Trigger: an experienced web/restored account uses default/all-in-category search, or a long-lived Telegram session gains/loses rating and searches again.

Result/impact: ordinary users enter the wrong rating band, causing persistent unfair pairings.

Recommendation: reconstruct numeric rating and range query server-side from canonical account/category rating; client should use current profile state for displayed estimates rather than the cached login response.

**F19 — P2 — Cancelling search during bot creation is ignored by a late response**

Evidence: VM verified.

Locations:
- `client/src/stores/gameStore.ts:830-842`: after the 60-second fallback timer, phase remains searching while cancelMatchmaking/startBotMatch await.
- `client/src/stores/gameStore.ts:843-862`: late response unconditionally switches to matched and joins; no attempt/session generation or cancellation check.
- `client/src/stores/gameStore.ts:1006-1035`: cancellation is permitted in that searching phase and reports idle/leftIntentionally.

Trigger: wait for bot fallback, click Cancel while its startBotMatch RPC is in flight, then let that RPC resolve.

Result/impact: UI returns home then unexpectedly joins the game it just cancelled. Starting another task/search or changing account during the RPC can be overwritten by old work.

Repro: invoke the real 60-second timer callback, pause startBotMatch promise, cancelSearching (assert idle), resolve RPC; observed `joinMatch('cancelled-bot-match')`, phase matched and leftIntentionally reset.

Recommendation: generation IDs for each search/session, invalidate on cancellation/new search/logout, and recheck after every await before committing. Explicitly abandon an already-created runtime if cancellation wins.

**F20 — P2 — Friends state survives logout and an old account response can overwrite the next account**

Evidence: VM verified.

Locations:
- `client/src/stores/friendsStore.ts:157-191`: asynchronous fetchFriends writes results without captured owner ID/request generation.
- `client/src/stores/friendsStore.ts:1000-1029`: cleanup clears challenge timers only, leaving friends, incoming/outgoing requests, blocked lists, activity/search.
- `client/src/App.tsx:151-172`: account/profile change cleanup calls that function; depends on the full user object.

Trigger: account A has private social state or a pending friends RPC, logs out, account B logs in in the same application instance.

Result/impact: A's requests/blocked lists can remain visible; a delayed A result can overwrite B's correctly loaded friends, including presence follow changes. Profile refresh also tears down challenge state unnecessarily because the effect uses the whole user object.

Repro: seed A requests and friends, start deferred A fetch, cleanup, load B friends, resolve A fetch; A's request remains and final friends belongs to A.

Recommendation: an owner-ID lifecycle with reset/epoch across all social fetches and mutations, clear private lists on logout/owner change, reject prior-owner results, and use stable userId rather than whole user object for presence lifecycle.


**F21 — P2 — Admin query cache reuses personal preferences across admin accounts**

Evidence: VM verified using real installed TanStack QueryClient.

Locations:
- `admin/src/stores/authStore.ts:226-231` clears only `['admin','progression']` on session/account changes.
- `admin/src/domains/preferences/api.ts:9,45-49` uses an account-independent `['admin','preferences']` key.
- `admin/src/lib/queryClient.ts:6-9` sets 30-second freshness and 5-minute retention, no focus refresh.
- Header logout calls auth logout in place; no page reload clears this singleton cache.

Trigger: admin A loads personal saved views, logs out, admin B logs in in the same tab, opens a view using preferences before staleTime.

Result/impact: B sees A's personal saved-view data without making B's preferences RPC. Other unscoped admin caches can also retain stale account-specific data; progression has a specific reset, reports use scoped keys, but most domains do not.

Repro: load actual admin auth store with real QueryClient, prime A preferences and progression, logout/login B, fetch preferences. Returned A's private saved view with `fresh RPC=false`; progression was cleared.

Recommendation: cancel/remove all admin cache on identity/session transition, scope personal keys by account identity, and prevent late mutation responses from populating a new account's cache.

**F22 — P2 — Partial Home draft publishing duplicates created banners when retried**

Evidence: source-extracted handler VM repro; backend insert contract checked.

Locations:
- `admin/src/pages/HomeControlPage.tsx:184-195` performs sequential creates and discards each response (new draft banners retain null IDs).
- `admin/src/pages/HomeControlPage.tsx:224-233` invalidates/refreshes only after all operations succeed; catch merely displays error.
- [server/src/main/home-page.ts:216](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/home-page.ts:216) unconditionally INSERTs each create request and returns the new ID, without a draft-operation idempotency token.

Trigger: publish a draft with at least two new banners; first succeeds, second fails/transiently times out; click Publish again.

Result/impact: the first banner is created twice. Similar partial edits/deletes can leave live homepage state inconsistent with the draft and the simple failure message.

Repro: `/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/docs/audits/2026-09-19/home-publish-repro.cjs` extracts the exact current handlePublishDraft function, transpiles it, runs with two new banner fixtures and a failing second RPC, retries. Committed titles: `["First","First","Second"]`; no invalidation occurred after the partial first attempt.

Recommendation: atomic/versioned server-side draft publishing is preferred. Otherwise persist returned IDs and successful-operation progress, use idempotency keys and reconcile the server snapshot on partial failure before allowing retry; explain partial progress in UI.

**F23 — P2: A notification campaign permanently skips a recipient after a transient write failure**

Evidence: isolated execution of the current `dispatchNotificationCampaigns` function.

[server/src/features/notification-campaigns.ts:264](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/notification-campaigns.ts:264) inserts the inbox notification. Its catch at `:281` only increments an error count. The dispatch loop advances `lastProcessedUserId` even on that failure (`:673`) and can mark the campaign completed (`:676`–`:697`). The next sweep selects only pending/in-progress campaigns.

Trigger: a recipient's notification insert temporarily fails, then the dispatcher successfully saves its cursor. In the reproduction, the campaign ended as completed with one error, no notification, and one insert attempt across two sweeps. Restoring the database did not make it retry that recipient. Telegram sends can have a similar lost-delivery boundary, but the executed proof specifically covers the inbox write.

Fix: persist recipient delivery state with pending/failed/applied outcomes and retry failures independently. Advance the durable cursor only after the recipient has either a committed delivery or a durable retry record. Keep deduplication tied to the campaign and recipient.

**F24 — P2: Legacy migration replay fails after a valid sticker message exists**

Evidence: real PostgreSQL reproduction using current migrations and a real saved sticker fixture.

[docker/docker-compose.prod.yml:68](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/docker/docker-compose.prod.yml:68) and [server/scripts/migrate.sh:18](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/scripts/migrate.sh:18) loop over every historical SQL file without recording which migrations were applied. Migration [server/migrations/056_direct_chat_message_actions.sql:15](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/migrations/056_direct_chat_message_actions.sql:15) reinstalls a text-only body constraint. Later migration [server/migrations/059_direct_chat_expressions.sql:37](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/migrations/059_direct_chat_expressions.sql:37) permits sticker messages whose body is empty.

Trigger: apply the chat migrations, save a sticker, then replay the historical migration sequence with either legacy runner. Reapplying 056 fails with PostgreSQL `23514` on `direct_messages_body_check`. The runner stops before reaching 059. Earlier files/statements may already have changed the database; the whole sequence is not one transaction.

Impact: these deployment/migration helpers cannot reliably run against a populated current database. This is a defect in the retained helper path, not evidence that the current production release is using that path or is presently down. The handoff already warns against historical replay.

Fix: track applied migrations and checksums, execute only pending migrations, test upgrades from populated snapshots, and keep migration 051's concurrent index outside a transaction. Retire or make the unsafe legacy entry points refuse replay against an existing schema. Do not replay this reproduction against real data.

**F25 — P2: Stars ignores valid environment-only bot configuration**

Evidence: current invoice RPC executed with a synthetic configured environment token and no database token; no Telegram request was made.

[server/src/features/telegram-stars.ts:6](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/telegram-stars.ts:6) reads the bot token only from `game_config`. It does not fall back to the environment-backed token used by [server/src/main.ts:187](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main.ts:187) and [server/src/telegram-bot.ts:105](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/telegram-bot.ts:105). Invoice creation (`telegram-stars.ts:252`) and confirmation (`:369`) use this separate reader.

Trigger: configure the bot through the supported environment deployment path and leave `game_config.telegram_bot_token` unset. Login/notifications may be configured while Stars invoice creation fails as unconfigured. It also creates a pending donation before reporting the failure.

Fix: share the existing configuration reader across the integration, validate configuration before inserting a pending invoice, and distinguish provider failure from missing configuration.

Scope: payment code is present, but the Donate screen has no normal navigation entry and the admin Donations page is not registered. This is a module-readiness defect, not an observed incident in an exposed checkout.

**F26 — P2: Stars payment confirmation never searches a later transaction page**

Evidence: current confirmation RPC executed with 100 unrelated transactions on the first page and a matching paid invoice on the next page. It requested only offset 0 and returned “No matching verified transaction found”.

[server/src/features/telegram-stars.ts:165](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/telegram-stars.ts:165) always requests `{offset: 0, limit: 100}`. The scan ends at `:224` without another page request, and there is no durable payment event consumer in the reviewed repository. A legitimate matching transaction outside that page cannot be confirmed through this RPC, regardless of retries. The provider exposes offset/limit pagination in its [official getStarTransactions contract](https://core.telegram.org/bots/api#getstartransactions).

Fix: process payment events durably and reconcile unapplied invoices using bounded pagination and their creation-time window. Test delayed confirmation after more than 100 other transactions. This is also an optional-module defect; no real payment was attempted.

**Additional runtime-dependent finding — UTF-8 option decoding**

[server/src/main/match-helpers.ts:397](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-helpers.ts:397), [server/src/main/match-handlers.ts:256](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/main/match-handlers.ts:256) and [server/src/features/helpers.ts:117](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/helpers.ts:117) build JSON strings from individual numeric bytes using `String.fromCharCode`. An executed UTF-8 fixture containing Uzbek punctuation, Cyrillic and an emoji produced corrupted text. The byte-array branch is incorrect, but this session did not observe the actual Nakama JSONB return representation. It is therefore separate from the 26 confirmed workflow defects: verify the runtime representation and use a proper UTF-8 decoder before claiming deployed question text is affected.

**Known incomplete capabilities and remaining coverage limits**

- Seasons are not operational from creation through populated standings and final rewards. Creation omits activation ([server/src/features/seasons.ts:234](/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace/server/src/features/seasons.ts:234)); the schema defaults inactive and the current-season read requires active. No ranked-match updater of `season_rankings` was found. The September 14 handoff explicitly defers the complete season lifecycle, so this is a documented product limitation rather than a newly broken finished feature.
- AI question generation is present but documented disabled. Its full external-provider, review and publication journey was not exercised. This report does not approve activation.
- Donations lack a complete exposed player/admin journey; non-Stars donation creation is a manual-confirmation stub. Currency aggregation also deserves review before that module is enabled: existing totals sum `amount_cents` across currencies, including XTR. That broader money-display scenario was not separately reproduced or included in the defect count.
- Topic discovery, following, profile editing/media, chat replies/edits/deletions, personal chat organization, reactions/stickers and moderation reports have meaningful current automated coverage. No additional failure was confirmed in the reviewed paths beyond the findings above. This does not imply every possible interaction was exhausted.
- Real two-client Nakama play, runtime process crashes, packet loss, production cron behavior, PostgreSQL 15 deployment behavior, real Telegram iOS/Android, screen-reader testing and production-scale load remain unverified. Browser fixtures are not a real-device pilot or multiplayer integration test.
- Content accuracy across the full question bank was not revalidated. The handoff defers question-bank rebuilding; audit fixtures used synthetic data and preserved current content.
- A suspected incorrect persisted tournament registration count was disproved with the actual counter triggers: the final stored count was correct. It is not included as a defect.

**Functional coverage map**

| Area | What was traced | Important result / remaining limit |
| --- | --- | --- |
| Ranked, practice, bots, scoring | Init/join/leave, answer timing, surrender, finish, MMR, question selection and recent history | F04–F07, F13–F14, F18; actual multi-client timing still needs live Nakama |
| Match UI and recovery | Search/fallback/cancel, socket callbacks, reload, reconnect, results, review, audio/motion | F16–F19; normal fixture presentation passes |
| Tournaments | Registration/waitlist, single/double elimination, series, byes, readiness, bots, pause/resume, recovery, placements/rewards, admin edits | F01–F03, F08–F12; no live full-stack tournament performed |
| Progression | Capture, ledger, caps, receipt/retry, correction, achievements/equipment/public UI, admin publication/reconcile | 25 SQL tests and relevant browser fixtures pass; F15 remains |
| Friends/follows/chat | Requests, presence, challenges, switching accounts, direct-message pagination/read state, mutations, organization, expressions | F20; additional SQL suite covers real relational behavior |
| Profiles/discovery/history/reports | Identity overrides/images, public display, topics/home/rankings, archives and moderation projections | Baseline/SQL/browser fixtures pass in tested areas; no fresh production-data audit |
| Admin | Navigation/contracts, questions/categories, settings, users, tournaments, saved views, Home drafts, progression | F12–F15, F21–F22; not every form exercised against a live backend |
| Notifications | Inbox cursor/read state, preferences, campaign batch delivery and failure handling | F23; external delivery not attempted |
| Payments | Donation/Stars source and isolated invoice/confirmation paths | F25–F26; optional module and incomplete navigation |
| Build/migrations/operations | Package/CI entry points, runtime bundle, migration runners and populated chat upgrade behavior | F24; current production services not inspected or changed |

**Recommended implementation sequence**

1. Fix tournament liveness and forced-winner identity first (F01, F02). Add full series tests for active matches longer than 45 seconds and surrender/disconnect against bots.
2. Make match completion, per-player rating effects, tournament participant accounting and rewards durable and replayable (F03–F06, F10). Inject failure after each commit boundary and verify restart/retry reaches the same final state exactly once.
3. Repair client reconnect/resume/search ownership (F16–F20) and use canonical current rating for matchmaking (F18). Exercise refresh after several minutes, failed auto-reconnect, cancellation during RPC and switching accounts while work is pending.
4. Finish tournament waitlist/abandonment/pause/edit consistency (F08, F09, F11, F12), then align timer/count limits and recent-question reuse (F07, F13–F15).
5. Correct admin publish/cache behavior, campaign retry and migration tracking (F21–F24). Keep the dormant payments and unfinished season/AI journeys outside any claim of completed production functionality until their own full journeys pass.
6. After fixes, repeat the targeted reproductions as regression tests and run an isolated real Nakama/player/admin rehearsal, followed by a real-device pilot. Passing today's happy-path suites alone is insufficient evidence for the corrected failure paths.

**Retained evidence and reproduction notes**

The [companion folder and command record](audits/2026-09-19/COMMANDS.md) contain portable functional reproduction scripts and results. They assert the current failure behavior, so a successful run means the defect was reproduced; they are not yet permanent passing-condition regression tests. Backend scripts require the current `server/build` output. Frontend scripts transpile source using installed dependencies and replace networking with fixtures. SQL reproduction requires an explicitly isolated local database as documented beside it.

All concrete fixes above are recommendations from this audit. No application fixes were implemented in this audit-only request.
