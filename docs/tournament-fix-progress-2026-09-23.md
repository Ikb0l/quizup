# Tournament fixes — 23 September 2026

**17 of 17 audited findings fixed and verified. Two additional bot-processing defects found during integration are also fixed. No findings from this audit remain open. The updated local application is running.**

Implementation used three GPT-6 Sol agents at xhigh reasoning, with integration review and verification by the orchestrator. The [original audit](tournament-audit-2026-09-23.md) preserves the pre-fix findings and evidence.

| Finding | Implemented behavior |
| --- | --- |
| T01 — Partial deletion | One locked database operation deletes eligible unplayed events atomically; played, paused, history-linked, and rewarded events are protected. Admin deletion availability comes from the server. |
| T02 — Manual bot winner | Admin winner selection carries an explicit slot through the API and result acceptance, including bot-vs-bot matches. |
| T03 — Sparse seeds | Draw generation addresses entrants by their actual seed; the database verifies the seed snapshot before initialization. |
| T04 — Waitlist | Players can join and leave a full event's waitlist, see their position after reload, and see promotion into registration without inflated participant counts. |
| T05 — Disciplinary status | Result processing preserves disqualification and forfeit states, rejects removed winners, and prevents removed entrants from continuing through the losers bracket. Moderation against a bot selects the correct opponent slot. |
| T06 — Disciplinary rewards | Disqualified entrants receive no placement or reward. Forfeits receive only an explicitly configured participation award, never a podium or top-eight award. |
| T07 — Personal results pagination | Active memberships load separately from paginated results; history beyond the first 20 events is accessible. |
| T08 — Stale browse refresh | Background refresh replaces the entire loaded range so changed or removed events do not remain stale on later pages. |
| T09 — Paused actions | Paused events stop offering new-game actions while allowing an existing runtime to finish or be rejoined. |
| T10 — Readiness notifications | Atomic transition revisions distinguish ready, cancel, and re-ready; duplicate and out-of-order delivery is controlled. |
| T11 — Full-bracket replacement | Historical disqualified/forfeited rows no longer consume capacity. Replacement preserves the historical row and reuses its slot/seed with concurrent-assignment protection. |
| T12 — Concurrent seeds | Locked seed operations and a deferred uniqueness constraint prevent duplicate live seeds. |
| T13 — Device clock | Registration availability comes from the server instead of the player's clock. |
| T14 — Legacy rewards | Existing coin and badge promises survive edits and appear in player/admin views. New defaults are MMR-only. |
| T15 — Discarded draft | Discard clears stale draft state and restores the current baseline, including after rebasing. |
| T16 — Spectator policy | Every new or reconnecting spectator is checked against the current policy, including older runtimes. Already-connected spectators may finish the current game; the admin hint explains this. |
| T17 — Zero MMR maximum | Explicit zero limits survive creation and detail serialization; invalid ranges are rejected. |

## Integration follow-up

A real HTTP/WebSocket tournament run exposed two additional defects:

- Consecutive inserts of the same SQL template could share an admin audit-receipt step, preventing bot fill from reaching capacity. Colliding occurrences now receive distinct deterministic steps. Existing noncolliding receipt identities remain compatible with pre-update retries; regression coverage checks both repeated inserts and legacy receipt reuse.
- Automatic bot-game score accounting failed through the audited admin-start path because quoted SQL parameters inside `CASE` resolved to text. Explicit casts now preserve the intended numeric and boolean types. PostgreSQL tests execute the actual acceptance statement through `execute_admin_mutation`, and the runtime test requires all bot games to finish.

## Verification and activation

| Check | Measured result | Evidence |
| --- | --- | --- |
| Full server suite, including final bundle build | 501 passed, 0 failed; 52 optional tests skipped | [server-tests.txt](audits/2026-09-23-tournaments/fix-verification/server-tests.txt) |
| Full admin suite | 23 files, 107 tests passed | [admin-tests.txt](audits/2026-09-23-tournaments/fix-verification/admin-tests.txt) |
| Client tournament suite | 40 passed | [client-tests.txt](audits/2026-09-23-tournaments/fix-verification/client-tests.txt) |
| Opt-in PostgreSQL integration | 30 checks passed, none skipped, using disposable databases | [sql-tests.txt](audits/2026-09-23-tournaments/fix-verification/sql-tests.txt) |
| Repository checks and production builds | Server type check, client/admin lint, all three builds passed | [check.txt](audits/2026-09-23-tournaments/fix-verification/check.txt), [build.txt](audits/2026-09-23-tournaments/fix-verification/build.txt) |
| Chromium player flows | Waitlist join/leave, position after reload, authoritative availability, 25 results, narrow layout passed against a controlled fixture; zero backend calls | [player-browser-results.json](audits/2026-09-23-tournaments/fix-verification/player-browser-results.json) |
| Real Nakama HTTP/WebSocket integration | Registration, queue promotion, sparse draw, pause/resume, deletion protection, ready/cancel/re-ready, two-player quiz completion, payout, bot fill, manual bot winner, and automatic bot bracket completion passed | [runtime-smoke.txt](audits/2026-09-23-tournaments/fix-verification/runtime-smoke.txt) |
| Runtime log review | No unexpected errors; expected errors came from deliberate blocked-deletion and deleted-event lookup checks | [runtime-log-review.json](audits/2026-09-23-tournaments/fix-verification/runtime-log-review.json) |
| Live local app | Both migrations applied; admin authentication, list/detail, player proxy RPCs and backend health passed; all 62 completed events retained | [local-migrations.txt](audits/2026-09-23-tournaments/fix-verification/local-migrations.txt), [local-health.txt](audits/2026-09-23-tournaments/fix-verification/local-health.txt) |
| Live admin Chromium check | Actual login, tournament list and detail rendered without browser exceptions | [admin-live-browser.txt](audits/2026-09-23-tournaments/fix-verification/admin-live-browser.txt), [screenshot](audits/2026-09-23-tournaments/fix-verification/admin-live-detail.png) |

Migrations `098_tournament_lifecycle_integrity.sql` and `099_tournament_slot_capacity.sql` were applied through the migration runner to the local Docker database after verification on a disposable schema copy. A 27 MB custom-format backup was created and its archive listing checked before migration: `/tmp/bk-before-tournament-fixes-20260923.dump`. The local Nakama backend was restarted against the final bundle. The client and admin Vite processes remain running, and both returned HTTP 200 from Windows as well as WSL:

- Player: http://localhost:5200
- Admin: http://localhost:3001

The 52 skipped server tests require separate opt-in environments; this is not a claim that those tests ran. The selected tournament SQL checks ran separately against PostgreSQL and passed. No production deployment was performed. The synthetic runtime stack was removed after verification. These results close the confirmed audit findings; they do not establish that every possible application scenario is defect-free.

Rerunnable fixtures include [the disposable runtime smoke script](../server/scripts/tournament-fixes-smoke.cjs), [controlled player browser fixture](audits/2026-09-23-tournaments/fix-verification/player-browser.cjs), and [live local admin browser check](audits/2026-09-23-tournaments/fix-verification/admin-live-browser.cjs). The runtime script requires explicit disposable-database opt-in. The browser scripts document their local browser dependency paths; the admin script supports `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` overrides.

The original known-defect runners intentionally assert broken behavior. Their old results are historical evidence; current regression tests assert the corrected behavior in the owning application suites.
