# Standalone QuizUp deployment — September 14, 2026

The current local player, admin and Nakama runtime are live at https://app.quizupuz.chat, https://admin.quizupuz.chat and https://api.quizupuz.chat. Progression capture, application, UI and notifications are enabled for the full cohort. This supersedes the earlier local-only status in the progression and profile delivery notes.

## Release and scope

- Release source/artifacts: `/home/quizup/releases/bk-20260914-01`.
- Frontend images: `bk-client:20260914-01`, `bk-admin:20260914-01`.
- Runtime: `/opt/quizup/beneficial-knowledge/server/build/index.js`; SHA256 `dcd554011595d391bb45a219ede8c93e774f6e55f0f271c7dfcebfeb839395c7`.
- Backup/recovery: `/home/quizup/deploy-backups/bk-20260914-01` (restricted permissions).
- Existing production environment and base Compose files are unchanged. Release override: `compose.release.yml`; Compose project remains `docker`.
- Only standalone client/admin were recreated; standalone Nakama/tournament maintenance restarted. A dedicated progression worker was added. The 34 unaffected containers retained their IDs and start times, including standalone PostgreSQL/Redis and other applications. Proxy and school routing were preserved.

The source snapshot includes current tracked and untracked implementation files, rather than only Git HEAD. It excludes credentials, local environments, databases and QA logs. Public frontend files and backend runtime were checked against the frozen artifacts: 1,060 source files and 297 build artifacts passed checksum verification. Application code in the local working tree matches the release; deployment records were added afterward. Development endpoints/settings and database contents intentionally remain environment specific.

## Data and progression

The full production PostgreSQL dump was successfully restored into a disposable isolated PostgreSQL 15 container before migrations 060–064 were applied. All previous migration hashes were unchanged; the five new migrations passed repeat execution. No invalid indexes were found.

Users (436), questions (27,520), categories (62) and tournaments (2) were preserved through deployment and cleanup. Per-column question fingerprints confirmed content remained unchanged; live verification games updated only `times_shown`, `times_correct` and `average_answer_time_ms`, while progression assigned stable item IDs. Existing question-bank cleanup remains deferred.

The audited activation pinned progression-v1 / xp-v1 / identity-v1 at `2026-09-13T23:42:03.138406Z`, with all four flags enabled and cohort percentage 100. No historical XP was imported. The dedicated progression worker and client/admin/Nakama/PostgreSQL/Redis are healthy; no runtime error/fatal/panic entries were found after the switch during final verification.

## Verification

- Fresh server suite: 403 passed, 30 optional skips. Client: 120 passed. Admin: 58 passed. Builds and applicable lint checks passed.
- Latest profile/match/public-award browser regressions: 25 passed.
- Authenticated production browser checks covered player navigation, profile editor, Journey, Achievements, Rewards, History and admin progression/settings/reports/tournaments. No page errors or failed app responses were observed.
- A real completed production practice match awarded 197 XP and one achievement. Reading lasted approximately 2,000 ms and retained the full configured 56-second answer window. A legacy client received options in its first question packet.
- Actual production browser avatar/cover upload, cropping, atomic save, reload and image decoding passed. Another account saw the saved media and earned showcase ribbon/medal.
- Both temporary release-verification accounts were removed; no associated progression accounts remained.

Older open clients remain compatible: new sessions advertise `questionSequenceVersion: 2`; only opted-in sessions receive the reading packet, while all sessions receive released options. Reconnects retain the negotiated capability. Nginx image policy now allows Blob URLs used for profile media.

Evidence is retained locally in ignored `logs/vps-20260914-*` and remotely in release/backup reports. Real Telegram iOS/Android device testing and a human capacity pilot remain outstanding; browser/SDK results do not establish those claims.

## Owner's requested maxed test account

After deployment, the owner explicitly requested max XP and every unlock on **Ikboljon @ikbolj0n**, anticipating a later test-data reset. Account UUID: `b70a9e07-2a62-4d3e-b3a5-e7a7db865e83`.

A single account-scoped, audited transaction grants 2,551,920 overall XP (level 100), raises all 62 topic tracks to level 50, and seeds synthetic achievement counters sufficient for all 30 tiers. The normal catalogue unlock function grants all 21 reward definitions / 265 instances (including topic title variants). Overall and topic ledger entries record the grant; it is explicitly an owner-authorized test fixture, not gameplay evidence. Core profile metadata, uploaded media, rating and match results are untouched.

The Lifelong Learner title and Centennial frame are equipped; Tournament Champion, Curious Explorer and Clean Sweep are featured. Achievement collection visibility is public for profile inspection. The existing cover selection remains unchanged; all covers can be selected from Rewards. This fixture does not change default rewards for other users or auto-grant new future catalogue items.

The transaction passed a rollback rehearsal and an idempotent repeated execution before commit. Fixture request ID: `owner-max-collection-20260914-01`; audit operation: `owner_test_max_collection`. Original account progression/media metadata are retained privately in the release backup, together with `admin-max.sql` and `admin-max-result.json`. Local verification evidence uses `logs/admin-max-20260914-*`.

Ordinary gameplay increments these test counters, so unlocks persist. An administrative history correction can rebuild counters from actual evidence and remove synthetic achievements; use the saved test-fixture record when resetting this account. Do not treat its achievement counts as real player performance.

## Recovery after activation

The prepared backup `rollback.py` distinguishes pre-activation rollback from post-activation recovery. Progression is now active: it retains the compatible runtime, captured facts and additive schema while disabling progression application/UI/notifications through an audited publication. Do not roll an active progression epoch back to the older runtime. The pre-activation old-image/runtime restore branch is historical and no longer the appropriate recovery path.

No database reset, credential rotation, Git push or change to another application was performed.
