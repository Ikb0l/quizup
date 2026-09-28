# VPS release — 28 September 2026

Deployed `bk-20260928-competition-ui-r2` to the standalone QuizUp app:

- Player: https://app.quizupuz.chat
- Admin: https://admin.quizupuz.chat
- Nakama: **3.21.1**, application **1.0.0+69ab9b9064cf77b4**.

The release includes the reviewed competition/overtime/qualification changes,
match effects and topic selection, community interaction fixes, SVG feedback,
topic artwork caching and compact comment composer. Production frontend builds
use the existing VPS configuration. No private credentials were embedded in them.

## Deployment blocker repaired

Preflight found 91 accepted results retrying indefinitely. Sixty-one progression
topic identities were detached/archived even though their original category UUIDs
still existed. Restoring those exact links let normal recovery settle 85 results.
The other six had `media_unavailable` cancellation outcomes rejected by the SQL
capture validator.

Migration **103_progression_cancellation_recovery.sql** restores exact surviving
identity links and accepts the runtime's four additional cancellation reasons.
Existing reward rules still award zero XP for these cancellations. Deleted topic
identities stay archived. Tests cover zero awards, duplicate retries, invalid
reasons and preservation of deleted identities.

The production backup was restored into an isolated PostgreSQL 15 database with
the original UTF8/en_US.utf8 settings. Migrations 102/103 and normal recovery were
rehearsed there; all 91 results settled and XP accounts balanced. The final runtime
also passed schema/version readiness against that clone. No real Telegram token
was provided to either rehearsal runtime.

## Live verification

- Production builds passed; 28 additional PostgreSQL progression/admin tests
  passed, including the new regressions. Earlier broad review evidence remains
  in `RELEASE-REVIEW-2026-09-28.md`.
- New public player/admin pages passed browser checks at 320, 390 and 1280 pixels
  with no JavaScript errors, failed app responses or horizontal overflow. All 23
  sound effects decoded within their duration budget.
- All **182 player and 95 admin artifact files** and the runtime bundle matched
  their release hashes. The loaded runtime reported the expected version and a
  healthy database/schema. All migration checksums passed.
- Final state: zero active games, unresolved accepted results, pending/review XP
  sources or unbalanced XP accounts. All 464 registered accounts remained.
- Three expired historical ownership references remain; they have no live match
  or recent lease. Existing ownership checks recognize absent runtimes. They were
  not bulk-cleared.
- Effective database pool: 64 open / 16 idle; matchmaking: 3 tickets, 3-second
  interval, reverse precision enabled, reverse threshold 0. Actual process flags
  were checked for overrides. Startup had no errors; existing invalid-content
  warnings remain outside this release's question-content scope.

Only client, admin and Nakama containers were replaced. **38 unaffected containers**
retained their IDs/start times, including all other apps and existing workers.
Shared proxy configuration, base Compose and existing environment files were
unchanged. Temporary maintenance rules covered only QuizUp's three localhost
ports; public admission rejection was verified. Workers stayed running until
results drained. A transient old PostgreSQL prepared-plan invalidation after
additive DDL required retrying the idle check; missing metrics were never treated
as zero. The new runtime passed the subsequent checks.

Admissions are open. Temporary containers, restored database and maintenance
rules were removed. No XP/rating reset or production backup restoration occurred.

## Recovery and evidence

- Release: `/home/quizup/releases/bk-20260928-competition-ui-r2`.
- Private backups: `/home/quizup/deploy-backups/bk-20260928-competition-ui`.
- Local reports/scripts: `logs/deploy-20260928-competition-ui/`.

Retain migrations 102/103 and the compatible completion reader after opening new
admissions. An old runtime is not a safe rollback once new policy results exist;
deploy a compatible corrected build. The operator script's old-build rollback
mode explicitly refuses after admissions have opened. Database restoration is a
separate recovery operation, not an application rollback.

Physical-phone smoothness and large concurrent-match capacity were not certified
by this deployment. No GitHub push was performed in this deployment turn.
