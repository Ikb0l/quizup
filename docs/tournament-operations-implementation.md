# Tournament operations

Implemented, verified and [deployed on 10 October 2026](VPS-DEPLOYMENT-2026-10-10.md) (Asia/Tashkent). This extends
the existing single and double elimination engines. Existing events retain their
published behavior until an organizer explicitly enables operations before play.
New setup drafts default to the live preset; multi-day events use human-only
attendance rules. The release includes migrations through 165 and a healthy
tournament worker. Season service controls were disabled at deployment; a read-only check on October 12 found all six enabled and the worker healthy.

## Local follow-up — October 12 (not deployed)

The question-bank repair removes arbitrary 500-selection and 5,000-bank limits through migrations 166–167 and matching server/Admin changes. A 12,001-question bank and explicit selection pass database readiness; runtime tests select from all metadata while hydrating only the selected game and overtime reserve, including image and passage data. Per-game question limits remain. Setup diagnostics now name the failed requirement and recovery action; saved draft data is preserved. See [season verification](plans/seasons/VERIFICATION.md) for evidence and the live draft diagnosis.

## Delivery and acceptance

- [x] Live and multi-day presets, timezone-aware calendar preview, round windows,
  minimum rest, content/time budget, and individual rescheduling.
- [x] Database-enforced admission, day check-in, availability, player conflicts,
  configurable attendance deadlines, and double absence review.
- [x] Match/round holds, reasoned adjudication, active-event cancellation,
  scoped staff assignments, optimistic concurrency, and durable audit receipts.
- [x] Disputes, evidence, assigned referees, resolution, and appeal deadlines.
- [x] Failed-attempt recovery, last-game and series replay, downstream impact
  preview, late-result fencing, immutable attempts, and corrected publications.
- [x] Provisional results, controlled publication, reward adjustment receipts,
  and receipt-protected retries of original reward settlement.
- [x] Outage detection, frozen attendance clocks, reviewed deadline recovery,
  and restart-safe maintenance.
- [x] Durable announcements/reminders, delivery status, calendar and CSV export,
  reusable presets, duplication, archive, and retained player history.
- [x] Admin Today/Attention operations UI and player calendar/check-in/support
  with concise English and Uzbek copy and keyboard/mobile access.
- [x] Regression checks: both formats, 100 entrants, multi-day boundaries,
  overlapping events, absent players, stale admins, restarts, all replay scopes,
  already paid rewards, exhausted banks, and linked season finals.

Optional new competition formats (Swiss, groups, teams) remain separate product
work; they were not among the operational features in the preceding audit.

## Invariants

Accepted game ordinals never decrease. A replay supersedes recorded attempts;
it does not erase games or award ordinary match progression twice. An impact
preview must still match database state when applied. Running descendants are
held and fenced before a correction. Published standings remain available as
versions. Rewards already delivered require explicit adjustment receipts.

All operational mutations lock the event, check its revision, and store their
request fingerprint and response atomically. Retries return the same response;
reusing an operation ID with another request fails. Attendance never selects a
winner solely because both players are absent. Worker downtime freezes events
for recovery instead of converting downtime into mass forfeits.

## Operator workflow

1. Choose live or multi-day rules during setup, preview the calendar and content
   budget, and publish enough time for games, attendance, appeals and reserved
   replays. Multi-day previews account for local hours, daily wave limits and
   daylight-saving boundaries. Live matches open after their dependencies finish
   and minimum rest expires; their future round dates are estimates.
2. Use Today for exceptions, Calendar for dates, Cases for reports, Results for
   publication, and History for decisions. Each change needs a reason and a fresh
   event revision. Scheduler, referee and results-manager assignments are scoped
   to the event; disabled staff lose access.
3. Players use Schedule & support for day check-in, availability, calendar export,
   support reports and withdrawal. Both readiness and game creation enforce the
   stored schedule, holds, check-in and conflicting live games in PostgreSQL.
4. Preview every recovery or replay before applying it. Recovery replaces a failed
   unfinished attempt; last-game replay preserves earlier valid wins; series replay
   restarts that matchup; cascade correction includes dependent series. Reviewed
   dates, affected games, fresh content and existing rewards are bound to the
   preview. Changes invalidate it. Exceeding the reserved replay budget requires
   an explicit acknowledgement of the reviewed content and extended calendar.
5. Publish only after pending disputes and configured appeals are cleared.
   Corrections preserve previous standings and award receipts. Archive finished
   events to remove them from ordinary admin lists while retaining history.

Later individually rescheduled matches keep their full duration when replays or
outage recovery move preceding rounds. Their playing days count toward the daily
wave limit, and later rounds retain the required rest period.

## Compatibility and operational limits

- Migrations **145–155** are additive. They do not automatically convert existing
  tournaments. The runtime, migrations and both frontends must be released together.
- Published linked season finals keep their approved season workflow. Both the
  operations command and direct setup changes reject attempts to replace those
  rules. Existing final qualification, human-only brackets and result publication
  were verified against the complete migrated database.
- Correcting already-paid results produces **manual reconciliation records** for
  changed rewards and achievement facts. Marking one applied or waived records
  the decision; it does not transfer coins or reverse rating or achievements.
  Original settlement remains protected against duplicate grants. Corrected
  publications cannot silently trigger ordinary progression backfill.
- Inbox delivery is transactional and deduplicated. Realtime and Telegram delivery
  claim their work before calling the provider, honor preferences and record
  outcomes. Telegram rate limits can retry; ambiguous sends remain unconfirmed
  and are not automatically resent. Schedule changes invalidate obsolete notices.
  Provider behavior was exercised with test doubles; live Telegram sending was
  disabled during local verification.
- Frozen question banks and exposure history prevent reusing content already
  shown to either player in a replay. Exhaustion creates a technical hold rather
  than an attendance loss. The conservative content budget is a planning aid;
  it cannot prevent players from sharing questions outside the application.
- Swiss, group, team and circuit formats remain separate product work.

## Verification evidence

Logs and screenshots are retained in
[`logs/tournament-operations-20261009`](../logs/tournament-operations-20261009/).
All database and runtime scenarios used owned disposable local databases;
production data and external messaging were not used.

| Check | Measured result | Evidence |
| --- | --- | --- |
| Required checks | `npm run check` and all three production builds passed; server rebuilt after final SQL changes | `check-final.log`, `build-final.log`, `server-all-tests-final.log` |
| Server regression suite | 753 passed; 84 opt-in database tests skipped in this run | `server-all-tests-final.log` |
| Tournament PostgreSQL suite | 89 passed, none skipped, including 33 operations and concurrency tests | `release-tournament-sql-final.log` |
| Linked season final PostgreSQL suite | 10 passed, including 100 simultaneous acceptances and protected published rules | `linked-final-sql.log` |
| Client regression suite | 366 passed | `client-all-tests.log` |
| Admin regression suite | 249 passed; subsequent setup/copy regression run passed all 8 tests | `admin-all-tests.log`, `admin-copy-regression.log` |
| Admin browser scenarios | 4 passed: scoped controls, reviewed changes, recovery and mobile layout | `admin-operations-browser.log` |
| Player browser scenarios | 3 passed: English/Uzbek check-in, support retry, availability, calendar download and mobile layout | `player-operations-browser.log` |
| Clean migration rehearsal | 11 migrations applied; 154 migration checksums verified; second check applied zero | `release-migrations-final.log` |
| Clean runtime startup | Latest bundle booted; health, authentication and protected admin RPC passed | `release-runtime-report.json` |

The real RPC/runtime harness in
[`server/scripts/tournament-operations-local.cjs`](../server/scripts/tournament-operations-local.cjs)
registered 100 actual test accounts into each format. Single elimination completed
99 series with 28 byes; double elimination completed 199 series with 28 byes,
including the grand-final reset. These large brackets used recorded organizer
adjudications, not 100 simultaneous gameplay sessions. Both exercised paid-result
correction, versioned publication, unchanged original claims, reconciliation
records and archive behavior.

A separate fixture played **two actual WebSocket games**, with parallel readiness
and start requests, a last-game replay using fresh questions, fenced runtime
identity, accepted ordinals `[1, 2]`, retained attempts and a supersession receipt.
See `real-operations-report.json` and `real-operations-corrections-fixed.log`.
Database cases additionally cover cross-event contention, double absence, stale
operator previews, departures, exhausted content, midnight/DST boundaries and
outage recovery. The latest runtime was then started against the clean migrated
database for the final startup check.

## Follow-up review — 2026-10-10

The follow-up review adds migration **156**. It preserves existing migrations and
repairs delayed-case attendance clocks, cancelled schedule reminders, scoped staff
permissions, multi-day wave ordering and daily limits, reconnect admission during
event holds, and publication/replay races. A completed winner cannot be withdrawn
and silently restored by a finalization retry; the deciding series must first be
reviewed and reopened. Accepted games and previously granted rewards remain
recorded.

Player calendars and ICS exports now show individually rescheduled matches.
Checking in preserves unrelated support drafts, and eliminated participants no
longer receive attendance or withdrawal controls. RPC validation rejects malformed
operation data before reaching SQL. Admin actions follow the same permissions and
match states enforced by the server.

The UI pass uses the existing product palettes and shared controls across both
applications: consistent action states, readable control borders, wrapping labels,
44px mobile controls, visible keyboard focus, and scrollable review dialogs. Shared
admin buttons default to non-submitting actions, empty states use open surfaces,
and admin fonts are served locally with their license. Player font fallbacks keep
ordinary digits readable while fonts load. Operations forms now use the player
app's typography, colors, dividers and status treatments.

Follow-up evidence is retained in
[`logs/tournament-operations-review-20261010`](../logs/tournament-operations-review-20261010/).
The new
[`tournament-operations-scenarios-local.cjs`](../server/scripts/tournament-operations-scenarios-local.cjs)
harness uses actual HTTP authentication, 100 WebSocket clients, natural game
results and the production tournament and account-progression workers. It refuses nonlocal
endpoints and uses a specifically named disposable database. Calendar waits are
compressed in the fixture; game results are never supplied by SQL or organizer
adjudication. Live Telegram delivery remains disabled.

Migrations **157–159** harden ongoing maintenance:

- **157** fixes a SQL record/alias collision that prevented deferred departures
  from settling when the periodic worker ran.
- **158** stores required bracket progression in the same transaction as terminal
  match results. Work is coalesced per event with separate requested/completed
  generations, an expiring owner lease, bounded retries and recorded errors.
  A pass acknowledges only the generation it actually read. Paused events retain
  work; resuming also requests a pass. Failed nested progression calls propagate
  to the queue, and final reward settlement retains its existing separate retry.
- **159** uses successful maintenance timestamps for outage protection. Repeated
  failed ticks cannot hide a service interruption by refreshing a start timestamp.

The immediate result callback drains pending work when it acquires ownership.
The existing ten-second tournament worker recovers contention, process death and
missed callbacks; it also enforces time-based attendance and publication rules.
This uses PostgreSQL and the existing runtime leases, without an additional broker.
The worker must run alongside Nakama. Its Docker service now has a healthcheck;
failed maintenance RPCs fail the cycle, and the local success marker expires after
90 seconds. Admin Operations shows last successful maintenance, pending work,
attempts and failure details. Advancement writes also compare the match status and database
revision again when updating: a concurrent game start, accepted result or reviewed
correction cannot be overwritten by an earlier snapshot. Accepted losers-bracket
results require an audited replay when pairings differ. A successful tick older than 60 seconds or overdue
active progression is shown as delayed. An expired owner lease is recoverable after
120 seconds; crash tests also exercise actual lease expiration with a shorter
fixture lease. Monitoring must alert on an unhealthy worker; Docker health status
alone does not restart an unhealthy but still-running container.

Apply migrations through the normal checksum-verified migration runner before
starting the new runtime. Keep the tournament worker enabled and verify its health
and the Operations status after deployment. The October 10 production release
verified the worker health and preserved existing event data and settings;
the local follow-up evidence below predates that deployment.

Follow-up checks (local, 2026-10-10):

| Check | Result | Evidence in review log directory |
| --- | --- | --- |
| Server suite | 758 passed; 89 opt-in database tests skipped in this invocation | `server-professional-final.log` |
| Tournament suite with PostgreSQL enabled | 358 passed, no skips | `tournament-professional-final.log` |
| Linked online final and private question banks | 18 passed, no skips | `linked-professional-final.log` |
| Player unit suite | 370 passed | `client-tests.log` |
| Admin unit suite | 251 passed | `admin-tests.log` |
| Browser coverage | 113 checks across the initial operations, broad app and shared-control runs; the subsequent eight-check admin run adds worker health and repeats affected controls | `browser-operations-final.log`, `browser-broad.log`, `browser-shared-final.log`, `browser-worker-health.log` |
| Type checking and lint | Passed | `check-professional-final.log` |
| Production builds | Player, admin and runtime passed; runtime rebuilt after advancement guards | `build-professional-final.log`, `build-advancement-final.log` |
| Migrations | Additive migrations applied through the checksum runner on disposable runtime and linked-final databases | `migrations-durable.log`, `migrations-health.log`, `linked-migrations-professional.log` |

The first complete runtime scenario passed **304 authoritative games**, with
**48 simultaneous games** at peak. Each large bracket had 100 simulated accounts
connected through the real SDK and WebSocket runtime: 99 single-elimination games
and 199 double-elimination games, including the required grand-final reset. The
remaining games cover corrected paid finals and recovery scenarios. Both brackets
published, settled rewards, accepted a reviewed changed-winner replay, published a
new version without duplicating prior grants, and supported archive/unarchive.

Recovery coverage includes mid-question disconnect/rejoin, process death during a
game, reviewed replay with fresh questions, and process death after a result is
saved but before advancement. The latter waits for an actual expiring lease and
recovers without another result callback. Other scenarios cover day check-in,
expired attendance windows, rescheduling, simultaneous operator decisions,
idempotent retries, outage protection and competing cross-event starts.

These are automated clients on a local runtime, not a production load test or
human playtest. Calendar waits are compressed, and runtime scenarios use short
one-question, best-of-one games; separate simulations and PostgreSQL tests cover
contested best-of-three and best-of-five series. Both production worker scripts
must run: tournament maintenance advances brackets and enforces deadlines, while
account progression settles pending game evidence used by publication.

Final verification used runtime bundle **`1eaf82479be0`** for both large brackets
and the focused recovery rerun. The large-bracket repeat passed both complete
brackets and paid corrections. A later recovery step exposed a harness timing
error: it requested publication before standings became provisional, and the
server correctly refused. The harness now waits for that existing gate. All
recovery scenarios then passed again with the identical runtime bundle; no server
change was needed. The consolidated evidence and exact suite counts are in
[`verification-summary.json`](../logs/tournament-operations-review-20261010/verification-summary.json).
