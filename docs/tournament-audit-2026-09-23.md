# Tournament audit — 23 September 2026

**Follow-up:** All 17 findings below have been implemented. See the [fix and verification report](tournament-fix-progress-2026-09-23.md) for current status. This document preserves the original investigation and pre-fix evidence.

**Original pre-implementation snapshot: 17 confirmed findings (6 P1, 8 P2, 3 P3), with 0 fixes implemented and 17 remaining at that time.**

This is an investigation and a repair backlog, not a claim that the tournament system is fully broken or that every possible defect has been found. Each finding below has a targeted executable demonstration. Some require a particular configuration, concurrency, device clock error, or legacy data; those conditions are stated explicitly. Existing happy-path tests passing does not cover these cases.

P1 means address first because results, rewards, or persisted tournament data can be wrong. P2 means a functional workflow is incomplete or misleading. P3 covers boundary cases and compatibility issues. These are engineering priorities, not production incident counts.

## What was traced

| Layer | Main files | Responsibilities inspected |
| --- | --- | --- |
| Player discovery | `client/src/components/TournamentsScreen.tsx`, `client/src/components/tournament/viewModels.ts` | Now/Browse/Results tabs, eligibility, capacity, filters, pagination, polling, current-action card |
| Player detail | `client/src/components/TournamentDetailScreen.tsx`, `client/src/components/tournament/detail/TournamentRounds.tsx` | Registration/withdrawal, rounds, participants, standings, play and spectator actions |
| Player state and notifications | `client/src/stores/tournamentStore.ts`, `client/src/stores/notificationStore.ts`, `client/src/overlays/TournamentReadyOverlay.tsx` | Optimistic membership, request ownership, readiness, cancellation, reconnect, notifications |
| Admin | `admin/src/pages/TournamentsPage.tsx`, `TournamentDetailPage.tsx`, `TournamentSetupPage.tsx`; `admin/src/domains/tournaments/` | Creation, edit restrictions, draft recovery, seed changes, manual results, participant moderation, lifecycle controls |
| Admin diagnostics/content | `admin/src/components/tournaments/`, `server/src/main/admin-readiness.ts`, `server/src/features/tournament-diagnostics.ts` | Preflight, question pool, best-of repair, progress snapshots and recovery |
| RPC contracts | `server/src/features/tournaments.ts`, `tournament-experience.ts`, `tournament-matches.ts`, `spectator.ts` | Player/admin boundaries, DTOs, waitlists, results, current action, spectator discovery |
| Tournament engine | `server/src/main/tournament-advance.ts`, `tournament-bots.ts`, `tournament-match-start.ts` | Draw generation, byes, double elimination, series, runtime claims, bot replacement, standings, payouts |
| Runtime and persistence | `server/src/main/match-handlers.ts`, `match-helpers.ts`, `mmr.ts`, `admin-mutation-audit.ts`; tournament migrations | Join admission, accepted results, rating receipts, per-statement audit, constraints, row locks, snapshots |
| Background processing | `server/src/features/helpers.ts`, `docker/tournament-cron.sh`, notification helpers | Scheduled registration/start, no-show handling, runtime recovery, finalization retry, notification dedupe |

The lifecycle is: configure and validate content → open registration/waitlist → freeze content and initialize bracket → ready check/runtime match → accept series result → advance bracket → commit placements → deliver/retry rewards. Pausing stops new games while an already-running game may finish. This distinction is intentional and should be retained when fixing pause behavior.

## Findings and repair guidance

### T01 — P1 — Tournament deletion can commit a partial deletion

**Where:** `server/src/features/tournaments.ts:1926`; `server/src/main/admin-mutation-audit.ts:3`; `server/migrations/003_features_schema.sql:623`.

The delete RPC executes three separate statements: delete matches, delete participants, delete tournament. The audit adapter makes each statement atomic individually; it does not create one transaction around the entire operation. A `match_history.tournament_id` foreign key can reject the final statement after the first two have committed.

**Reproduced:** In a disposable database cloned from the actual application schema, a completed event with a valid linked history row retained its tournament record but lost all its matches and participants after the third delete raised `23503`.

**Condition:** The local application database currently has **0 linked tournament history rows**, so this specific FK failure is not an observed local incident. The current history writer also does not populate the tournament linkage. The failure applies to valid linked/legacy/imported history and demonstrates the general non-atomic deletion boundary. Do not interpret this as evidence that existing local brackets were deleted.

**Fix direction:** Prefer archive semantics for played events, or make deletion a single database transaction with an explicit history-retention policy. Recheck lifecycle status while holding the event lock. The current precheck excludes only `in_progress`, allowing paused events with active runtimes to reach deletion too.

**Acceptance:** A blocked deletion preserves every row and its audit state; an allowed deletion completes in full. Cover linked history, paused runtime, retry, and concurrent start.

### T02 — P1 — Selecting a bot as the manual winner can award the human

**Where:** `admin/src/pages/TournamentDetailPage.tsx:883`; `server/src/features/tournament-matches.ts:188`; `server/src/main/tournament-advance.ts:412`.

The admin form converts any selected bot into `winnerId: null`. The RPC forwards only this user ID and scores, losing the selected participant/slot. The result engine interprets null as unresolved and chooses by score, then seed.

**Reproduced:** Select the bot in slot 2, leave the scores at the form's effective default 0–0, and give the human seed 1. The accepted result selects the human. With two bots, both choices collapse to the same null value.

**Fix direction:** Send a validated winner participant ID or slot through the form, contract, RPC, and acceptance boundary. The engine already supports an explicit `winnerSlot` for runtime reports.

**Acceptance:** Either bot can be chosen independently of scores; invalid winner identities fail without changing the result.

### T03 — P1 — Sparse manual seeds produce the wrong draw

**Where:** `server/src/features/tournaments.ts:1579`, `:1628`.

Bracket generation sorts entrants by their assigned seed, then indexes the compact array using `seed - 1`. Array position is not the assigned seed when gaps exist.

**Reproduced:** An eight-slot event with only seeds 1 and 8 places seed 8 in the seed-2 position. Both entrants get byes instead of meeting in the 1-vs-8 opening match.

**Condition:** An incompletely filled bracket with manual gaps, such as when fill-with-bots is disabled. A completely filled, consecutively seeded roster does not expose this case.

**Fix direction:** Build a seed-to-participant map, validate uniqueness/range, and address each planned bracket slot by its actual seed.

**Acceptance:** Test sparse seeds at several bracket sizes, mixed manual/automatic seeds, byes, and both elimination formats.

### T04 — P2 — Waitlisting is missing from the player workflow and can look like registration

**Where:** `client/src/components/tournament/viewModels.ts:102`; `client/src/stores/tournamentStore.ts:475`; `server/src/features/tournaments.ts:723`, `:890`, `:1017`.

The server supports successful waitlist responses, queue position, and withdrawal from the waitlist. The player UI disables registration when full and offers no waitlist action or position. If a capacity race returns `{success:true, waitlisted:true, position:1}`, the store ignores those fields, marks the player registered, adds the event to their registered list, and increments the displayed count.

**Reproduced:** A waitlisted response changes a full event from 8/8 to 9/8 and sets `isRegistered: true`. The subsequent refresh may correct membership, but the immediate success state is false and queue management remains unavailable.

**Fix direction:** Model registered, waiting, and not joined as separate states; preserve the RPC outcome; expose join/leave waitlist and position. Refresh promotion into actual registration.

**Acceptance:** Full event, last-slot race, repeat waitlist join, withdraw, promotion, and page reload all show the same membership state.

### T05 — P1 — Result accounting overwrites disqualification/forfeit status

**Where:** `server/src/features/tournaments.ts:2132`, `:2173` and the corresponding forfeit handler; `server/src/main/tournament-advance.ts:521`.

Moderation first sets `disqualified` or `forfeited`. For an in-progress match with a human opponent, it then reports a forced series loss. The accepted-result SQL writes `eliminated` over the loser's status in a terminal single-elimination loss.

**Reproduced:** Executing the actual result-acceptance SQL against the application schema changes a disqualified participant to `eliminated`.

**Impact:** Player/admin standings lose the disciplinary state, and later policy cannot reliably distinguish ordinary elimination from removal. The double-elimination path has different continuation rules and needs explicit coverage when fixing this.

**Fix direction:** Preserve terminal disciplinary status while recording the loss and bracket consequences separately. Use one explicit moderation outcome through result acceptance and progression.

**Acceptance:** DQ and forfeit remain distinguishable after ready/in-progress resolution, finalization, and retry in both formats.

### T06 — P1 — Disqualified entrants are assigned reward places and paid

**Where:** `server/migrations/071_tournament_reliability.sql:135`; `server/src/main/tournament-advance.ts:2038`.

Finalization ranks all participant rows, including disqualified ones. Reward distribution does not select or inspect participant status: it excludes bots/no-user rows and pays by the remaining human placement.

**Reproduced:** The real finalization function gives a disqualified entrant second place in a two-entrant fixture. The real payout dispatcher requests that entrant's second-place reward. A coin reward is used in the test to avoid changing real ratings; the same selection occurs before the MMR reward branch. This issue exists even if T05 is fixed and the DQ status is preserved.

**Fix direction:** Make reward eligibility explicit and exclude disqualified entrants before awarding podium/reward positions. Define forfeit participation rewards deliberately; do not accidentally conflate forfeiting with disqualification. Keep payout receipts idempotent.

**Acceptance:** A disqualified participant receives no tournament award, and eligible placements/rewards remain correct with bots, forfeits, and retries.

### T07 — P2 — Personal tournaments/results stop permanently at 20 events

**Where:** `server/src/features/tournaments.ts:1075`; `client/src/stores/tournamentStore.ts:427`; `client/src/components/TournamentsScreen.tsx:347`.

`get_my_tournaments` always uses `LIMIT 20`, ignores pagination payload, and returns no cursor/has-more information. The Results tab is built from this same list. Browse pagination does not repair this separate endpoint.

**Reproduced:** Requests for offsets 0 and 20 produce exactly the same SQL and parameters, both limited to 20. Older results become unreachable through the personal results list; enough active events can crowd results out entirely.

**Fix direction:** Add stable pagination and an explicit results filter to the personal endpoint and store. Keep active registrations and result history from competing for one fixed slice.

**Acceptance:** A player with more than 20 mixed-status events can reach every result without duplicates or omissions.

### T08 — P2 — Background refresh preserves removed and outdated tournament cards

**Where:** `client/src/stores/tournamentStore.ts:340`; `client/src/components/TournamentsScreen.tsx:316`.

Background refresh merges the latest first page with every old item absent from that page. It cannot distinguish later-page items from deleted items or items that no longer match the filter. Later pages are retained without refreshing their data.

**Reproduced:** Start with one registration event and refresh against an empty server result with `hasMore:false`. The old registration event remains displayed. Focus/12-second polling uses this same path.

**Fix direction:** Reconcile refreshed pages with known page membership and deletions, or refresh the loaded range atomically. Do not preserve missing first-page rows as presumed later-page rows.

**Acceptance:** Delete, cancel, change status/filter membership, and advance later-page events while the screen is open; cards and available actions converge to server state.

### T09 — P2 — Paused events still advertise play/ready actions

**Where:** `server/src/features/tournament-experience.ts:815`; `client/src/components/TournamentsScreen.tsx:426`.

The current-action API chooses the ready-match action before handling the tournament's paused state. A ready bot match becomes `play_match` despite `tournamentStatus: paused`. Starting a new match correctly rejects this action; the list card still invites it. Human readiness has the same ordering mismatch, although the overlay has additional safeguards.

**Reproduced:** A paused event with an active human and a ready bot opponent returns `play_match`.

**Fix direction:** Return a paused/view action for games that have not started. Preserve rejoining a runtime already playing, which the server deliberately permits during pause.

**Acceptance:** Home, tournament list, detail, and ready overlay agree across pause/resume and already-playing/new-game states.

### T10 — P2 — Notification dedupe suppresses readiness changes

**Where:** `server/src/features/tournament-experience.ts:1296`; `server/migrations/024_tournament_integrity_hardening.sql:385`; `client/src/stores/notificationStore.ts:329`.

The uniqueness key contains user, type, tournament, and match, but not readiness transition or series game. Once a ready-check notification exists, another without a runtime ID is discarded. Cancellation and later readiness use that same key. Only a ready-check carrying a runtime ID refreshes the existing row.

**Reproduced:** Sending ready → cancelled → ready for one match produces one realtime delivery; the cancelled and repeat-ready updates are suppressed. The client has a cancellation handler, but cannot react to an event it never receives. Polling may eventually correct some displayed state.

**Fix direction:** Separate the deduplication of a delivery retry from a new state transition. Include a state revision/game ordinal or update the durable readiness event and send the new state. Cover later games in a best-of series.

**Acceptance:** Repeated transmission of one transition is harmless; cancellation, re-ready, and the next game each reach the opponent once with current data.

### T11 — P2 — Bot replacement policy fails when the bracket is full

**Where:** `server/src/main/tournament-bots.ts:782`.

Replacing an inactive human creates a new bot participant row. The capacity guard counts every historical participant row, including the one being replaced. A normally full bracket therefore fails `participantCount + replacementSlotsNeeded <= bracketSize`.

**Reproduced:** With replacement enabled, eight participant rows in an eight-slot event, and one disqualified player in a ready match, reconciliation returns zero replacements and retains the old participant ID.

**Impact:** The advertised replacement policy cannot work in its common full-bracket case. Another forfeit/maintenance path may eventually advance play; that does not make the configured replacement occur.

**Fix direction:** Model occupied bracket slots separately from historical participant records. Choose a replacement design that preserves attribution, standings, rewards, and capacity constraints together.

**Acceptance:** A full event can replace an eligible missing/DQ slot without deleting its history or creating duplicate active occupants.

### T12 — P1 — Concurrent manual seed updates can duplicate a seed

**Where:** `server/src/features/tournaments.ts:2397`; participant indexes in the actual schema.

The handler relies on `UPDATE ... NOT EXISTS` for uniqueness. Two transactions updating different participant rows can both observe the target seed as free. There is no unique tournament/seed index and no shared tournament lock around these updates. The audit adapter serializes retries of the same operation, not two different seed operations.

**Reproduced:** Two real PostgreSQL transactions assign seed 3 to different entrants before either commits; both updates succeed and both rows retain seed 3 after commit.

**Fix direction:** Serialize seeding and start on the same event lock; validate status in the locked transaction. Add an appropriate seed uniqueness constraint with a deliberate strategy for swaps, shuffle, and bot replacement.

**Acceptance:** Conflicting concurrent assignments cannot both succeed; seed swaps and bracket initialization remain valid.

### T13 — P3 — Device clock error overrides open registration

**Where:** `client/src/components/tournament/viewModels.ts:95`.

The client independently evaluates registration timestamps using `Date.now()`. An eligible, server-open tournament loses its registration action if the device is ahead of the server past the closing time (or behind the opening time).

**Reproduced:** An otherwise joinable fixture becomes unjoinable after advancing only the client clock by two minutes across the close time.

**Fix direction:** Return authoritative registration availability/server time, or use a server-calibrated clock for this decision. Keep final enforcement on the server.

**Acceptance:** Reasonable clock skew affects countdown presentation without incorrectly hiding a server-authorized registration action.

### T14 — P3 — Legacy reward contracts disagree between display/edit and payout

**Where:** `server/src/features/tournaments.ts:222`, `:1432`; `server/src/main/tournament-advance.ts:2071`; `admin/src/pages/TournamentSetupPage.tsx:59`.

Read/create/update sanitization retains only `mmr_bonus`. Payout still processes stored coins and badges, and the original SQL default contains those fields. An event with such persisted rewards pays values the API hides. Editing and resubmitting its sanitized reward object removes those hidden fields.

**Reproduced:** A valid stored reward containing coins, badge, and MMR is returned as MMR only. The payout path still honors coin/badge fields independently.

**Condition:** Compatibility/legacy data. A read-only aggregate found **0 current local events with coin or badge reward fields**. This is not evidence of an existing local hidden payout.

**Fix direction:** If the product is MMR-only, explicitly migrate/version older reward definitions and align payout/defaults. Otherwise, preserve and expose all supported reward fields. An unrelated edit should not silently change promised rewards.

**Acceptance:** Stored configuration, player/admin presentation, update behavior, and payout agree for both old and new events.

### T15 — P2 — Undoing an admin edit leaves a stale draft that reappears

**Where:** `admin/src/pages/TournamentSetupPage.tsx:99`, `:173`.

The editor writes session recovery data while dirty, but does not remove it when all values are restored to the initial form. Reopening blindly restores the remaining draft.

**Reproduced in the rendered React form:** Change the name, change it back to the original, close, and reopen. The discarded intermediate name returns. This was exercised in jsdom, not inferred only from the effect.

**Fix direction:** Remove the backup when the form returns to its baseline, while preserving legitimate unsaved drafts and revision-conflict handling.

**Acceptance:** Edit/undo/reopen restores the original; edit/close/reopen restores the actual unsaved edit; save clears the draft.

### T16 — P2 — Changing spectator permission does not update an existing runtime

**Where:** `server/src/features/tournaments.ts:1293`; `server/src/main/tournament-match-start.ts:618`; `server/src/main/match-handlers.ts:522`.

Paused-event editing permits `allowSpectators`. A started runtime captured the old value in its state, and admission checks that cached value. The runtime ownership query checks event/match status but not the current spectator policy.

**Reproduced:** A live tournament runtime with the old `allowSpectators:true` accepts a new spectator even when the simulated current event policy is false. The admission path never tests that database field. The reverse change can leave a match advertised as watchable but refusing spectators.

**Condition:** An already-running game, a policy edit while paused, and access to its runtime ID. A new game receives the new setting. Spectator discovery may hide the event after disabling, which does not revoke admission to a known runtime.

**Fix direction:** Either make this setting explicitly immutable for existing games, or propagate/check policy changes during admission and define what happens to connected spectators.

**Acceptance:** Admin setting, discovery, direct join, and reconnect follow one documented effective-time rule.

### T17 — P3 — Creating a zero-maximum-rating event changes its range to 0–10000

**Where:** `server/src/features/tournaments.ts:1220`; `admin/src/pages/TournamentSetupPage.tsx:552`.

The editor allows zero and correctly retains zero on load. The create RPC uses `request.maxMmr || 10000`, treating the explicitly supplied zero as missing. Update does not use the same fallback.

**Reproduced:** Creating with `minMmr:0, maxMmr:0` passes 10000 as the stored upper limit.

**Fix direction:** Default only absent values and validate the numeric range consistently for create/update. If zero maximum is unsupported, reject it explicitly in both layers.

**Acceptance:** Submitted and persisted eligibility limits match at both boundaries, including zero.

## Suggested implementation order

1. **Persisted correctness — T01, T02, T05, T06.** Make destructive/moderation/result operations transactional and give winner identity and reward eligibility explicit contracts. Convert the defect demonstrations into tests of the intended behavior.
2. **Draw and replacement — T03, T12, T11.** Resolve seed uniqueness, slot identity, replacements, shuffle, and start under one concurrency model. Avoid adding a uniqueness index before accounting for replacement/swaps.
3. **Player state — T04, T07, T08, T09, T10.** Implement truthful membership outcomes, reachable history, page reconciliation, paused actions, and readiness event delivery together with UI coverage.
4. **Editor/settings boundaries — T15, T16, T13, T17.** Fix draft lifecycle and align server state, runtime state, and client time/validation.
5. **Reward compatibility — T14.** Settle and migrate the persisted reward contract before enabling legacy datasets or importing older tournament definitions.

For each fix, report IDs completed and IDs remaining. Do not count passing the current defect demonstrations as a fix: they intentionally assert today's faulty behavior.

## Verification and limits

Artifacts and rerun instructions: [audit evidence directory](audits/2026-09-23-tournaments/README.md).

| Check | Measured result |
| --- | --- |
| Server build from current source | Passed |
| Existing player tournament tests | 32 passed, 0 failed |
| Existing admin tournament setup/domain tests | 17 passed, 0 failed |
| Existing server tournament suite with SQL reliability enabled | 201 passed, 15 skipped, 0 failed (216 reported tests including nested tests) |
| Separate opt-in PostgreSQL atomic-start tests | 6 reported tests passed, 0 failed; this also exercised one of the suite's skipped groups |
| New runtime/store/API defect demonstrations | 13 passed, 0 failed |
| New PostgreSQL demonstrations against a schema-only clone | 4 defect cases plus 1 safety control passed; 6 reported tests including parent |
| New rendered admin draft demonstration | 1 passed, 0 failed |

The schema-only clone was taken from local PostgreSQL 15 and exercised in a separate temporary PostgreSQL 16 instance. It included the application's actual constraints, indexes, triggers, and stored functions; no application rows were copied. The source-level runtime tests use mocked Nakama I/O, and the admin reproduction uses jsdom. These are not a full two-device Nakama/Telegram end-to-end tournament or a production load test. The other opt-in SQL cases were not silently counted as passing.

A suspected withdrawal-after-start corruption was specifically rejected: with the actual composite FK/NOT NULL constraints, deleting an assigned participant fails and preserves the match and participant. No duplicate finding was filed for that suspicion. Existing atomic-start checks also confirmed rollback, single-winner concurrent initialization, stale-roster rejection, and a 128-entrant bracket.

No application implementation was changed during this audit, and no live tournament rows were mutated. Added files are audit documentation, reproducible fixtures, and test output. Build artifacts were regenerated for verification. Editorial question/content corrections are outside this audit.
