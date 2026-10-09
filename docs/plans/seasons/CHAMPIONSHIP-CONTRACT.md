# Season championship contract

A season can have one optional final, either an online tournament or an in-person event. Selecting an online final in season Setup starts with 32 places; the dedicated Championship editor starts with 128. Both offer the same tournament controls. Existing published in-person events keep their rules. The shared contract is `server/src/shared/championship.ts`; additive migrations 128–135 install the event lifecycle, online integration and question-bank isolation.

## Published rules

Qualification freezes finalized season standings in this order: rating descending, qualifying games descending, distinct opponents descending, rated games descending, then user UUID ascending. This determines distinct invitation order without changing shared season places. The snapshot, outcome revision and cutoff ties remain visible.

Online finals offer standard 8, 16, 32, 64 and 128-player brackets or a custom 2–128 invitation limit. Custom limits round up to a supported bracket size; unfilled slots receive byes. Settings include single/double elimination, reserve count, minimum acceptances, automatic/organizer qualification review, scheduled/manual start, start grace, automatic/reviewed result publication, questions and answer time, early/semifinal/final best-of-1/3/5, grand-final reset, spectators, a private question topic and an optional explicit question pool. Spectators default off. Published settings are immutable, including in the linked tournament editor.

The RSVP deadline must allow the season's maximum match duration plus one hour for settlement; the final starts at least one minute after RSVP closes. A manual start cannot bypass the scheduled time, current account eligibility, the published attendance minimum, or source-review holds. Physical prize definitions and event text support English and Uzbek.

## Online lifecycle

The season worker qualifies a published final once the season is finalized, and invites eligible accounts automatically or reserves seats for organizer verification. Declines and disqualifications promote reserves in frozen order before RSVP closes. Concurrent responses cannot exceed capacity. At the deadline, unanswered invitations expire and accepted eligible players enter one linked human-only tournament with frozen qualifiers and seeds. Too few accepted players cancels the final without a bracket or winner.

The tournament worker starts scheduled finals. Organizer-controlled finals wait for Admin. The existing match engine handles readiness, byes, series, reconnects, advancement and no-shows. Final games are unrated and cannot introduce bot replacements or tournament MMR rewards. Admin can pause/resume, disqualify an entrant, or cancel the linked final. A pre-start disqualification is recorded atomically and retains the excluded participant for audit; the remaining eligible players still have to meet the minimum.

After tournament finalization commits, automatic publication imports recorded places, awards honors and creates prize fulfillment records once. Managed reviewed finals publish in the tournament; the season worker then imports the same records automatically. Legacy reviewed finals use `sync_online_results`. Online places cannot be typed in manually. A qualifying played finish requires a completed non-forfeit match with a start time and a positive accepted series-game count. Completed games clear their active runtime ID, so that transient ID is deliberately not evidence of participation. A completely absent field cannot manufacture a champion or prize.

Unready content is retryable. A scheduled final cancels if it cannot start within its grace period; manual finals remain available for organizer action. A corrected season outcome holds responses and pauses the linked tournament. The frozen roster is never silently replaced. Completed final results remain historical facts.

## Private question banks and standings

Admin Topics has a tournament-only flag inherited by child topics, a visibility filter and a visible bank label. Online and newly configured ordinary tournaments require a fresh private bank. Published public seasons reject private topics. Active published season dependencies prevent hiding their subjects; referenced final banks cannot be made public accidentally.

Public catalogues, topic follows, featured topics and public question selection exclude private banks. A final server admission check also excludes matching copies in other public categories and cached question IDs. Public admission records exposure before a question can appear, including unfinished practice/challenge flows. Previously exposed content cannot be made fresh merely by moving it into a private topic. Existing frozen tournament snapshots remain usable. This records known application exposure; it cannot undo a question someone has already seen.

Public final overview responses omit the private topic key and explicit question IDs. Spectator access follows the published switch. Administrators retain content access.

Standings use server-provided qualification tiers: top 8, next players through 32, then the remaining selected places up to the configured capacity. After freezing, highlights follow the actual invitation roster, including reserve promotion. Shared season places remain unchanged. Tier labels supplement colour; reduced-motion disables the elite pulse. Overview, Standings, Rewards and Finals use shared app colour tokens, and reward previews use open rows without enclosing cards.

## RPCs and ownership

Public authenticated RPCs:

- `get_season_championship_v1({seasonId})` returns the public event and the caller's invitation.
- `respond_season_championship_v1({seasonId,expectedRevision,operationId,response:'accept'|'decline'})` uses the caller's candidate revision and authenticated identity.
- `list_season_championship_results_v1({seasonId,cursor?,limit?})` pages published results with revision-bound cursors.
- `list_own_championship_honors_v1({cursor?,limit?})` pages permanent own honors across seasons.

Admin RPCs retain permission checks:

- `admin_get_season_championship_v1`: `seasons.view`.
- `admin_save_season_championship_v1`: `seasons.edit_drafts`; create at revision 0, edit drafts only.
- `admin_operate_season_championship_v1`: `seasons.operate`; publication requires `seasons.publish`, cancellation `seasons.cancel`. Operations are `publish`, `qualify`, `open_check_in`, `expire_invitations`, `publish_results`, `sync_online_results`, and `cancel`. Manual check-in and hand-entered results apply only to in-person events.
- `admin_list_season_championship_candidates_v1` and `admin_review_season_championship_candidate_v1`: `seasons.review`; review writes use the candidate revision. After online roster handoff, moderation moves to the linked tournament.
- `admin_check_in_season_championship_v1`: `seasons.operate`; in-person only, after RSVP closes, for verified accepted players.
- `admin_list_season_championship_fulfillments_v1` and `admin_record_season_championship_fulfillment_v1`: `seasons.operate`; fulfillment writes use its revision and an audited reason.
- `admin_list_season_championship_audit_v1`: `seasons.audit`.

Championship writes use an operation UUID, exact body hash, actor, optimistic revision and saved response in one SQL transaction. Event locking serializes capacity changes. Repeating the same operation returns its original response; changing the actor or body is rejected. The public overview never includes other candidates' private review information. Automation writes transition audits and in-app notifications; it does not send external messages.

Honors are persistent display records, independent of equippable cosmetics: qualifier for a verified invitation, finalist for a published played finish, and champion for published place 1. Disqualification removes event honor visibility. Physical prizes are assigned from official places; handover remains an explicit audited admin record and is not performed by the software.

## Verification and reproduction

Evidence is under `logs/online-championship-20261008/`. Isolated PostgreSQL tests cover 100 concurrent acceptances into a 128-slot bracket with 28 byes, ordered reserve promotion, duplicate operations, minimum attendance, content repair, source correction, tied cutoff tiers, recorded result import and all-absent cancellation. Privacy tests cover inherited flags, public duplicates, admission exposure, mixed pools and published-topic guards.

`server/scripts/online-championship-e2e.cjs` runs eight authenticated Nakama clients through actual WebSocket games and worker transitions. Single elimination completed seven matches; `ONLINE_FINAL_FORMAT=double_elimination` completed fourteen. Both verify duplicate answers/start requests, a mid-question reconnect, eight official finishes, one champion, one prize record and unchanged global MMR. `server/scripts/online-championship-controls.cjs` verifies manual start exclusion, an ineligible entrant hold, retryable pre-start disqualification, pause/resume and linked cancellation. Both scripts refuse databases outside the dedicated loopback fixture database and require the isolated runtime on port 18550.

Real browser rehearsals exercise player result-to-tournament navigation and Admin login, save/reload of a custom 100-player double-elimination draft, private-bank selection and official results. Component browsers additionally check English/Uzbek, mobile widths, keyboard navigation and reduced motion. These are local synthetic rehearsals, not production load measurements or real participant events.

Apply migrations before the matching runtime. Updating the software does not publish an existing draft, create a live competition or deliver physical prizes.

## Scheduled tournament operations (migrations 160–161)

New online drafts include `online.operationsPolicy`. The season setup editor exposes live or multi-day schedules, attendance/check-in, disconnect grace, appeals and replay reserves using the shared tournament controls. The event timezone and result mode are the single source of truth for both workflows. Saving validates the complete round calendar, the longest series and replay allowance, daily playing hours and any event end. The saved draft shows the calendar before publication. Existing published finals without an operations policy retain their original workflow; draft finals can opt into the new controls.

Handoff inserts the published policy with the tournament, so the calendar and roster are created atomically. Configuration remains frozen afterward. Linked tournaments use the regular referee, rescheduling, outage recovery and replay tools. The entry minimum is checked at initial start; a pause late in the bracket can resume after other entrants have been eliminated.

For managed finals, the tournament is the only result-publication authority. Automatic publication waits for appeals and open cases; manual publication additionally requires the tournament organizer's approval. The season worker waits for the tournament publication snapshot and reward settlement, then imports recorded finishes, medals and prize records idempotently. The season screen distinguishes organizer review from automatic publication pending. `sync_online_results` remains available for legacy finals and cannot bypass managed tournament publication.

Permanent championship awards cannot be reopened by a tournament replay. Resolve appeals, rulings and replays before publication. The replay preview and commit enforce this from tournament completion, including the interval before the season worker imports medals. This restriction does not change ordinary tournament correction support. Season leaderboard totals, rating, season cosmetics and existing coin configurations are unaffected.

Regression evidence for this integration is under `logs/season-tournament-integration-20261010/`; the migrated SQL suite includes legacy finals, schedule validation, late-round resume, single-step reviewed publication, duplicate requests, appeal/case blocking, and the permanent-award replay boundary.

## Runtime review (migrations 162–164)

Global pacing changes previously could invalidate a saved draft's calendar and make both reading and repairing that draft fail. Admin now receives an editable draft with `online.calendarError`; publication remains blocked until its schedule is valid. Publishing freezes the pacing snapshot alongside the final's rules, and the linked tournament inherits it. Later global pacing changes cannot invalidate a published final or change its game pacing.

The real double-elimination rehearsal exposed grand-final windows whose round identities differed from the bracket engine, preventing multi-day admission and replay scheduling without an individual window override. Calendar windows now use the actual grand-final and reset round numbers. The grand final follows the losers final, and a reset has its own subsequent window. Conservative calendar game/question estimates include that extra series. The upgrade preserves window IDs and started/completed timing, and moves unplayed overlapping multi-day finals within their published playing hours and daily limits.

`server/scripts/season-tournament-operations-real.cjs --run` uses eight authenticated clients, real RPCs, WebSocket answers and the production tournament/progression/season worker scripts. It is fenced to `SEASON_OPERATIONS_RUNTIME_DATABASE_URL=postgresql://ikbol@127.0.0.1:55418/season_operations_runtime_online_championship_test` and owns its isolated runtime on port 18670. The migrated database, built server bundle and native `/tmp/nakama` are prerequisites. Its scenarios are eight single-elimination games including a reviewed replay, and fifteen double-elimination games including a grand-final reset. It checks real invitation acceptance, check-in, concurrent starts, duplicate answers, reconnects, appeal/referee gates, award idempotence, unchanged season/MMR records and the post-publication replay lock.

Evidence and browser reproduction are under `logs/season-tournament-real-review-20261010/`. The browser script starts the actual player and Admin apps on isolated ports 5320/3301, reads the completed events, and repairs an invalid saved draft through the Admin form. These local tests use synthetic players and seeded prior-season qualifications. Calendar and appeal waits are shortened only after gate checks; SQL never supplies game scores, winners, official results or awards. They do not measure production load or real-world participant behavior.

The completed review run passed all 23 games with 138 duplicate answer submissions and one mid-question reconnect. Both events produced eight official finishes and one champion/prize record. Browser verification passed at 390/1280px with 93 successful RPC responses and no uncaught errors. The targeted database suites passed 17 season-final and 65 tournament-operations checks; Admin's championship component suite passed 12 tests. Completed tournament pages also omit the obsolete play-readiness prompt.

## Setup controls and calendar defaults

Season Setup now uses the Championship editor's shared controls for single/double elimination, bracket capacity, grand-final reset, series lengths, gameplay, qualification, organizer start and result publication, private question pools, and schedule/check-in/appeal settings. Review displays the selected tournament rules. The season timezone also applies to the final's operations policy, including when changed after creating the final.

New Setup finals leave the event end open so the validated round calendar determines the duration. The old hidden four-hour default was shorter than the default 32-player live calendar and caused `admin_review_season_setup_v1` to fail. Setup exposes an optional final end that can be extended or cleared. Recovery of an unsaved pre-fix local draft removes only the recognizable old four-hour live default and preserves its other fields and revision provenance; saved finals and new explicit end times remain unchanged. An insufficient explicit end produces an actionable error.

Evidence is under `logs/season-setup-calendar-fix-20261010/`. The actual Admin browser flow, without mocked requests, passed Setup → Review → Schedule for a 32-player single-elimination final and a 128-player double-elimination final, including local-draft recovery, reload persistence, UTC scheduling and mobile/desktop layout checks. Double elimination retained its disabled grand-final reset, best-of-five final, multi-day schedule, check-in and organizer controls. The run recorded 41 successful RPC responses and no uncaught browser errors. These were isolated local fixtures, cancelled after verification. All 32 targeted Admin tests and 22 migrated setup/recurrence database tests passed, including calendar validation for both formats at every standard capacity from 8 to 128; server/Admin builds and the repository type/lint check also passed.

Review uses a sticky scheduling header, paired season/final dates, a compact tournament summary, and expandable rewards with readable artwork and conditions. Setup checks include the missing-topic reason; clicking Review focuses blocking feedback instead of silently disabling the action. Save failures are displayed and focused beside the action. Invitation closing time is editable so moving a final closer to the season end can be repaired without changing the final date again. Review readiness issues appear immediately below Schedule; a missing private bank has a direct action that opens Setup and focuses its selector. A successful review can still be blocked from scheduling until those readiness issues are resolved.

The follow-up browser evidence in `logs/season-review-action-fix-20261010/` covers both complete scheduling flows, actual calendar rejection and retry, missing-private-bank review and repair, and sticky-action visibility at 390/1440px, including expanded rewards. It recorded 47 successful RPC responses and no uncaught browser errors. Synthetic events were cancelled afterward. The existing local Geography draft was inspected without modification and its missing-bank blocker confirmed. Targeted Admin regression coverage, the Admin build and lint/type checks passed.

Setup and Review also detect when the season start has passed, including while an otherwise valid review remains open. Publication checks the time again on click. The warning offers an explicit action to set the draft start five minutes ahead, rounded up to the next minute, and focuses its date field. Non-recurring seasons retain their end date and final configuration; recurring seasons use the existing monthly calendar adjustment. Reviewing again is required before scheduling. Review displays the saved final question bank so a date blocker is distinguishable from a missing selection. Regression and real-browser evidence for expired-start recovery is under `logs/season-start-recovery-20261010/`.

## Population read performance (migration 165)

Season validation previously called the individual eligibility predicate for every account. With 57,304 accounts in the local database, detail and workflow reads took about five seconds each. Setup Review repeated those scans and reached the runtime's 15-second socket timeout, producing a proxy 500. Population queries now use one SQL set with the same bot, test-account, disabled-account and active-ban exclusions. Validation stops once it has enough eligible opponents; review and advanced previews still count the complete eligible population. Individual admission checks and review revision/idempotency rules are unchanged.

Evidence is under `logs/season-performance-20261010/`. After applying the migration and rebuilt runtime locally, authenticated detail/workflow RPCs measured 25–32 ms through both the runtime and Admin proxy. The migrated setup/recurrence suite passed all 24 tests, including eligibility parity, immediate ban changes, and review/retry/detail reads with 60,000 synthetic accounts under a three-second statement timeout. Actual Admin browser flows with that population passed Review → Schedule for single and double elimination, calendar rejection/retry, private-bank repair, reload persistence and mobile/desktop action visibility. Successful Review requests measured 96–242 ms; the browser recorded 47 successful RPCs and no uncaught errors. Synthetic events were cancelled and the added accounts removed. Server build and repository type/lint checks passed. These are local measurements, not production load results.
