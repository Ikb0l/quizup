# Tournament journey

Latest production correction: [atomic tournament start hotfix](PRODUCTION-START-FIX-2026-09-06.md). This fixes unsafe pooled SQL transactions discovered after deployment and supersedes the earlier start transaction assumptions.

Delivery: 2026-09-06. The tournament list, detail, rounds, participants and readiness UI replace their old screen compositions. These screens use the supplied references’ coral chrome, dark identity stages, white content and circular player portraits. The reference collection contains no direct tournament screen, so the tournament layouts follow the existing competition requirements. The trophy is the project's existing original `/art/championship-trophy.webp`; no stock player identities or invented live statistics are used.

## Navigation and behavior

- `#/tournaments?view=now|browse|results&status=…` retains the chosen list and status filter.
- `#/tournaments/:id?tab=overview|brackets|participants&round=winners%3A2` retains the event, detail tab and chosen round through reload and browser history. Lists restore their scroll position.
- Registration and withdrawal use the existing RPCs, current eligibility, actual participant counts and registration dates. Withdrawal keeps its confirmation open when the mutation fails. Duplicate actions are guarded synchronously.
- The event’s primary action follows actual participant and match state. Human pairings open readiness; bot pairings start through the server; running matches can be rejoined. Paused events prevent new starts while existing running matches can be rejoined.
- The round browser supports winners and losers brackets, grand finals and reset matches, byes, match scores and best-of series. Inactive participants cannot use stale ready rows to start a match. Spectating follows the event permission and actual runtime availability.
- Players can be searched; human profiles open from the participant list. Completed events show actual champion and final placements. Only configured rewards are shown, including ordinal, top-N and participation keys.
- Readiness has a single guarded join path. Confirm and cancel requests serialize; stale notifications and responses cannot replace a newer dialog. Polling recovers server readiness, runtime IDs, pauses and ended matches. The former client countdown and local 60-second deadline are removed; the server owns timing and progression.
- A failed cancellation remains retryable. An explicitly labelled local dismissal does not claim to cancel server readiness. Paused events now accept readiness cancellation and recovery of an existing runtime, while new games remain blocked.
- Tournament match identity travels with the saved match metadata through direct, ready and resume joins. Results return to the tournament, retain answer review and suppress ordinary rematch/auto-queue actions. Normal ranked and practice results keep their existing behavior.

## Motion and accessibility

Native CSS handles the trophy/event entrance, round-panel transitions, player entrances, score/status changes and readiness feedback. Stable keys prevent background refreshes from replaying entire screens. Motion respects both `prefers-reduced-motion` and the application setting. No additional animation dependency was installed.

Tabs support arrow keys, Home and End; dialogs trap and restore focus; controls retain visible focus and text labels. UTF-8 English and Uzbek copy is included. Dates use a numeric month fallback when the browser's Uzbek locale data is incomplete.

## Verification evidence

- List: English/Uzbek at 320, 390, 768 and 1280px; no horizontal overflow or axe WCAG A/AA violations. `logs/tournament-list-smoke-{en,uz}-{320,390,1280}.png`.
- Detail: 11 controlled event states at those four widths and both languages, with overview/brackets/players coverage. No horizontal overflow or axe A/AA violations. `logs/tournament-detail-qa.log` records the layout matrix; the first interaction run used an incorrectly cased expected label, corrected in the separate interaction run.
- Detail interaction and Lighthouse: `logs/tournament-detail-interactions.log`; player search, empty search, clearing, reload, background tab retention, keyboard tabs and grand-final selection. Lighthouse accessibility 100 for Overview, Brackets and Players.
- Navigation: `logs/tournament-navigation-qa.log`; event/players/reload/back/forward preserves list view and filters. Selected-round reload additionally checked in the detail agent's compact bracket pass.
- Readiness: `logs/tournament-ready-browser-qa.log`; responsive EN/UZ, axe, focus trap/return, cancellation failure, explicit retry and reduced motion. Lighthouse accessibility 100 in `logs/tournament-ready-lighthouse.json`.
- Tournament result handoff: `logs/tournament-results-qa.log`; real result-handler metadata, review, suppression of ordinary auto-queue, return-to-event navigation and unchanged ordinary ranked actions.
- Final bracket density/motion: `logs/tournament-layout-final.log`; EN/UZ at all four widths, round reload persistence, native entrance events and zero animations under either reduced-motion setting.
- Durable client regressions: `npm --prefix client run test:tournaments` runs 14 async store cases and five socket connection lifecycle cases.

The `logs/` screenshots and scenarios are local QA artifacts, not production data or assets. Controlled examples are used for visual/error-state coverage; the live two-account run is recorded separately.

## Scope boundary

Existing admin ownership of tournament schedules, formats, seeding, best-of rules, question counts, timers, rewards and bot policy is preserved. This pass does not add chat, social following, community posts, cash payouts or new tournament formats.

## Backend correction found during live verification

A tournament with `botPolicy.enabled`, `fillOnStart` and `replaceMissingBeforeMatch` saved as `false` still filled its bracket with bots. The SQL row was correct. Nakama returned JSONB as a byte array, but the bot-policy parser returned any object before reaching its array decoder. Moving array decoding ahead of the object branch restores per-event overrides. The regression fails before the fix and passes afterward for object, string and JSONB-byte representations. The server build and 19 targeted bot/fill/reward/ready cases passed; the live RPC now matches the saved policy. The local Nakama container was restarted and its healthcheck passed.

## Live two-account verification

`logs/tournament-live.log` records a real locally created, admin-configured tournament: both accounts registered, one withdrew and re-registered, disabled bot fill was respected, the server advanced byes, admin pause/resume changed the available action, readiness could be cancelled/reconfirmed, both users joined the same runtime, three questions used the configured 15-second limit, results retained the tournament identity, and the visible return action opened the completed event and placements. No browser runtime errors occurred. The test event was removed in cleanup.

Reload recovery also passed through the real UI (`logs/tournament-live-reconnect.log`): a saved match produces one recovery prompt, the visible Rejoin action returns to the same runtime, tournament metadata survives reload, three questions honor a separately configured 30-second limit, and the visible result action returns to the completed event. The initial reload probe exposed duplicate saved/server recovery prompts; recovery now has one owner. `logs/tournament-recovery-dialogs-qa.log` verifies dismissal across remounts, focused keyboard actions, accessibility and failed-rejoin retry.

Final client production build, scoped ESLint and `git diff --check` passed. Temporary local test events were deleted; only notifications/campaigns belonging to those deleted QA events were removed by `logs/tournament-cleanup.sql`. Existing tournaments and user notifications were retained.

## Admin start and 128-player audit

The reported admin-start problem was reproduced against local Nakama with a temporary 128-slot event. When registration closed before the scheduled start, status synchronization changed `registration` to `upcoming`; the manual start RPC then rejected it. The open admin list retained stale `registration` data, and a reload removed Start entirely. The local database contains no historical 128-player event to identify the user's exact earlier failure.

Explicit super-admin starts now accept both pre-start statuses. Both admin pages offer **Start now** and explain that it closes registration and begins immediately. Scheduled automatic starts, entrant checks, bot configuration, and permission checks remain in effect. A repeated request for an event already running acknowledges its current state without generating another bracket. The admin contract retains that acknowledgement for accurate feedback.

The list and detail refresh every 15 seconds while visible, refresh on focus, and offer manual Refresh. Start reconciles server state after success or failure and never retries automatically. Duplicate starts and competing mutations are disabled while a start is pending; a detail refresh error retains the last received data with a visible warning.

A separate double-elimination recovery defect was reproduced: GF1 could finish while the advancement lock was busy, leaving its required reset uncreated. Maintenance previously crowned the winner at that point. Recovery now reconstructs the required GF2 through the advancement lock, waits if it is still busy, preserves existing series progress, and completes only after the reset resolves.

Verification:

- `logs/tournament-admin-start-before.log` captures the original live start/status failure. `logs/tournament-admin-start-after.log` verifies the fixed visible list action, all 127 single-elimination match rows, advancement through byes with two human entrants, idempotent retry, and external pause/resume reflected on both admin pages without reload.
- `logs/tournament-admin-start-full128.log` verifies the visible detail-page start with a full 128-entry double-elimination event: two real local accounts plus 126 configured bots, 254 persisted match rows, playable matches, idempotent retry and live pause/resume status. Both local test events were removed afterward. This verifies bot-filled capacity and admin startup, not 128 simultaneous human sessions.
- `server/tests/tournament/tournament-admin-start.test.js` covers 128 registered entrants in both formats, the closed-registration transition, unchanged schedule dates, duplicate starts, permissions, invalid states and minimum entrants. The full server tournament suite passes 94 tests in `logs/tournament-server-final.log`.
- `admin/src/domains/tournaments/api.test.tsx` passes seven regressions for polling, focus, successful/failed starts, retry prevention, missing IDs and response parsing. Evidence: `logs/tournament-admin-api-tests-green.log`.
- `logs/tournament-reset-before.log` records the failing reset regression; `logs/tournament-reset-focused-tests.log` verifies recovery, no duplicate GF2, preserved partial BO3 score, completion after GF2 and reset-disabled/undefeated-winner boundaries.
- `logs/tournament-128-ui-report.json` covers 24 combinations of format, EN/UZ and 320/390/768/1280px, with 96 tab/final layout and axe checks. All 128 players are searchable; round navigation, final/reset labels and selected-round persistence pass with 127/254/255 match fixtures.

The existing 128-player BO5 simulation completes 255 series sequentially, with three-game sweeps. This and the UI fixtures are not a test of 128 simultaneous human clients, real network contention or five-game series.

Final server/admin production builds, targeted admin ESLint and `git diff --check` passed. The local Nakama runtime was restarted with the fixes and passed its healthcheck. Cleanup removed only notification/campaign records belonging to the deleted QA events; the original completed event remains.

## Tournament lifecycle reliability

The next pass follows real games through contested series, pause/reconnect, completion and rewards. It does not introduce new competition formats or social features.

Corrections found and reproduced:

- Socket restoration and the Rejoin action could both open a connection, disposing each other's socket. Connections now share the pending handshake for the same session and reuse a healthy connection. Cancelled or superseded handshakes cannot change the newer session's connection state. Four of the five regression cases fail before the fix; `logs/nakama-connection-before.log` records the original behavior. All five pass afterward.
- The admin page said existing games could finish during pause, but its RPC refused to pause while any game was running. Pause now blocks new starts while existing games may finish. Those results are saved while progression waits; resume atomically validates the paused state and runs maintenance immediately.
- Recovery previously checked only the first single-elimination round and could complete an event without recovering its final winner. Maintenance now processes completed rounds and resolves the actual final winner. Paused partial series, semifinals, deciding finals and grand-final resets have regression coverage.
- Tournament rewards returned as Nakama JSONB bytes were not decoded before distribution. The existing decoder now handles that representation; object/string forms and repeat reconciliation remain covered.
- An expired no-show scan could forfeit someone after they became ready, started a game, changed opponents, or moved into a later series game. Claims now verify the original readiness window, series, assignments, flags and current event status. They share the match-start lock; runtime creation also revalidates under that lock and during its atomic claim. A ready bot without a user account no longer prevents an absent human from being processed.

Verification evidence:

- `logs/tournament-series-bo3.log`: visible readiness/results controls, three real runtimes, a 2–1 series, reload/rejoin during game two, and correct champion/runner-up.
- `logs/tournament-series-bo5.log`: five real runtimes, a 3–2 series, reload/rejoin and preserved tournament navigation.
- `logs/tournament-series-pause-before.log`: live admin pause rejected during an active game. `logs/tournament-series-pause-after.log`: pause during games two and five, rejoin while paused, retained scores, blocked next-game actions, immediate resume progression and correct completed standings.
- `logs/tournament-series-rewards-live.log`: real BO3 final saved during pause, followed by configured 11/5 MMR placement bonuses on resume. Repeated cron maintenance left those bonuses unchanged.
- `logs/tournament-noshow-live.log`: actual Nakama cron processed one absent human, both absent during a later BO5 game, and an absent human facing a ready bot without a user account. PostgreSQL timestamps ending in `.123456` survived the scan/claim roundtrip. Repeat cron preserved results, statistics, timestamps and reward counts. Bot replacement was disabled; double absence followed the existing higher-seed fallback. Only manifest-owned fixture accounts/events were created and removed.
- `logs/tournament-lifecycle-server-tests.log`: server production build and 151 passing tournament tests; 14 opt-in SQL cases are skipped in that default command. `TOURNAMENT_SQL_TESTS=1 node --test server/tests/tournament/tournament-noshow-sql.test.js` runs those 14 cases against PostgreSQL transaction-local tables, with evidence in `logs/tournament-noshow-postgres.log`.
- `logs/tournament-client-lifecycle-tests.log`: 19 passing client store/socket tests. Client production build and scoped ESLint passed in `logs/tournament-client-lifecycle-{build,lint}.log`.
- The expanded simulation plays contested BO3/BO5 through final resets, including a 128-player BO5 event, and checks standings, scores and repeat reward reconciliation. Production `endMatch` integration checks repeated and reentrant callbacks across three simulated runtimes; this is separate from network testing.
- `logs/tournament-load-2158cb-report.json` and `logs/tournament-load-128.log`: 128 authenticated automated WebSocket sessions, zero bots, and 64 concurrent opening games. All seven rounds completed (64/32/16/8/4/2/1), producing 127 unique game runtimes, 127 durable match-history rows and exactly one champion. Simultaneous start requests from both opponents resolved to the same runtime. Replaying all 254 answers produced no duplicate results. No RPC failures, disconnects or timeouts occurred. Local RPC p95: registration 403 ms, readiness 560 ms, start 337 ms, join 94 ms.

The reusable local harness is `node server/scripts/load-tournament-local.cjs --run --size 128`. It uses manifest-owned accounts, category, question and tournament fixtures, then removes them and their associated test records. Recovery cleanup is available with `--cleanup logs/<manifest>.json`. Both the eight-session smoke run and full run completed cleanup; the original completed tournament remains. The full run took 91 seconds including 62 seconds of category-cache warmup. It uses BO1, one-question synthetic games on local loopback; it validates concurrent protocol and lifecycle behavior, not 128 rendered browsers or sustained production capacity.

The local Nakama runtime is running the rebuilt fixes and passed its healthcheck. Final whitespace checks passed. Admin diagnostics and further presentation work follow this reliability pass.

## Admin diagnostics and progression checks

The tournament detail page now includes a server-backed diagnostics panel below its summary cards. It shows readiness, verified runtime availability, series scores, round context and explanations for expected waits versus delayed startup/progression. All bracket rows are included, with search, four filters and 12-row pagination. Snapshot time and scheduled progression checks are explicit; refresh failures retain the last received state with a warning and disable recovery until refreshed.

An authorized super-admin can request a tournament-scoped progression check using existing maintenance, with a confirmation, audit record, duplicate guard and shared busy state for competing controls. Paused and inactive events reject the action. Repeated requests preserve progression idempotency. The action does not reset runtimes or force human results; its response asks the admin to inspect the resulting snapshot rather than claiming every warning was repaired.

Live browser testing found and corrected two additional issues: the surrounding admin header overflowed at tablet width, and Nakama PostgreSQL timestamps were not parsed correctly by Goja. SQL now returns canonical UTC ISO values for all six diagnostic timestamps, preserving nulls and failing visibly if an unexpected nonnull value cannot be read.

Verification is recorded in `docs/plans/tournaments/ADMIN_DIAGNOSTICS.md`. The final server tournament run passes 185 tests, including 34 diagnostics/recovery cases; the 14 opt-in no-show SQL cases remain separately tested in the previous reliability pass. Fifteen admin API tests, server/admin builds, scoped ESLint and whitespace checks pass. `logs/tournament-diagnostics-browser.log` records real read-only snapshots, nonnull timestamps, scoped active/expired leases, complete 127-row counts, role/status guards, and visible confirmed/cancelled recovery with repeat checks. The panel passes axe and overflow checks at 320/768/1280px. The temporary controlled events and two fixture accounts were removed, the local cron was restored, and Nakama is healthy. These fixtures do not constitute another load-capacity test.

## Compact tournament discovery — September 6, 2026

The player list now opens Discover on a fresh `#/tournaments` visit, with My tournaments and Results beside it. Explicit `view=now` and `view=results` links remain supported. The duplicate title/hero banner is removed; the coral toolbar is the visible title above one white content surface.

Seven status pills are replaced by one labelled native Status select. Active events and all six individual statuses remain available, with the selected view/status preserved through reload, event details and browser Back. Empty states use a concise title and action. The live panel is omitted when no matches are available, while failed live reads still expose Retry. Registration, withdrawal confirmation, readiness, rejoin and spectating handlers are unchanged.

Verification: `logs/lobby-qa.log` covers EN/UZ at 320/390/768/1280px with no overflow, axe violations or browser runtime errors; every status, reload, detail/back, clearing an empty filter, explicit My tournaments links, keyboard tabs and live retry passed. Browser-only fixtures supplied event states without modifying server records. Client build, scoped ESLint, 19 existing tournament store/socket regressions and whitespace checks pass. Current screenshots are `logs/tournament-lobby-{en,uz}-{390,1280}.png`. This presentation pass requires no server restart or migration.

## Compact detail and own-match navigation — September 6, 2026

The event detail now has a compact white summary with actual status, entrants and start date; the dark trophy hero is removed. Registration/Resume and concise current-pairing context remain prominent above the tabs. Schedule, rewards and rules stay server/admin-driven. My match now selects the correct round and scrolls/focuses the actual pairing, including the player's latest resolved pairing after elimination. Find me filters the players list to the current participant. Round, tab and list entrances honor reduced motion.

TypeScript, scoped ESLint and CSS parsing pass. `logs/tournament-detail-polish-qa.log` records 25 layout/axe-AA checks across EN/UZ at 320/390/768/1280, including a completed 128-player grand-final reset. Same/different-round own-pairing jumps, URL reload, background refresh, Find me/clear and both motion settings passed. Store-boundary fixtures verify readiness, live/paused Resume with tournament identity, paused-ready blocking, spectator context, unavailable actions, deadlines, and Join/withdraw confirmation. These checks perform no real event mutation and are separate from previous full lifecycle/load tests.
