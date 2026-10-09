# Continue here — October 10, 2026

## Current production release

**Live:** `bk-20261010-season-operations`, runtime `1.0.0+b709956c3a6c0f05`, with migrations through 165 (164 verified files). Read [the October 10 deployment and recovery record](VPS-DEPLOYMENT-2026-10-10.md) for the active Compose overlay, both environment files, backups and rollback boundaries. Season setup automation, online-final calendars, tournament operations and setup recovery are deployed. Both competition workers are healthy. Public browser/API checks and all 545 frontend artifact hashes passed; existing data and 34 unaffected containers were preserved.

Season service controls remain disabled and publishing the first competition remains an explicit administrator action. Deployment did not transfer local drafts or activate AI. The GitHub follow-up records this release's source, tests and deployment notes on the private repository's `production` branch; source pushes do not deploy the VPS. Preserve unrelated VPS services and settings. Physical Telegram device acceptance and production-scale load remain untested. The dated checkpoints below are historical; use the October 10 record for current operations.

## Previous deployment and UI work — September 24

The September 24 player/admin UI below was deployed as
`bk-20260924-01`. Read [the UI deployment record](VPS-DEPLOYMENT-2026-09-24.md)
for that release's Compose overlay and rollback. All 248 frontend files matched;
22 staged and 22 public browser checks passed. The 39 other existing containers
were unchanged. Nakama/runtime/worker mounts and `.env.runtime` still use
`bk-20260923-01`; keep that directory. The GitHub `production` branch is synchronized
with this deployed UI and its verification/recovery notes.

The subsequent gameplay pass preserves the owner's original arena design and
adds answer/color effects, timer motion, score-bar charging and streak feedback.
The alternative layout was explicitly rejected and removed. Read
[the match effects notes](MATCH-EFFECTS-2026-09-24.md) before changing gameplay UI.
Verification: 187 client unit tests, 37 targeted browser checks, lint/build and a
complete local five-question practice session. This pass was done without agents.
The follow-up makes questions Nunito 800 and gives vertical score bars shaded
fills, marked tracks, fixed-thickness glowing edges and full-track point sweeps.
It preserves the existing layout and score-color meaning; 24 relevant browser
checks, client lint and build passed. See the same match effects notes for details.

Client motion/mobile polish, topic contrast/actions and admin tournament editor
improvements are implemented and verified locally for the owner's first test.
Frontend checks passed: **185 client tests, 113 admin tests, 73 unique browser
tests**, lint and both production builds. Read the [September 24 UI delivery
notes](CLIENT-MOTION-MOBILE-2026-09-24.md). These UI changes are deployed in the
September 24 frontend release and included in the current GitHub source.
The local player is on port **5200**, admin
on **3001**, and Nakama on **7350**. Inspect `npm run local:status` before restarting
services. The local practice smoke completed all five questions with no browser
errors; no server timing/schema changes are part of this UI pass.

## Backend checkpoint — September 23

The following records the backend deployment. The September 24 frontend overlay
above supersedes its player/admin images and operations command.

The September 23 application was deployed to the **standalone** VPS as `/home/quizup/releases/bk-20260923-01`: [player](https://app.quizupuz.chat), [admin](https://admin.quizupuz.chat), [API](https://api.quizupuz.chat). The [September 23 deployment and recovery notes](VPS-DEPLOYMENT-2026-09-23.md) describe that historical release. Nakama was **3.21.1**, with application runtime **`1.0.0+da1ea5ce83c6c9cd`** and the regular five-tick match loop. All **100 migration files** were verified, including new migrations 093–101. At deployment, production retained **442 users, 27,520 questions, 62 topics and two tournaments**; these are dated counts.

The live runtime is mounted from the current release directory. Only standalone services changed; **34 unaffected containers** retained their IDs/start times, and shared proxy routes stayed unchanged. Tournament, progression, notification and AI maintenance workers are present; AI generation remains disabled with its kill switch active. Backend/worker authentication now uses a separate private service key in the release's `.env.runtime`; operations require both environment files shown in the deployment record. Backups, artifact hashes, browser checks and recovery instructions are recorded there. The repository checkpoint lives on the existing private [GitHub production branch](https://github.com/Ikb0l/beneficial-knowledge/tree/production); check its latest commit and CI run. A GitHub push does not deploy to the VPS.

The release includes tournament lifecycle/readiness/results/reward fixes, trusted answer receipt timing, delayed-question deadline correction, progression recovery, admin job/reset handling, analytics ingestion and player session/store fixes. Acceptance also fixed nullable question explanations and reading ranked-reset status before any coordinated reset exists. Question-bank replacement remains outside scope.

Release verification passed **533 server tests** (54 opt-in skips), **112 admin tests**, frontend checks/builds, seven functional groups on a restored production database, and **22 live browser checks**. A stable player session completed all 32 RPC requests successfully. The local 2,500-match experiment used different resources and an experimental lean bundle; it is **not a capacity guarantee for the shared four-CPU, 4 GB VPS**. See [capacity results](capacity-test-2026-09-23.md).

The implementation checkpoints below preserve their original validation results. Older “VPS unchanged” statements are historical and are superseded by the September 23 deployment.

## Earlier implementation checkpoints

### September 20 topic artwork

Topic image uploads and the scalable topic library are now implemented. Admins can upload, crop, preview and reuse their own images; players see the saved artwork across topic surfaces. The library uses compact rows, pagination, global search, filters and group drill-down. Portable backups retain image bytes. Read [topic artwork delivery notes](CATEGORY-ARTWORK-2026-09-20.md) for limits and operations.

Migration **092** is applied locally (**91 files verified**). Existing **1,171 questions and 13 topics** remain unchanged. Current verification: **96 admin tests, 456 server tests, two PostgreSQL tests and 18 browser checks passed**; the general server suite skipped 46 environment-gated tests. Builds and checks pass. Backups and screenshots are under `logs/category-media-20260920/`. Local URLs remain player `http://127.0.0.1:5301`, admin `http://127.0.0.1:3102`, API `http://127.0.0.1:17450`. The temporary verification services are stopped. Work was done without agents. This implementation is included in the September 20 VPS release and GitHub synchronization.

### Previous publishing overhaul checkpoint

The admin publishing overhaul is implemented locally: recoverable question drafts, revision conflict review/history, real player previews, durable JSON/CSV/XLSX/image-ZIP imports, immutable filtered/selected/full exports, bulk archive/restore, topic workspaces, and guided tournaments with validated/frozen content and bot policy. Topic timing inherits the global setting unless explicitly overridden. See [admin publishing delivery and operations](ADMIN-PUBLISHING-WORKSPACE.md).

Migrations 086–091 are applied to the local `bk_community` database (90 migration files verified). Existing content fingerprints are unchanged: **1,171 questions and 13 categories**. The player is at `http://127.0.0.1:5301`, admin at `http://127.0.0.1:3102`, and Nakama at `http://127.0.0.1:17450`. Backups, screenshots and acceptance logs are under ignored `logs/admin-implementation-20260919/`; the two temporary verification servers were stopped. VPS and GitHub have not been updated for this work.

Validation: builds and lint pass; 85 admin tests and 453 server tests pass (45 environment-dependent server tests skipped). Dedicated PostgreSQL checks passed for publication/export/media retention and atomic tournament starts (10 checks). Fifteen browser acceptance checks and five final local smoke checks pass. This work used no agents.

Image questions are now implemented through admin upload/edit/preview, authenticated immutable media storage, live match rendering, reconnects, reviews and report evidence. Four image-question answers use a compact two-column layout; the server still releases answers after exactly two seconds. Migration 085 is applied locally (84 files verified). See [image question delivery notes](QUESTION-IMAGES-2026-09-19.md) for limits, contracts and verification. This work was done without agents.

Community discovery now uses compact topic artwork and suggestions between posts. Pull-to-refresh replaces the toolbar reload icon; menu and language selection use accessible sheets. Interests/settings have searchable selections, explicit privacy controls and a sticky save action. The redundant Community shortcut is removed from Friends. Match results now show inline XP on the dark arena and a full-size Back to topic action. This follow-up was done without agents; see the discovery refinement section of [the delivery notes](COMMUNITY-PHOTOS-MATCH-MOTION-2026-09-19.md).

Activity now opens Community, while the top bell on Home and Community opens the dedicated Notifications inbox. Existing community links remain compatible. This navigation follow-up was handled without agents.

The latest follow-up adds community photo posts and the redesigned social feed, plus lightning match/results animations and fixed two-second reading. Read [the photo and match delivery notes](COMMUNITY-PHOTOS-MATCH-MOTION-2026-09-19.md) for contracts, limits, verification and current local URLs. Migrations 083–084 are applied locally (83 files total); the player is on port 5301 and admin on 3102.

Topic communities and social discovery are now implemented locally: player feeds/posts/comments, interests and privacy, admin moderation/policies/restrictions, transactional data and durable Activity delivery. Read [the community delivery and verification notes](COMMUNITY-DELIVERY-2026-09-19.md) first, then [the September 19 reliability report](PRODUCTION-FIX-REPORT-2026-09-19.md). Both sets of application changes are local and uncommitted; preserve them together. Two high-reasoning agents assisted with the owner's authorization.

This session did not deploy, push to GitHub, reset data, or change production accounts. Community is disabled by default until an administrator enables it after release. Local QA used isolated PostgreSQL/Nakama and player/admin browser sessions; the delivery notes distinguish those checks from remaining real-device/production verification.

The September 14 checkpoint below is historical. Its statement that local source matches the deployed release and its proposed next feature no longer describe the current checkout. Topic communities were subsequently selected by the owner and implemented. Existing question-bank rebuild/reset and unrelated gated workflows remain deferred.

## Previous deployed checkpoint — September 14

This is the current handoff. Dated delivery documents preserve earlier checkpoints; their old “local only”, “XP paused” and September 9 release instructions do not describe the current project. Read [next steps](NEXT-STEPS-2026-09-14.md) before beginning new feature work.

## Current checkpoint

- **Application source checkpoint:** `be7489ac5b3633f0db7e0828242ce7fa6f5da17e` on the default `production` branch of private repository [Ikb0l/beneficial-knowledge](https://github.com/Ikb0l/beneficial-knowledge/tree/production). Later handoff-only commits do not change the deployed application.
- **GitHub verification:** [CI run 34791743634](https://github.com/Ikb0l/beneficial-knowledge/actions/runs/34791743634) passed server, client and admin checks. All 196 changed/new application and documentation files were committed. The staged secret scan passed.
- **Production:** [player](https://app.quizupuz.chat), [admin](https://admin.quizupuz.chat), [API](https://api.quizupuz.chat). Latest deployed release: `/home/quizup/releases/bk-20260914-01`.
- Local application files matched the tested deployment snapshot; live frontend artifacts and backend runtime passed checksum checks. Environment settings and database contents are intentionally separate. Git does not contain production secrets, uploaded user media, database copies or ignored QA logs.
- No new application implementation is in progress at this handoff. The last completed operations were production deployment, the owner's account unlock and GitHub synchronization. The current request records the next work; it does not implement the proposed features.

## Delivered — preserve these features

| Area | Current behavior |
| --- | --- |
| Progression | Overall XP/levels, topic XP/levels, Journey, 30 achievement tiers, milestone rewards, earned/equipped titles/frames/covers, history, public showcase and privacy controls. Backend ledger, duplicate protection, admin corrections/publication/diagnostics and a dedicated progression worker are live. |
| Profile editing | Saved game name, bio, country, avatar presets, uploaded/cropped avatar and cover. Atomic saves, revision protection and persisted public images; identity is independent of Telegram defaults. |
| Profile presentation | Centered ivory owner profile. Public/searched profiles retain full-background composition, their own image or fallback, medal pins, equipped title, gold achievement ribbon and a light achievement gallery. Lower profile sections have responsive gutters. |
| Match presentation | Match-found bolt/seam/player panels, round slate, question-first reading for two seconds, then animated options and the full configured answer timer. Admin timing settings, reconnect state and older-client compatibility are preserved. |
| Social/chat | Search, friends, requests, blocking, directed following, challenges and persistent mutual-friend chat via Nakama-backed services. Replies, edits/deletions, personal removal, organization, search, drafts, emoji, reactions and curated stickers are delivered. |
| Other core flows | Ranked/practice/bot play, tournaments and recovery/admin tools, rankings/current season, topic following, Activity, match history/review, reports/moderation and account entry/settings. |

Bot/practice participation can award eligible progression, subject to the documented secondary-mode rules and limits. Human-win and tournament-specific achievements have their own eligibility. Read the [progression contract](plans/progression/CONTRACT.md) and [administrator guide](PROGRESSION-ADMIN.md) before changing these rules.

## Owner's maxed test account

**Ikboljon @ikbolj0n**, production account `b70a9e07-2a62-4d3e-b3a5-e7a7db865e83`, was explicitly maxed by request for visual testing:

- 2,551,920 XP / overall level 100; all 62 topic tracks at level 50.
- All 30 achievements and 21 reward definitions / 265 instances, including topic title variants.
- Lifelong Learner title and Centennial frame equipped; Tournament Champion, Curious Explorer and Clean Sweep featured. Achievement collection visibility is public; existing cover choice and uploaded media were preserved.
- Verified through production RPCs and another player's browser: three medals, title, ribbon, collection access and achievement detail. A rolled-back next-award check confirmed unlocks persist during ordinary gameplay.

This is **synthetic test progression**, not real performance. Do not use it for ordinary-user progression/retention measurements. Do not automatically reset it: the owner intends a future reset, but has not requested executing that reset now. Administrative history correction can recompute counters from genuine evidence and remove synthetic achievements. The restricted deployment backup contains the original account snapshot and audited fixture record; see [deployment details](VPS-DEPLOYMENT-2026-09-14.md).

## Next session

1. Review the owner's unlocked achievements/rewards on the real Telegram phone UI and as another player. Address concrete feedback without replacing the approved profile layouts again. Browser/SDK verification is complete; real Telegram iOS/Android testing remains outstanding.
2. The recommended next major feature is **practice from mistakes with a personal review queue**. Subsequent proposals are daily/weekly missions and a complete season lifecycle with rewards. Scope and completion criteria are in [the next-work plan](NEXT-STEPS-2026-09-14.md). These are recommendations, not already implemented or newly selected features.
3. Keep database/question-bank rebuilding for the owner's later content phase. Do not spend the next feature pass fixing questions that the owner plans to replace. New feature verification should use isolated fixtures.

## Working preferences

- Work autonomously without optional confirmation questions. The owner authorized GPT-6 Sol agents with xhigh reasoning for the audit/fix work. Follow the current task's delegation instructions and preserve unrelated settings and applications.
- Provide concise progress updates during work. For a substantial implementation, give occasional percentages against an explicit scope; do not imply the entire product is finished.
- Prioritize complete player/backend/admin journeys. Avoid filling every screen with small cards and generic icons. Preserve the reference-based typography, art, animation and accessibility/reduced-motion behavior.
- Main navigation remains Home / People / Play / Topics / Activity. Progression stays integrated with it and returns with one Back. Preserve EN/UZ and small-screen spacing.
- Owner and searched-player profiles deliberately have different approved compositions. Preserve custom photos, covers, titles and visibility rules across both.
- Keep the original gameplay sounds. Match timing is server/configuration controlled; decoration must not shorten answering time or delay a newer question.
- Question cleanup/replacement, database reset, AI activation and a Nakama engine upgrade remain deferred. The private service key separation is already deployed; avoid unrelated credential changes. Topic communities are implemented. General chat attachments/voice and further discovery extensions require separate scope.

## Workspace and local operation

Current workspace: `/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowlede/beneficial-knowledge`.

The current checkout's WSL launcher and private environment are documented in [LOCAL_WSL.md](../LOCAL_WSL.md): player `http://localhost:5200`, admin `http://localhost:3001`, Nakama API `http://localhost:7350`. Inspect actual processes and configured mounts when resuming; services may not survive a machine restart. Docker and the local WSL app stack were started during the September 24 UI work. The earlier GitHub synchronization did not start them.

Older notes reference a separate beta checkout on ports 5201/3002/7360 and temporary verification stacks. Confirm paths before using those historical commands. The September 23 isolated deployment rehearsal containers, networks and database volume were removed; backups and verification evidence were retained. Private login fixtures and generated logs stay outside Git.

Build/check entry points are the existing package scripts: `npm run check`, `npm run build:client`, `npm run build:server`, `npm run build:admin`; client tests use `node --test tests/*.test.cjs` from `client`, server/admin use their `npm test`. Select checks for the actual change. A backend rebuild does not reload a running Nakama runtime; inspect active matches and the correct mount before restarting the relevant service. Production preparation uses locked dependencies and environment-specific builds.

## Production continuation and recovery

- SSH: configured alias `ssh quizup-vps` uses key login. Credentials remain outside Git and this document.
- Images: `bk-client:20260923-01`, `bk-admin:20260923-01`; runtime bind mount: `/home/quizup/releases/bk-20260923-01/server/build`.
- Runtime SHA256: `3a1d488368aafe884c61c2399020afa48da6704f678d14cc9dbd49f4d480571d`.
- Release override: `/home/quizup/releases/bk-20260923-01/compose.release.yml`; Compose project `docker`. Existing production environment/base Compose remain in `/opt/quizup/beneficial-knowledge`. Include the release's private `.env.runtime` after the base environment file; copy the exact command from the September 23 deployment record. Build from the current repository/release snapshot.
- Progression-v1 / xp-v1 / identity-v1 is active for 100% of players, with capture/application/UI/notifications enabled. Migrations 060–064 are installed. No historical XP was backfilled apart from the explicit owner's test fixture.
- Restricted backup: `/home/quizup/deploy-backups/bk-20260923-01`, with local private database copies. `rollback-ui.sh` restores the previous frontends while keeping the current runtime, private service key, schema and new writes. Do not restore an older runtime/database automatically after new writes; read the current recovery instructions first.
- Preserve the shared VPS's school services and other apps. Existing Caddy routing, including school paths under the app domain, must remain intact. No production action is needed just to resume local feature work.

## Historical verification and further reading

The September 14 deployed-source suites passed **403 server tests** (30 optional skips), **120 client tests** and **58 admin tests**, plus builds/lint and the documented browser/SDK cases. The final deployment verified 1,060 source files / 297 artifacts, healthy services, a restored full database backup and unchanged IDs/start times for 34 unaffected containers. Counts at cleanup were 436 users, 27,520 questions, 62 categories and two tournaments; these are dated observations, not permanent live counts.

Production checks covered a completed practice award, reading/answer timing, legacy clients, progression routes, image crop/save/reload and public profile media/showcase. A real phone pilot, 24–72-hour operational observation and a recruited human beta have not been completed. Earlier synthetic concurrency results are not production capacity or human-retention guarantees.

- [Current deployment and recovery](VPS-DEPLOYMENT-2026-10-10.md)
- [Historical deployment and owner test fixture](VPS-DEPLOYMENT-2026-09-14.md)
- [Next major work](NEXT-STEPS-2026-09-14.md)
- [Profile and match sequence](PROFILE-AND-MATCH-SEQUENCE-2026-09-14.md), [progression UI](PROGRESSION-UI-REDESIGN-2026-09-14.md)
- [Progression delivery](PROGRESSION-DELIVERY-2026-09-14.md), [specification](plans/progression/PLAN.md), [contract](plans/progression/CONTRACT.md), [admin guide](PROGRESSION-ADMIN.md)
- [Chat delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md), [screen/reference catalog](QUIZUP_2026_SCREEN_PLAN.md)
- [Beta runbook](BETA-RUNBOOK-2026-09-13.md), [synthetic rehearsal](BETA-REHEARSAL-2026-09-13.md)

Suggested next-session prompt: **“Read docs/CONTINUE-HERE.md and docs/VPS-DEPLOYMENT-2026-10-10.md. Resume from the deployed October 10 release, preserve the season service settings and existing data, and leave question-bank replacement and other VPS apps outside scope.”**
