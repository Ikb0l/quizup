# Season verification and release plan

Acceptance contract and implementation evidence for the [season plan](PLAN.md), [backend design](BACKEND.md) and [player/admin interface](UI-ADMIN.md). The results below distinguish local rehearsals, production verification and remaining device/capacity checks.

## Production deployment — October 12, 2026

The October 12 competition and lifecycle changes below are deployed as `bk-20261012-competition-integrity`, runtime `1.0.0+cefda3e9c99f920f`, alongside ranked eligibility and fair-play review. Migrations 166–170 applied and all 169 files verify. The restored production-copy browser scheduled 32-player single-elimination and 128-player double-elimination finals, and a real two-player match completed regulation plus overtime. Public player/Admin, WebSocket and artifact checks passed. Existing data and enabled service controls were preserved; existing drafts remain unpublished. See the [deployment and recovery record](../../VPS-DEPLOYMENT-2026-10-12.md). Local evidence below describes the original rehearsals.

## Local lifecycle review — October 12, 2026 (subsequently deployed)

The follow-up review uses native Nakama 3.21.1 and PostgreSQL 16 on localhost with the actual season, progression and tournament cron scripts, real HTTP/WebSocket calls, and Chromium against the actual Admin/player apps. Eight synthetic player accounts are isolated in `season_lifecycle_review_test`, cloned from the disposable October 10 backup. External messaging is disabled. Production was not changed.

The rehearsal exposed and fixed three interface problems:

- Lowering qualification below existing participation reward requirements produced a server validation error without a repair in the current editor section. Advanced rules now expose all blocking checks, navigate to the affected section, and offer an explicit action to fit participation milestones. Other reward rules remain unchanged.
- Selecting a topic's remembered final bank could retain explicit question IDs from the previous bank. Changing banks now clears those IDs; keeping the same bank preserves the selection.
- During settlement the season overview could incorrectly announce that no rewards were earned. Pending results now retain provisional previews; empty previews describe the ongoing review in English and Uzbek.

The enabled PostgreSQL run also exposed an outdated minimal test fixture missing the account-population reader used by current preview RPCs. The fixture now loads that function from migration 165. No additional production migration was needed for this follow-up.

Evidence is under `logs/season-lifecycle-review-20261012/`. The Admin browser completed Setup → Advanced rules → Setup → Review → Schedule with a 12,001-question private bank. Activation happened naturally 2,269 ms after the scheduled time. Actual ranked games verified concurrent pairing, a mid-question reconnect, duplicate answer rejection, the opponent cap, pause/resume, and an admitted match finishing after close. The pending result survived a server restart; an integrity case blocked premature finalization. Releasing it produced one finalization, four qualified players, 28 permanent grants and eight ledger entries; concurrent worker retries did not duplicate them. Players could equip their offline grants.

Those four earned qualifiers accepted their actual invitations. The season worker created and started the final automatically. Three real private-bank games completed the four-player bracket; the published two-minute rest gate was observed and allowed to expire naturally. Automatic publication produced four unique finishes and one champion, without changing season standings or global MMR. Repeated workers and archiving preserved results and equipped permanent rewards.

Actual player-browser checks passed on archived overview, four-player standings, rewards and championship tabs at 320, 390 and 1440 pixels, with no horizontal page overflow or uncaught errors. Reload kept the historical season/championship route, and the equipped frame artwork decoded in Collection. A separate real RPC check disabled XP and verified permanent ownership, retained equipment and a successful equipment save before restoring the test setting. All ten actual game receipts (seven ranked/ordinary games and three final games) completed their effects. The archived season had no pending results, open cases, pending delivery or ledger mismatches.

Checks passed: 280 Admin tests, 762 server tests (90 opt-in skips in that default run), all 104 separately enabled season SQL checks, all 31 client season unit checks, and all 31 season/championship browser scenarios. Server type checking, client/Admin lint and client/Admin production builds passed. The local start used real time; long season, invitation and later-round calendar waits were shortened only in the isolated database. No score, winner, standing, reward grant or championship result was supplied by SQL. These tests use synthetic accounts and Chromium, not physical mobile devices or production load.

## Local competition repair — October 12, 2026 (subsequently deployed)

A read-only production check found healthy workers and all six service flags enabled. The “Tournament challenge” draft (#2, revision 8) had a passed start and referenced the archived private `tournament` topic for both ranked play and the final. The other active private bank had one eligible question. A public ranked topic and a separate active private bank with at least 40 eligible questions are required for its saved 25-question final. This diagnosis made no production changes.

The repair removes arbitrary custom-pool (500) and bank (5,000) limits, while keeping per-game limits, unique IDs, playable-content checks, privacy, history, overtime and replay rules. Selection reads complete bank metadata, then hydrates only the chosen game/reserve. Setup uses the server clock, provides a 30-minute start recovery, names exact counts/date constraints, opens affected fields (including collapsed sections), explains permissions/review expiry/service pauses, and separates unscheduled drafts from reward delivery status. Migration 167 preserves specific final calendar errors rather than replacing them with a generic missing-fields message.

Verification uses a disposable PostgreSQL 16 clone of the October 10 backup on localhost. All test changes roll back. Evidence is in `logs/competition-repair-20261012/`:

- Eight enabled database checks pass: 12,001-question whole bank and custom selection, invalid selection rejection, image/passage frozen serialization, archived/private topics, actual available/required counts, calendar and missing-field diagnostics, atomic season/final scheduling, overlapping schedules and paused services.
- All 24 existing enabled setup/recurrence SQL checks pass, including retries, stale revisions, monthly scheduling, missed starts, publication dependencies and delivery. The 60,000-account review/retry/detail check completed in 71 ms on this local run; this is not a production capacity measurement.
- All 52 targeted Admin checks pass, including creation through scheduling, repair focus, hidden schedule/name controls, missing venue, recurrence restrictions, expiry, permissions and service recovery.
- Four large-bank runtime checks and the existing match initialization regression checks pass. The full server suite passed 762 tests with 90 opt-in skips; the enabled SQL results above are separate from those skips.
- Root server type checking and client/Admin lint pass. Server and Admin production builds pass. All 278 Admin tests in 54 files pass (`admin-all-final.log`).

All 166 migration files verify in the local clone. These changes and migrations 166–167 were subsequently deployed in the October 12 release above. No GitHub push was performed. Image/question tests exercise database serialization and runtime hydration, not a new physical-device session or an unlimited-capacity benchmark.

## Production deployment — October 10, 2026

The October 10 release was `bk-20261010-season-operations`, runtime `1.0.0+b709956c3a6c0f05`. All 28 migrations from 138 through 165 were applied; all 164 files pass checksum verification and a repeat run applies zero migrations. Public player/Admin browser checks, real WebSockets, all 545 frontend artifact hashes and runtime readiness pass. Both season and tournament workers are healthy. Protected data and all 34 unaffected containers were preserved. Season service controls retain their disabled settings; no public competition was activated.

The restored production-copy rehearsal passed 90 enabled SQL cases, the full Setup → Review → Schedule journey for 32-player single elimination and 128-player double elimination, missing-bank/calendar/expired-start recovery, and a complete two-player Autotest match with 15 questions each and two accepted results. Workspace suites passed 758 server tests (89 opt-in skips), 370 client tests and 265 Admin tests; all release builds and project checks passed. See the [deployment and recovery record](../../VPS-DEPLOYMENT-2026-10-10.md) for backups, the 181.14-second switch, detailed evidence and remaining device/capacity limits. Earlier statements below about work being local or undeployed describe their original review dates.

## Production deployment — October 8, 2026

The October 8 release was deployed as `bk-20261008-seasons`, runtime `1.0.0+545820581904689d`. All 18 new migrations through 137 were applied; all 136 migration checksums passed. The season worker was healthy, public player/Admin browser and WebSocket checks passed, and the 485 users and existing question/tournament data were preserved. Service controls remained disabled until the first competition was configured and enabled in Admin. No public season was automatically created.

The production-copy rehearsal found a large-bank performance problem in per-question privacy queries. A full-copy lookup index and batch catalogue query fixed it while retaining the admission privacy check. The final server run passed 734 checks (81 opt-in skips), plus 18 enabled online/privacy SQL checks; all three release builds passed. An additional actual two-player game against the copied production bank completed 15 questions each, including required images and accepted results. See the [deployment and recovery record](../../VPS-DEPLOYMENT-2026-10-08.md) for timings, backups, artifact verification and remaining real-device/capacity limits.

## Full review and live recovery rehearsal — October 8, 2026

The subsequent deployment-readiness review found that both production deploy scripts omitted `season-cron` from their explicit startup commands. Linux and PowerShell deployment now start that service and wait up to 60 seconds for its existing heartbeat health check; an unhealthy worker fails deployment instead of reporting success. Three [deployment regression checks](../../../logs/season-full-review-20261008-0645/deployment-gate-tests.log) passed, including isolated execution of the Linux script with a failing worker, plus Bash syntax validation and PowerShell command/error-gate parity. Docker Compose supports the required wait options locally. The production deployment above subsequently verified the running worker and its heartbeat.

The review reproduced and fixed four client regressions: corrected outcomes could retain an old result, board and reward list; late failures from a previous season could restore obsolete error states after rollover; Home and the season screen could overwrite each other’s newer summary; and a stale championship results cursor offered another attempt at the obsolete page. The stores now invalidate dependent caches and requests when the outcome changes, order shared summary updates, and require a fresh championship results page. Each failure has regression coverage that failed before its fix and passed afterwards.

The [fresh verification report](../../../logs/season-full-review-20261008-0645/verification.json) records **778 server checks, 16 additional online SQL checks, 352 client checks and 229 Admin checks passing**. All **103 distinct browser scenarios** passed in their final runs; all 47 affected scenarios were rerun after the final fixes. The broader runs also exposed an outdated test import stub and a layout assertion that ran before the viewport resize frame; both test issues were repaired. Root type/lint checks, all three baseline production builds, and the final client lint/build passed. The full server run skipped 69 opt-in cases; its two skipped online-season suites were subsequently enabled separately, with all 16 checks passing.

Fresh, isolated PostgreSQL/Nakama stacks completed **24 real WebSocket games**: three ordinary ranked games covering seasonal accounting, repeat-pair limits and paused-season play, plus seven single-elimination and fourteen double-elimination final games. Eight socket players exercised each final, including a mid-question reconnect, duplicate readiness/start/answer requests, recorded standings, one champion/prize record and unchanged global MMR. Real organizer RPCs also verified manual start, rejection of an ineligible entrant, retryable disqualification, a seven-player roster, pause/resume and cancellation.

Actual player and Admin browser sessions verified login, custom event settings, save/reload, private-bank filtering, eight published finishes and navigation to the linked tournament. A [real offline/recovery scenario](../../../logs/season-full-review-20261008-0645/real-reward-recovery-report.json) received three permanent rewards with XP disabled, dismissed them with the browser offline, recovered all three acknowledgements on reconnect and reloaded without another automatic popup. An Admin integrity review and published correction then closed an open reward presentation, revoked the rewards, cleared equipped cosmetics and replaced the old placement in the mobile UI. Upgrade from the pre-season schema, preservation of legacy records, all 134 application migration files through migration 135, checksum validation and an actual backup/restore also passed.

The existing local application data and backend were preserved. Updated client code is served locally; the two rehearsal runtimes were stopped. These were synthetic local accounts and Chromium browser/touch sessions, not physical iOS/Android or Telegram WebView tests, and they do not establish production capacity.

## Responsive page audit — October 8, 2026

The follow-up audit covered 49 player/Admin views at 320×568, 390×844, 844×390, 768×1024 and 1440×900: season overview, standings, rewards, history, rules and completed/cancelled states; championship invitation, online final, results and profile honors; journey/collection and owner/public award displays; the art gallery; Admin season listing, service controls, all draft sections, published rules, operations, participants, integrity cases, jobs, audit and each championship workspace section. All **245 layout checks** passed with no horizontal page overflow after the fixes below. Separate reward touch checks passed at six sizes, including 430×932, and all 70 assets decoded.

The audit found that wide tables could expand the Admin season grid beyond a phone’s viewport. Season and championship workspaces now use a bounded single grid column and allow their children to shrink, retaining horizontal scrolling inside table wrappers. On coarse pointers, scoped Admin navigation/actions are at least 44px tall; form controls have 16px text and at least 44px height. The new browser regression verifies actual mobile `innerWidth` against the requested viewport, so mobile automatic zoom cannot conceal overflow, and taps service/championship controls.

[Evidence](../../../logs/season-cosmetics-20261008/device-compatibility/verification.json): 95 existing player/Admin browser scenarios passed; all 16 affected Admin scenarios, including the new regression, passed after the fixes. Root type/lint checks and the Admin production build passed. Updated styles are served by the existing local Admin app. Tests use Chromium browser/touch emulation. WebKit could not launch because required host libraries were missing; physical iPhone/Android, Telegram WebView and older browser acceptance remain unverified. No universal-device or measured low-end performance claim is made.

## Seasonal reward presentations — October 8, 2026

Confirmed seasonal emblems, avatar frames and covers now enter the existing achievement ceremony: large artwork, finite entrance effects, sound when enabled, companion rewards, Equip and Replay. Automatic presentation waits for idle gameplay, a visible page, the owner’s celebration preference, and the absence of another modal, including native community dialogs. Earned rows also provide **View reward** in English and Uzbek. Permanent rewards can be equipped when ordinary XP is disabled.

The owner-only `list_unseen_season_rewards_v1` RPC recovers actual unacknowledged grants across finalized and archived seasons in batches of at most 12. Revoked grants and pending/review entitlements are excluded. Dismissal uses the existing idempotent receipt acknowledgement; an owner-specific local retry queue suppresses another popup while offline. Account changes discard pending responses. No migration or new grant path was introduced.

The [presentation verification report](../../../logs/season-cosmetics-20261008/reveal-verification.json) records the root type/lint gate, all three builds, final client build/lint, 25 client unit checks, seven server checks, five real PostgreSQL scenarios and 63 distinct browser scenarios passing in their final runs. The first combined run exposed missing base dialog styles in the season test fixture; the fixture now imports the app’s style stack, and all affected scenarios passed on repeat. The fresh six-scenario reveal suite checks presentation/equipment, offline retry, revocation, gameplay and modal deferral, finite effects/replay, reduced motion, preferences, and English/Uzbek compact phone, landscape and desktop layouts. Screenshots show the [emblem](../../../logs/season-cosmetics-20261008/screenshots/season-earned-title.png), [frame](../../../logs/season-cosmetics-20261008/screenshots/season-earned-frame.png) and [cover](../../../logs/season-cosmetics-20261008/screenshots/season-earned-cover.png).

The existing local backend and frontends were refreshed after a database backup. The current runtime bundle is `e9ca639973c2906d9c021277e203eec120fad88216592b5a8857c5ae6b994034`; the worker resumed. [Actual-app checks](../../../logs/season-cosmetics-20261008/reveal-local-smoke.json) confirm authenticated player/Admin access, the registered owner-only recovery RPC, rejection of injected owner IDs, existing navigation, all 140 asset URLs and source/build/runtime consistency. No production deployment was performed. Real Telegram/iOS/Android device acceptance remains a separate release check.

## Seasonal fantasy cosmetics — October 8, 2026

The installed seasonal library now contains **70 original SVG rewards** across ten themes: 30 title emblems (Apprentice, Scholar and Luminary), 20 avatar frames and 20 profile covers. The source is reproducible with `node scripts/generate-season-cosmetics.mjs`; `scripts/season-fantasy-art.mjs` contains the vector illustrations. Both apps and both production builds contain identical asset bytes. All 70 assets were inspected in six [visual review sheets](../../../logs/season-cosmetics-20261008/), including revised silhouettes, theme-specific crests, transparent avatar apertures, and cover scenes. The final set is 1,056,109 bytes uncompressed; the largest SVG is 28,800 bytes. The sum of individually gzipped SVG sizes is 153,513 bytes, not a claim about a particular deployment's transfer compression.

Admin → Seasons → Rules → Rewards provides the searchable theme/type library, individual additions, seven-reward theme packs, previews and editable requirements. A theme pack offers four participation milestones, a top-10 frame, a top-3 cover and a top-3 Luminary emblem. New monthly drafts retain three attainable starter rewards. Existing drafts, published definitions and earned ownership are not rewritten automatically. The installed artwork allowlist checks cosmetic kind; the permanent inventory preserves the immutable seasonal instance ID while resolving the matching renderer.

Collection, reward rows, identity previews, owner profiles and public profiles render the installed artwork. Native SVG effects activate on hover/focus or a visible profile reveal, finish within nine seconds, and stop for hidden tabs, offscreen previews and OS/app reduced-motion settings. Compact title emblems stay static. Browser inspection also confirmed that settled effects replay on a subsequent hover. Images remain inert, script-free vectors with no external resources; an image failure keeps the item and displays a static fallback.

The [verification report](../../../logs/season-cosmetics-20261008/verification.json) records successful root type/lint checks and all three builds, 229 Admin tests, 47 client tests, seven server contract checks, eight real PostgreSQL checks, and 56 Chromium browser scenarios. Dedicated checks exercised all 70 image decodes, all 30 emblems in profile previews, duplicate grants, ownership/kind enforcement, all three equipment slots, revocation, XP reset/epoch preservation, keyboard and pointer effects, reduced motion, image failure, permissions, draft save/reload and 320–1440px layouts. The SQL fixtures were isolated from the existing local app.

The initial artwork-only local refresh backed up the database and refreshed the API, player and Admin apps. Its runtime bundle was `13bfed9ce17099086f0a102789b898f89788fb943b57a3e5555d2fd715924331`; no database migration was needed and the existing worker resumed. The [actual-app smoke report](../../../logs/season-cosmetics-20261008/local-smoke.json) verifies real player/Admin login and proxy RPCs, existing season navigation, all 140 asset URLs, source/build/runtime consistency, and [mobile](../../../logs/season-cosmetics-20261008/screenshots/local-gallery-390.png)/[desktop](../../../logs/season-cosmetics-20261008/screenshots/local-gallery-1440.png) previews. The local gallery is `http://localhost:5200/tests/season-cosmetics-harness.html`; the [editable SVG package](../../../logs/season-cosmetics-20261008/scholars-relics-70-svg.zip) includes the artwork, catalogue and source.

This completes local implementation and verification. No production deployment or public season publication was performed. Real Telegram/iOS/Android device acceptance remains a separate release check.

## Online finals and unified season styling — October 8, 2026

Migrations 129–135 and matching runtime/client/Admin changes are installed in the existing local app after a database backup. Existing control settings and worker processes were preserved. The [championship contract](CHAMPIONSHIP-CONTRACT.md) documents configuration, privacy and lifecycle rules. No production event was published.

The [verification report](../../../logs/online-championship-20261008/verification.json) records 728 passing server unit tests (79 opt-in SQL skips), 16 passing dedicated real SQL checks, 91 client checks, and 36 passing component browser checks. The 225-test Admin suite required correcting one outdated copy assertion; the complete affected nine-test file then passed. All three builds and the root type/lint gate passed.

Two real eight-player Nakama/WebSocket rehearsals completed seven single-elimination and fourteen double-elimination matches. Both verified reconnect, duplicate requests, recorded placements, one champion/prize record and unchanged MMR. A separate real Admin rehearsal verified manual start, ineligible-entrant blocking, retryable pre-start disqualification, pause/resume and cancellation. Real player and Admin browser sessions verified linked navigation, draft save/reload and private-bank filtering. These are synthetic local checks, not production capacity claims.

Overview, Standings, Rewards and Finals share the app colour tokens. Reward artwork sits in open rows with no enclosing background, rounded panel or shadow. Fresh browser inspection confirms matching active-tab colours and layouts at 320, 390, 768 and 1440 pixels; English/Uzbek, focus and reduced-motion checks also pass. [Rewards preview](../../../logs/online-championship-20261008/screenshots/style/rewards-390.png).

## Implementation evidence — October 8, 2026

The v2 implementation includes immutable published rules; activation snapshots; atomic match capture and ordered paired accounting; qualification and shared ranks; settlement, corrections and permanent grants; player screens, Collection and profile integration; admin authoring, operations, review, support and audit; and an independent bounded worker. Existing migrations through 119 remain unchanged. Migrations 120–126 are additive, and all six season control switches start disabled.

Evidence is stored in [the implementation evidence directory](../../../logs/season-implementation-20261007/):

| Verification | Recorded result and evidence |
| --- | --- |
| Full server suite with local SQL suites enabled | 848 passed, zero failures, 46 unrelated opt-in skips; [output](../../../logs/season-implementation-20261007/server-tests-all.log). After the final system-account fix, all 32 seasonal tests passed with zero skips; [final focused output](../../../logs/season-implementation-20261007/seasons-final-tests.log). |
| Actual PostgreSQL accounting and recovery | Lifecycle/idempotency, transaction/lock boundaries, paired receipts, caps, cancellation, correction, fenced jobs, blocked-source worker progress, grants and identity tests under `server/tests/seasons/`. |
| Independent reconciliation | 10,005 synthetic accounts and 90 accepted results, over 64 distinct opponents, reversed application attempts, clamped ratings/peaks, exact qualification and append-only replay; [output](../../../logs/season-implementation-20261007/reconciliation-sql.log). |
| Player checks | 243 Node/browser checks across season, progression, profile, tournament and match behavior, plus focused copy checks (15 Node and 11 browser); [index](../../../logs/season-implementation-20261007/player-verification.json). |
| Existing match behavior | All 52 affected browser checks passed, including creator/recipient first question, all 15 point/streak rounds and late seasonal receipt during celebration; [visual evidence](../../../logs/season-implementation-20261007/player-match-visual-evidence.json). |
| Admin checks | 210 tests passed; six browser cases at 320/390/430 pixels, permissions and real artwork; 26 real SQL-backed handler responses accepted by production frontend schemas; [index](../../../logs/season-implementation-20261007/admin/verification.txt) and [contract output](../../../logs/season-implementation-20261007/admin/actual-rpc-contracts.log). |
| Migration and restore | Fresh Nakama core plus all 125 application migration files; seven-migration upgrade from 119, unchanged legacy history/rating/XP/accepted-result fixtures, idempotent rerun, actual `pg_dump`/`pg_restore` with matching data and migration checksums; [report](../../../logs/season-implementation-20261007/migration-upgrade-restore.json). |
| Live native lifecycle | Real authenticated RPCs and WebSocket matchmaking with 12 synthetic accounts: publish/retry, automatic activation, three-round rated game and ordinary/season receipts, pair-cap game, ordinary ranked play during pause, automatic finalization/grants, permanent Collection/equip with XP disabled, epoch/privacy preservation, private export and archive; [report](../../../logs/season-implementation-20261007/live-season-rehearsal.json). |
| Repository gates | `npm run check` and `npm run build` passed for server, client and admin; [check output](../../../logs/season-implementation-20261007/root-check.log) and [build output](../../../logs/season-implementation-20261007/root-build.log). Build warnings about bundle size and browser compatibility data remain advisory. |

The SQL environment is isolated native PostgreSQL 15.13; the runtime rehearsal uses Nakama 3.21.1. Synthetic fixture accounts are not evidence of genuine competition or retention. The reconciliation run measured local sequential admission p50 1.58 ms, p95 2.15 ms and p99 3.31 ms, with a 90-result rebuild around 40 ms. Those are development-machine samples, not a concurrent production capacity claim.

The real Nakama rehearsal exposed its internal all-zero system account in the candidate seed population. Eligibility now explicitly excludes that identity, with a regression test. The final runtime seeded exactly the 12 fixture players, excluding both the system identity and the QA-marked administrator. The tested runtime bundle SHA-256 is `4ceeb628e3ef5644d8ba3d3bf4f2bc884687479ece6ea1b073d071401b416a93`.

Real Telegram iOS/Android journeys, screen-reader use, concurrent production-scale load, an actual public draft/population review, and a normal-player pilot remain release checks. Browser viewport, contrast and reduced-motion checks do not replace those checks. No production deployment, public season activation or notification campaign was performed.

### Review fixes — October 8, 2026

Migration `127_season_review_recovery.sql` preserves every earlier migration checksum. It limits admission readiness to the selected topic and returns an explicit seasonal exclusion when that topic is unavailable; preserves applied admissions during review decisions; holds results until all match cases resolve, including cases opened before capture; moves and fences the activation job when rescheduling; and tracks consecutive worker failures separately from lifetime claims with bounded retry delays. It also repairs previously stuck admission states and stale scheduled job times without rewriting accepted facts, ledgers, sealed results or grants.

Archived cancellations retain their cancellation reason and readable progress, without inventing a final outcome or permitting a correction to create one. Player and admin screens respect that distinction. Earned entitlements in delivery review now display “Delivery under review” in English and the corresponding Uzbek message, rather than “Not awarded.”

| Verification | Recorded result and evidence |
| --- | --- |
| Regression reproduction | All ten new database scenarios failed against the previous implementation; [before-fix output](../../../logs/season-fixes-20261008/regressions-before.log). Those cases plus an upgrade/data-preservation check now pass; [regression output](../../../logs/season-fixes-20261008/regressions-after.log). |
| Server | Full suite: 862 passed, zero failures, 46 unrelated opt-in skips; [output](../../../logs/season-fixes-20261008/server-all-tests.log). All 46 season tests passed with zero skips, including SQL-backed cancellation RPCs and ordinary ranked fallback; [focused output](../../../logs/season-fixes-20261008/server-season-tests.log). |
| Player and admin | 16 player unit tests, 34 admin tests and 13 player browser checks passed. Browser coverage includes archived cancellations and delivery-review labels in English and Uzbek; [player unit output](../../../logs/season-fixes-20261008/client-tests.log), [admin output](../../../logs/season-fixes-20261008/admin-tests.log), [browser output](../../../logs/season-fixes-20261008/player-browser.log). |
| Migration and restore | Applied only migration 127 to a clone of the prior full runtime fixture; all 126 migration files verified. Existing data matched before/after, an immediate rerun applied nothing, and `pg_dump`/`pg_restore` preserved the same data and checksums; [report](../../../logs/season-fixes-20261008/migration-upgrade-restore.json). |
| Repository gates and local app | `npm run check` and `npm run build` passed; [check output](../../../logs/season-fixes-20261008/root-check.log), [build output](../../../logs/season-fixes-20261008/root-build.log). The existing local app was backed up, migrated and restarted with its settings preserved. Its season worker resumed and authenticated player/admin smoke checks passed; [runtime report](../../../logs/season-fixes-20261008/local-update.json), [smoke output](../../../logs/season-fixes-20261008/local-smoke.log). |

The updated local runtime bundle SHA-256 is `21e8a63f3528d134a0604e53d7cd95d7c0242b442d4bd08c5c6c0b1b10890d27`. A job enters review after eight consecutive failures; successful runs reset that failure count. The existing `attempts` field remains the lifetime claim count. An administrator reconciliation or validated reschedule starts a fresh failure budget. These fixes were applied only to the local app, not production.

### Monthly championship and interface revision — October 8, 2026

Migration `128_season_offline_championship.sql` adds optional live finals without changing existing MMR, seasonal scoring, XP or cosmetic ownership. New admin drafts use a 30-day starter and three participation cosmetics. The live-final default is 100 places; eligibility review, exact frozen cutoff ordering, in-app invitations, RSVP, waitlist promotion, attendance, immutable live results, permanent medals and physical-prize records are implemented. The [championship contract](CHAMPIONSHIP-CONTRACT.md) documents permissions, revisions, idempotency and correction handling.

Player pages use the existing app palette with compact progress/reward cards and details that expand when needed. English/Uzbek wording was reviewed in context, including the difference between entering the leaderboard and earning a live-final invitation. Original transparent medal artwork was generated with the built-in image-generation tool. [Exact prompts and asset paths](../../../output/imagegen/championship-medals/prompts.json) accompany the retained PNG sources; production WebP assets are 512 × 512. Medals are event honors; titles, frames and covers remain equippable through Collection.

| Verification | Recorded result and evidence |
| --- | --- |
| Server and real PostgreSQL | Broad suite: 902 passed, zero failures, 20 optional fixture skips. After the final RSVP deadline guard, all 55 season tests passed, including nine championship cases. Coverage includes 105 eligible candidates for 100 places, deterministic cutoff ties, concurrent requests, immutable results, privacy, promotion and source corrections; [backend record](../../../logs/championship-implementation-20261008/backend-verification.json), [broad output](../../../logs/championship-implementation-20261008/server-all-tests-corrected.log), [final season output](../../../logs/championship-implementation-20261008/season-tests.log). |
| Existing behavior preservation | 130 historical migration/rating source files matched their recorded hashes. The offline workflow also checks unchanged ordinary storage, season entries/outcomes and cosmetic grants; [hash evidence](../../../logs/championship-implementation-20261008/preserved-source-hashes.json). |
| Admin | 41 unit checks and 11 browser checks passed, including reasoned decisions, interrupted bulk retry, private-data permissions, complete pagination, duplicate result places, unpublished-season guards, incomplete draft saves and 320/390/430px layouts; [unit output](../../../logs/championship-20261008/admin-final-tests.log), [browser output](../../../logs/championship-20261008/admin-final-browser.log). Production schemas accepted 18 actual database-backed RPC responses; [contract output](../../../logs/championship-20261008/admin-real-contracts.log). |
| Player | 48 unit/auth/notification-route checks and 45 distinct browser cases passed across final focused runs. Covers RSVP retry and stale revisions, source corrections, first-load failures, localized notifications, profile medals, season/reward pages, large text, reduced motion and 320px–1280px layouts; [commands, results and screenshot index](../../../logs/monthly-championship-20261008/player-verification.json). |
| Visual review | Actual rendered screenshots reviewed in English and Uzbek: [compact overview](../../../logs/monthly-championship-20261008/final/overview-en-390.png), [Uzbek overview](../../../logs/monthly-championship-20261008/final/overview-uz-320.png), [Finals](../../../logs/monthly-championship-20261008/final/finals-en-390.png), [Rewards](../../../logs/monthly-championship-20261008/final/rewards-en-390.png), [profile medals](../../../logs/monthly-championship-20261008/final/profile-uz-320.png), [admin roster](../../../logs/championship-20261008/admin-after/roster-390.png). These are isolated component fixtures, not genuine tournament participants. |
| Migration and restore | Applied only migration 128 after establishing the previous schema on a disposable clone. All 18 existing evidence-table hashes remained identical, rerun applied nothing, and real `pg_dump`/`pg_restore` reproduced the data and migration ledger; [report](../../../logs/championship-20261008/migration-upgrade-restore.json). |
| Build and static checks | Repository `npm run check` and `npm run build` passed. Final admin draft/timezone refinements additionally passed its build and lint; [check output](../../../logs/championship-20261008/root-check.log), [build output](../../../logs/championship-20261008/root-build.log), [final admin build](../../../logs/championship-20261008/admin-final-build.log), [final admin lint](../../../logs/championship-20261008/admin-final-lint.log). |
| Existing local app | Backed up and applied 128, preserved the user's draft and service controls, restarted only the owned Nakama runtime and confirmed the existing season worker resumed. Actual player/admin login, championship/honor reads, private access denial, ordinary categories, all medal URLs and runtime health passed; [update](../../../logs/championship-20261008/local-update.json), [smoke](../../../logs/championship-20261008/local-smoke.json). |

The running local bundle SHA-256 is `f8bdee907570df5cbda240f7e50163d217e2168c9802710cfb097ff69671f141`; migration 128 is `d762d6cccdde2eb2bfb9b5e513fc96442e7d00fab2b5f401c049b1f04a96f348`. The player runs at `http://localhost:5200`, admin at `http://localhost:3001`, and API at `http://localhost:7350`. No existing draft was published or given new rewards automatically. Physical judging and prize handover remain explicit operator records. No production deployment or genuine live event was performed; the existing device/pilot release checks still apply.

## Season administration automation — October 9, 2026

The October 9 extension implements [the automation scope](AUTOMATION.md). Production containers, season controls and live competitions were not changed by this work. PostgreSQL 16 disposable databases provide transactional regression coverage; the browser and actual-player rehearsal use an isolated PostgreSQL 15 / Nakama 3.21.1 clone with synthetic credentials and external delivery disabled.

| Check | Measured result and evidence |
| --- | --- |
| Project checks | `npm run check` passes; client/server/admin production builds pass. The final admin duplication changes also pass its build. [Checks](../../../logs/season-automation-20261009/check-final-2.log), [builds](../../../logs/season-automation-20261009/build-final.log), [final admin build](../../../logs/season-automation-20261009/admin-build-final.log). |
| Server regression | 746 passed, 82 environment-gated checks skipped in the ordinary runner. Applicable season SQL suites were run separately against dedicated databases. [Server suite](../../../logs/season-automation-20261009/server-tests-final.log). |
| Administration and client | All 52 admin files / 242 tests passed, including the final duplication coverage. The final notification/season/championship client run passes 42 tests. [Admin suite](../../../logs/season-automation-20261009/admin-tests-complete.log), [setup tests](../../../logs/season-automation-20261009/admin-duplicate-tests.log), [client tests](../../../logs/season-automation-20261009/client-tests-final.log). |
| Automation SQL | 16 passed: all ten themes, stable concurrent assignment, idempotent review/publication, changed/expired/stale dependencies, forced final-write rollback, calendar month-end/leap/DST, predecessor/service holds, pause/resume, manual adoption, cancelled/archived predecessors and successors, review cleanup and concurrent RSVP reminder deduplication. [SQL evidence](../../../logs/season-automation-20261009/automation-sql-143.log). |
| Existing season contracts | The final combined run passes all 73 SQL checks with no skips, covering automation, season lifecycle, offline/online finals, accounting, recovery, permanent ownership/equip for all 70 cosmetics, and public/admin RPC shapes. It includes 100 simultaneous acceptances into a 128-slot final and private-question isolation. [Complete SQL run](../../../logs/season-automation-20261009/seasons-sql-complete.log). |
| Browser regression | 14 passed: keyboard dialog focus, immutable rules, role gates, advanced service controls, Uzbek artwork, online/in-person final operations and layouts from 320px to desktop. [Browser suite](../../../logs/season-automation-20261009/admin-browser-regression-final.log). |
| Real admin server flow | Synthetic administrator enabled the isolated service, chose a topic/private final bank, reviewed seven server-assigned rewards, reloaded, scheduled the season and final together, then paused/resumed monthly recurrence. Layouts passed at 320/390/1440px without page errors or failed requests. [Report](../../../logs/season-automation-20261009/admin-real-browser.json). |
| Actual multiplayer lifecycle | Two authenticated player connections completed a ranked match, qualified, went offline, received seven permanent cosmetics each, and retained exactly 14 grants after a real worker restart. Both then accepted invitations and played the final; normal progression/tournament/season workers published the result and exactly one champion honor. The final uninterrupted harness run took 119 seconds using reduced fixture qualification and explicit fixture clock advancement. [Live result](../../../logs/season-automation-20261009/runtime-lifecycle.json), [runtime transcript](../../../logs/season-automation-20261009/runtime-lifecycle-final.log). |
| Setup-query performance | Five authenticated setup-options requests on the isolated one-CPU server completed in 455–1,015 ms including network time; median 811 ms. The earlier per-question private-bank query alone took about 10.2 seconds. These are small-sample observations, not load-capacity claims. [Measurements](../../../logs/season-automation-20261009/runtime-lifecycle.json). |
| Migration and isolation | Applied and verified migrations through 143 on PostgreSQL 15; runtime health passed with schema verification. Cleanup removed the temporary container/database and confirmed production container identities/start times and all season controls remained unchanged. [Migration rehearsal](../../../logs/season-automation-20261009/migration-remote-final.log), [health](../../../logs/season-automation-20261009/clone-upgrade-143.log), [cleanup](../../../logs/season-automation-20261009/cleanup.json). |

Review found and corrected reminder destination/localization, private-bank query cost, preview cleanup, stale-worker UI readiness, duplicate duration/final/reward mode and archived cancellation handling. Browser regression initially exposed the development server's stale WSL file cache; restarting that test server confirmed the final source. Test-only clock changes compress month-long schedule boundaries; no claim is made of a month-long soak or production-scale turnout.

To reproduce the database checks, provision disposable loopback databases and run `server/tests/seasons/automation-sql.test.js` with `SEASON_AUTOMATION_TEST_DATABASE_URL` ending in `/season_automation_test`; existing reduced-schema fixtures require `SEASON_TEST_DATABASE_URL` ending in `/capacity_seasons_test`, and fully migrated online/private-content tests require `ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL` ending in `/online_championship_test`. The guards intentionally reject live database names. The maintained admin browser harness runs via `npm --prefix admin run test:seasons:browser` against an isolated Vite server.

## Automation review fixes — October 9, 2026 (not deployed)

The follow-up review found three gaps: the monthly worker could approve a concurrent manual edit between its initial check and publication; same-transaction reviews could return an older review because their timestamps tied; and restored browser fields could inherit a newer server revision. Migration 144 rechecks the generated revision while holding the publication locks and orders reviews by the monotonically increasing season revision. Setup recovery now stores both original revisions, preserves stale fields for inspection, and requires explicitly loading the latest setup before saving. Legacy caches without revision provenance receive the same hold.

| Check | Measured result and evidence |
| --- | --- |
| Project gates | `npm run check` and all client/server/admin builds passed. [Checks](../../../logs/season-automation-fixes-20261009/check.log), [builds](../../../logs/season-automation-fixes-20261009/build.log). |
| Regressions | 746 ordinary server tests passed; 82 environment-gated checks skipped. All 248 admin tests passed, including six added recovery regressions. Existing admin browser coverage passed all 14 cases. [Server](../../../logs/season-automation-fixes-20261009/server-tests.log), [admin](../../../logs/season-automation-fixes-20261009/admin-tests.log), [browser](../../../logs/season-automation-fixes-20261009/admin-browser-regression.log). |
| Real PostgreSQL behavior | All 78 season SQL tests passed without skips, including 21 automation checks. New cases exercise four reviews in one transaction, first preparation after settlement with 45 seconds until start (with and without a final), an admin edit committed while the worker waits, and publication fencing a late edit in a separate database session. Existing atomic rollback, cancellations, idempotency, 100 concurrent final acceptances and ownership tests also passed. [SQL results](../../../logs/season-automation-fixes-20261009/seasons-sql.log). |
| Real browser and API | Chromium used the actual admin app and authenticated Nakama 3.21.1 APIs against a dedicated PostgreSQL 16 database. Two synthetic admins exercised stale recovery, same-user Advanced edits, final-only changes, and atomic scheduling after explicit recovery. No page errors or failed responses; no horizontal overflow at 320/390/1440px. [Report](../../../logs/season-automation-fixes-20261009/real-admin-browser.json), [rehearsal script](../../../logs/season-automation-fixes-20261009/real-admin-browser.cjs). |
| Migration | Applied additive migration 144; prior migration checksums remained valid. A rerun applied zero files, and the explicit schema check passed. [Apply](../../../logs/season-automation-fixes-20261009/migration.log), [check](../../../logs/season-automation-fixes-20261009/migration-check.log), [rerun](../../../logs/season-automation-fixes-20261009/migration-rerun.log). |

All new tests used local disposable data and synthetic administrators. The browser rehearsal's first attempt omitted opening the Advanced editor's Competition section; correcting the script produced an uninterrupted passing run. The temporary browser database and runtime were removed and the owned PostgreSQL cluster stopped. Production was not accessed or changed. These checks exercise real transactions and browser requests with compressed fixture dates; they are not a month-long soak or a production deployment.

## Local reproduction and operations

Run `npm run check`, `npm run build` and the maintained server/admin/client test suites. Database tests require their explicit local URLs; the recorded full server run used `RELIABILITY_SQL_TESTS=1`, `MIGRATION_TEST_DATABASE_URL`, `RELIABILITY_TEST_DATABASE_URL`, `SEASON_TEST_DATABASE_URL` and `PROGRESSION_TEST_DATABASE_URL`, all targeting disposable loopback databases. Do not point these fixture suites at a live database.

`node server/scripts/season-migrations-local.cjs --run` rehearses upgrade and restore against the guarded local PostgreSQL 15 cluster on port 55439, using the native binaries named in the script. It creates and removes only uniquely named fixture databases. `node server/scripts/season-smoke-local.cjs --run` uses the fixed loopback runtime port 18360 and `capacity_season_runtime_verify` database, and requires the explicit fixture marker. The live fixture changes only its isolated season clocks to rehearse the full lifecycle. Both scripts without `--run` make no changes.

`docker/season-cron.sh` calls authenticated `_cron_seasons_v2` independently of ordinary progression, with an eight-second request timeout, three-second pause and `/tmp/season-heartbeat` health signal. The service is configured in dev, production, beta, capacity and WSL compose files; beta requires the `season` profile. Compose validation and shell syntax checks passed. Docker itself was unavailable for a container execution test, so the actual runtime rehearsal used the supported native binaries.

Admin season Settings exposes admissions, application, grants, delivery, UI and publication controls with revision checks and audit reasons. Publication requires the core controls and a fresh worker heartbeat. Start with delivery disabled for a private rehearsal. A UI/admissions pause leaves accepted-source capture and permanent ownership available. Inspect season jobs, participant/source/ledger support data and private cases before retrying work. Pause admissions before retiring a referenced topic; frozen scoring/topic-policy edits are rejected while published seasons depend on them. Global rank/catalogue edits cannot rewrite frozen seasonal rewards.

## Evidence and fixtures

Use an isolated local environment for destructive fixtures and a restored, access-controlled database for migration rehearsal. Synthetic participants are identified as fixtures and excluded from genuine competition statistics. The owner's maxed visual account is useful for rendering, but cannot prove qualification, ordinary earning or a viable player population.

Create a deterministic fixture with at least 12 eligible human accounts, new and established accounts, a reviewed QA account, multiple supported topics, a disallowed mode, ordinary cosmetics and a previous season. Include natural wins/losses/draws, a legitimate forfeit, a pre-play cancellation, a server fault, a repeat pair at its cap, concurrent results, and a delayed completion. Freeze its expected standings, qualification and rewards independently of the implementation's query.

Add generated/permuted sequences to verify that duplicate delivery and worker ordering cannot change the intended outcome. A read of the same projection twice is not independent reconciliation: rebuild from the seed, immutable admissions, accepted facts, moderation decisions and the published rules.

For every release gate, record the source/build revision, migration/schema version, configuration hash, fixture identity, environment, exact command or journey, result, and supporting output. Mark skipped checks, browser emulation and real devices accurately.

## Contract and lifecycle acceptance

| ID | Case | Required outcome |
| --- | --- | --- |
| L01 | Save, reload, duplicate and publish a draft | Values round-trip; duplicate has new identity and no old participants/results; publication pins a valid revision |
| L02 | Two admins publish overlapping schedules concurrently | At most one conflicting schedule succeeds; rejected editor retains input and receives a useful conflict |
| L03 | Same operation ID retried, including after a committed timeout | Same body returns the recorded result; different body conflicts; no duplicate season or audit action |
| L04 | Invalid dates, malformed rules, unknown enum/fields, inconsistent rank/reward definitions | Server rejects each directly, independently of form validation |
| L05 | Activate on time; retry; race a coordinated ranked reset; recover inside/outside start tolerance | Single seed snapshot and actual start; reset/activation guard serializes; no backdating; excessive delay requires explicit pre-admission reschedule |
| L06 | Admission just before, exactly at and after cutoff; request waits on a lock across cutoff | Database time after lock decides; exactly-at/after cutoff cannot gain a seasonal admission |
| L07 | Pause/resume admissions during live matches | New admissions follow the switch; existing results still capture and settle; dates remain fixed |
| L08 | Published configuration or dependent topic/reward edit | Frozen competitive content stays effective; forbidden edits reject with impact detail; safe presentation revision is audited |
| L09 | Previous season unresolved, grants still pending, or next start missed | Competitive evidence blocks successor activation; old grant delivery alone does not; delayed start is explicit |
| L10 | Cancel scheduled/active season; archive finalized season | No ordinary rating reset or loss of history/owned items; published cancellation and compensation rules remain truthful |
| L11 | Old client, old RPC and old completion snapshot | Truthful unavailable/update state when needed; legacy matches recover without inferred seasonal membership |

## Rating, qualification and fair-play acceptance

| ID | Case | Required outcome |
| --- | --- | --- |
| S01 | Carry/soft seed boundaries, negative offset and rating limits | Integer formula matches published examples; no ordinary MMR write |
| S02 | Account joins late or receives an ordinary tournament bonus after activation | Existing activation seed stays fixed; genuinely new account gets base; no imported post-start gain |
| S03 | Natural win/loss/draw, legitimate forfeit, no-show, server fault and unused overtime questions | Outcome matrix matches the backend contract; no unplayed question or cancelled-game credit |
| S04 | Duplicate source, conflicting source hash, partially completed ordinary effects | Apply once or hold for review; both seasonal participants remain atomic and ordinary receipts remain consistent |
| S05 | 19→20 qualifying games, 4→5 opponents, low answer completion, natural loss/draw | Qualification requires both thresholds and correct engagement; eligible losses/draws count; correct-answer percentage is irrelevant |
| S06 | More than 64 distinct opponents | Exact new-season count remains correct; old qualification storage is not overwritten |
| S07 | Concurrent pair admissions at cap, pre-play cancellation, forfeit and UTC midnight | Stable published rated/unrated status for both players; slots serialize; no retroactive promotion; admission date determines the day |
| S08 | Floor/ceiling clamp with out-of-order results | Processing/replay respects admission order; ledger delta is the actual clamped change; peaks and balances agree |
| S09 | High seed with no rated play; attained tier followed by losses | Seed alone yields no earned tier; valid earned peak persists; competitive entitlement still requires qualification/finalization |
| S10 | Equal-rating qualified players and rank-band cutoff ties | Top, near-self, own position, final board and awards share the same rank; stable IDs only order display |
| S11 | Too few qualified players for placement awards | Published minimum-field rule suppresses placement rewards only; participation/tier rules remain effective |
| S12 | QA account, integrity hold, disqualification and release | Correct eligible population and rank recomputation; private evidence stays private; no automated shared-IP ban |
| S13 | Invalid early result corrected after later clamped results | Append decision and rebuild affected projections in order; do not merely subtract an old nominal delta |
| S14 | Bot/practice/friend/tournament and mismatched topic scope | No seasonal effect; existing mode-specific XP/MMR behavior remains intact |

Example independent assertions: with base 1,000, source 1,600 and carry 50%, the seed is 1,300. Source 901 with the same values produces 951 because the negative half is truncated toward zero. A rating of 10 with floor 0 and nominal loss 30 records an actual delta of −10. Shared places for ratings 1,500, 1,500, 1,470 are 1, 1, 3 after eligibility filtering.

## Recovery, closing and rewards

| ID | Failure or transition | Required outcome |
| --- | --- | --- |
| R01 | Runtime crash before/after admission commit and before/after first question | Retry recovers the same admission or a terminal cancellation; no phantom extra slot or invented loss |
| R02 | Crash before/after accepted-completion capture | Ordinary accepted facts and seasonal source are present together or absent together; retry reuses the original completion time |
| R03 | Crash between ordinary receipts and seasonal projection | Durable work remains discoverable; matched receipts permit one application; conflict remains reviewable |
| R04 | Two workers, deadlock retry, lease expiry and stale worker resume | Atomic effects and fenced commits; a superseded worker cannot advance a job |
| R05 | Finish inside deadline but apply after outage, cutoff or next season | Original season receives the fact; current-season qualification/rating is untouched |
| R06 | Abandoned or genuinely late match, unresolved review, source-capture/finalizer race | Finalization waits for explicit terminal evidence and uses a lock barrier; no silent dropping of pending work |
| R07 | Crash during sealed-outcome generation and entitlement preparation | Resume the same immutable revision; public finalized state appears only when the complete outcome is available |
| R08 | Grant committed, response lost, worker retries, owner opens two devices | One durable entitlement/grant identity; no duplicate item or need to race a claim |
| R09 | Change XP epoch, close/archive season, hide season entry point, restart runtime | Seasonal items remain owned and render/equip correctly alongside progression items |
| R10 | Earn the same underlying cosmetic through multiple legitimate origins | Revoking one invalid origin preserves ownership through the others; existing equipped IDs remain compatible |
| R11 | Correct a finalized result and later restore an entitlement | New outcome revision and visible notice; same item identity reused; newly owed items delivered; invalid origin corrected without unrelated loss |
| R12 | Inbox retry, push timeout, disabled notifications and long-offline player | Item ownership remains correct; inbox deduplicates; provider uncertainty is recorded; no false exactly-once push claim |
| R13 | Rebuild derived standings from canonical history | Balances, qualification, earned peak, final eligibility and expected entitlements reconcile exactly |

Inject faults at actual commit boundaries, not only before a mocked function call. SQL tests must execute the relevant transaction, constraints and locks against the supported PostgreSQL version. Test the Nakama/SQL bridge separately because it is not one cross-system transaction.

## Player and admin acceptance

| ID | Journey | Required outcome |
| --- | --- | --- |
| U01 | Home → season → eligible ranked game → result → season | One clear entry path; correct season context; result updates without resetting match timing or replaying effects |
| U02 | New, qualifying, qualified, capped, paused, settling, final and cancelled personas | Main action and explanation match returned state; no fictional place, ownership or success |
| U03 | Top/near-self, paging, refresh and snapshot expiry | Stable rows/scroll; no mixed versions or duplicates; stale state remains usable during refresh |
| U04 | Switch account, language, tab or season with in-flight responses | Old/private responses cannot replace the new screen; logout removes private cached data |
| U05 | Reward preview → final grant → Collection → equip → public profile | Real crop/asset and explicit ownership; equip persists; private eligibility evidence is not exposed |
| U06 | Historical deep link, Back, reconnect and correction notice | Correct explicit season and revision; working navigation and preserved history |
| U07 | Slow/offline/error/empty/loading responses | Distinct truthful states, no full-screen flash on ordinary refresh, no infinite spinner or fabricated empty success |
| U08 | English/Uzbek, 320/390/430 pixels, landscape, desktop and large text | Primary action remains reachable; names/numbers/reasons do not clip or create accidental nested controls |
| U09 | Keyboard, screen reader, contrast, reduced motion and missing asset | Labelled operable controls, correct focus, usable fallbacks, no countdown spam or forced celebration |
| A01 | Draft editor, persistence, preview, revision conflict and publish | Actual persisted values and exact reviewed version; stale preview identified; no hidden default that changes the contract |
| A02 | Low-privilege account invokes every mutation directly | Server denies unauthorized actions even with a hand-crafted request; public/owner/admin fields stay separated |
| A03 | Pause, reschedule, cancel, review, finalization retry, grant retry, correction | Scope and effects match the permitted operation; reason/audit/job survive reload and timeout |
| A04 | Operator investigates "this match/reward is missing" | Bounded source, receipt, eligibility and job evidence explains the state; no manual SQL repair needed |
| A05 | General admin change affects a published dependency | Explicit impact validation prevents silent policy or asset drift; emergency retirement has a defined notice/pause path |

Capture the three principal player screens and the admin publish/operations screens using actual components, not separate static drawings. Include a normal new account as well as a fully rewarded fixture. Browser viewport checks are not proof of real Telegram iOS/Android behavior; record those device journeys separately before a broad release.

## Preserve already working behavior

The October 7 challenge-start work established relevant browser coverage for the first-round portrait transition, saved-challenge creator/recipient, ranked/practice transitions, all 15 saved rounds, ongoing point/streak effects, reading boundaries, overtime, result actions and reduced motion. Its evidence is under [challenge-start verification](../../../logs/challenge-start-20261007/browser-tests.log). It is a historical baseline, not a season-test result.

Run the corresponding maintained tests after match/result or shared UI integration: `match-feedback.browser.cjs`, `match-sequence.browser.cjs`, `saved-challenge.browser.cjs`, plus the relevant existing progression, profile, tournament, authentication and notification tests. Add a season result while a match celebration is active and confirm that the season response neither cancels nor replays it. Confirm the first question never exposes the offline opponent-turn layer.

Protect existing ordinary rating paired receipts, qualification cohorts, saved challenge secrecy, progression epochs, topic XP, equip selections, user-uploaded media, moderation, administrator settings and other application routes. A new season flag must not become a global gameplay switch.

Current repository gates for the implementation include:

```sh
npm run check
npm run build
npm run test:server
npm --prefix admin test
npm --prefix client run test:tournaments
```

Run the relevant client Node/browser suites with their documented harness configuration and extend the existing runners for the new season tests. SQL reliability tests require an explicit disposable/local database configuration; use the existing helper safeguards and enabled test flags. A skipped database suite is not a pass. Do not run the root `test:production` script merely to check documents: it also starts services and runs migrations.

These gates apply to the implemented feature. Consult the evidence above for completed checks and the release section for checks that require the target infrastructure or real devices.

## Performance and capacity

Measure on an isolated environment with the intended schema/runtime and representative account/match counts. Do not infer production capacity from a tiny fixture, run load against the shared VPS as part of planning, or invent throughput figures.

- Measure activation snapshot duration, lock time, rows, database memory and storage growth. Timeout must roll back cleanly without a half-active season.
- Measure admission overhead and lock contention for a busy pair and many independent pairs. Revalidate the proposed p95 target below 100 ms under the declared test load.
- Measure cached board/overview reads against the proposed p95 target below 300 ms. Inspect plans and bounded payloads, normally below 50 KB and capped at 100 KB.
- Measure snapshot generation, retention and cleanup while users paginate. Retain every unexpired cursor's version; the version-count bound must agree with refresh frequency and TTL.
- Measure source backlog, accounting throughput, finalization, entitlement generation and grant delivery with killed/restarted workers. The proposed two-second/50-small-effects worker budget needs evidence, not assumption.
- Check that background season work does not degrade answer submission, saved-challenge response time, ordinary progression processing or other applications sharing infrastructure.

Capture p50/p95/p99, error rate, concurrency, dataset size and environment with each result. If budgets fail, fix the query/batch/index or reduce the supported pilot population before activation; do not hide delays behind a successful status.

## Migration and controlled release

1. **Local contracts and visual fixtures.** Finalize supported rule values and DTOs. Verify normal and boundary examples, then implement against the acceptance cases. Keep live-season availability off.
2. **Additive schema and rehearsal.** Allocate the next migration numbers, preserve deployed checksums, test fresh and upgraded databases, and verify rollback does not require dropping written facts. Legacy rows remain labelled legacy. Record backup/restore proof on the rehearsal environment.
3. **Compatible runtime and worker.** Deploy support for the new tables, frozen context, capture and operations before allowing admissions. Verify schema readiness, authorization, pending-work visibility and disabled-feature behavior. Existing matches must finish under their original policy.
4. **Inventory and consumers.** Install permanent ownership, versioned catalogue/rendering, player/admin DTOs and client handling before promising items or displaying functional season controls. Verify the old-client fallback and cached-asset behavior.
5. **Private complete-season rehearsal.** Use isolated fixture accounts and short controllable clocks in the test environment to exercise start, qualification, cutoff, settlement, corrections, awards, archive and successor activation. Suppress real notification campaigns. Do not expose fixtures as real competitors.
6. **Review the actual public draft.** Preview current eligible activity, seed distribution, question readiness, thresholds, artwork and reward obligations. Verify no synthetic account is in the eligible pool. A technically valid configuration is not evidence that players can attain its goals.
7. **Controlled publication and observation.** Deployment and publication are separate actions. The implementation request does not activate a public competition. Publish only the concrete verified rules, observe a small normal-player/device pilot, and then expand visibility after its full lifecycle succeeds.

When a release is authorized, prepare one tested build and batch the verified changes. Record the release's resource use and deployment duration; do not promise that backend/schema/worker delivery is as cheap or quick as a client-only asset update. Leave unrelated VPS services and configuration alone.

## Rollback and incident behavior

The first response to a season-specific incident is to pause new seasonal admissions, preserve accepted results, and identify whether application, board presentation, finalization or delivery is affected. Do not erase evidence or stop capture for already admitted matches.

UI visibility, new admissions, projection processing, finalization and delivery have separate controls. A UI rollback can hide the entry point while compatible runtime/capture and permanent ownership remain available. An application pause retains source facts for recovery. A delivery pause retains owed entitlements.

After new admissions exist, rolling back to a runtime that does not understand their sources is unsafe. Keep a compatible recovery runtime/worker, deploy a forward fix, or cancel explicitly under the published contract. Do not call the coordinated global ranked reset, delete new tables, reuse old `rewards_distributed` flags, or clear receipts as an incident shortcut.

Preserve outcome revisions and notify players of relevant public corrections. If newly owned cosmetic rendering fails, keep ownership and an appropriate fallback while fixing presentation. Hiding a season cannot revoke a player's item.

## Launch and pilot success

Release requires: a complete rehearsed lifecycle; no unresolved duplicate/missing accounting; preserved ordinary-game regressions; approved visual states in both locales; working admin operations; privacy/permission checks; compatible old-client behavior; capacity evidence; and an executable recovery path. Real device checks still need recorded evidence where browser automation cannot provide it.

Monitor eligible participants, qualification rate and time, distinct-opponent availability, repeat-cap frequency, queue times, natural completion, return rates, reviewed/corrected cases, oldest pending result, finalization delay, grant delay, missing/duplicate grant reconciliation and support incidents. Segment fixture accounts out. Set operational alert thresholds from measured rehearsal timing and the actual published deadlines, not arbitrary red/green indicators.

Review the pilot as a learning product: did players understand the rules, find attainable goals, complete useful practice and return voluntarily? A small uncontrolled pilot cannot prove causal retention improvement. Use the evidence to adjust the next draft; never silently rewrite the completed season.
