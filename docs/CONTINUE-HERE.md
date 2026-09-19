# Continue here — September 20, 2026

## Latest deployed checkpoint

The complete local application is now deployed to the **standalone** VPS as `/home/quizup/releases/bk-20260920-01`: [player](https://app.quizupuz.chat), [admin](https://admin.quizupuz.chat), [API](https://api.quizupuz.chat). Read [September 20 deployment and recovery notes](VPS-DEPLOYMENT-2026-09-20.md) before server work. All 91 migrations are verified; community reading/writing is enabled with moderation and privacy defaults preserved. Production still has 436 users, 27,520 questions, 62 topics and two tournaments. The owner's max-level collection remains intact.

The live runtime is mounted from the **new release directory**, not the old `/opt/.../server/build`. Only the standalone services were updated; 34 unaffected containers retained their IDs/start times. The shared proxy gained one exact `/admin-preview` route so the real question preview reaches QuizUp without changing school routes. Backups, final browser checks, artifact hashes and recovery instructions are recorded in the deployment notes. The release source and handoff are synchronized through the existing private [GitHub production branch](https://github.com/Ikb0l/beneficial-knowledge/tree/production); use its latest commit and CI run for the repository checkpoint.

The implementation checkpoints below preserve their original local validation results. Their old “VPS unchanged” statements are historical and are superseded by this deployment.

## Latest implementation work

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

- Work autonomously and **without agents** unless the owner changes that instruction. Make routine decisions without optional confirmation questions. Preserve unrelated settings and applications.
- Provide concise progress updates during work. For a substantial implementation, give occasional percentages against an explicit scope; do not imply the entire product is finished.
- Prioritize complete player/backend/admin journeys. Avoid filling every screen with small cards and generic icons. Preserve the reference-based typography, art, animation and accessibility/reduced-motion behavior.
- Main navigation remains Home / People / Play / Topics / Activity. Progression stays integrated with it and returns with one Back. Preserve EN/UZ and small-screen spacing.
- Owner and searched-player profiles deliberately have different approved compositions. Preserve custom photos, covers, titles and visibility rules across both.
- Keep the original gameplay sounds. Match timing is server/configuration controlled; decoration must not shorten answering time or delay a newer question.
- Question cleanup/replacement, database reset, AI activation, Nakama upgrade and credential rotation remain deferred. General chat attachments/voice, topic communities and broad discovery extensions are separate future scopes.

## Workspace and local operation

Canonical root: `/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace`.

The last verified development stack for this checkout is player `http://localhost:5201`, admin `http://localhost:3002`, Nakama `http://localhost:7360`, PostgreSQL `127.0.0.1:5443`. Local container names include `beneficial-knowledge-beta-nakama` and `beneficial-knowledge-beta-postgres`; configuration is `docker/docker-compose.beta.yml` with private `logs/beta-local.env`. Check actual processes and configured mounts when resuming; running services are not guaranteed to survive a session or machine restart.

Ports 5200/3001/7350 and the WSL stack serve a different checkout. Do not use the generic `local:up`/old startup instructions blindly or restart that stack for this project. The ignored `logs/progression-{client,admin}-dev.*` files record the last Vite startup; private login fixtures also live under ignored `logs/`.

Build/check entry points are the existing package scripts: `npm run check`, `npm run build:client`, `npm run build:server`, `npm run build:admin`; client tests use `node --test tests/*.test.cjs` from `client`, server/admin use their `npm test`. Select checks for the actual change. A backend rebuild does not reload a running Nakama runtime; inspect active matches and the correct mount before restarting the relevant service. Production preparation uses locked dependencies and environment-specific builds.

## Production continuation and recovery

- SSH: configured alias `ssh quizup-vps` uses key login. Credentials remain outside Git and this document.
- Images: `bk-client:20260914-01`, `bk-admin:20260914-01`; runtime bind mount: `/opt/quizup/beneficial-knowledge/server/build`.
- Runtime SHA256: `dcd554011595d391bb45a219ede8c93e774f6e55f0f271c7dfcebfeb839395c7` (use the authoritative hash in the deployment record when verifying).
- Release override: `/home/quizup/releases/bk-20260914-01/compose.release.yml`; Compose project `docker`. Existing production environment/base Compose remain in `/opt/quizup/beneficial-knowledge`. That older directory is not the authoritative latest source tree; build from the current repository/release snapshot.
- Progression-v1 / xp-v1 / identity-v1 is active for 100% of players, with capture/application/UI/notifications enabled. Migrations 060–064 are installed. No historical XP was backfilled apart from the explicit owner's test fixture.
- Restricted backup: `/home/quizup/deploy-backups/bk-20260914-01`. **After epoch activation, do not run the old September 9 rollback or restore the pre-progression runtime.** The prepared September 14 `rollback.py` takes the compatible recovery branch, retaining runtime/facts/schema and pausing application/UI/notifications through an audited publication. Read the deployment record first.
- Preserve the shared VPS's school services and other apps. Existing Caddy routing, including school paths under the app domain, must remain intact. No production action is needed just to resume local feature work.

## Verification and further reading

The deployed-source suites passed **403 server tests** (30 optional skips), **120 client tests** and **58 admin tests**, plus builds/lint and the documented browser/SDK cases. The final deployment verified 1,060 source files / 297 artifacts, healthy services, a restored full database backup and unchanged IDs/start times for 34 unaffected containers. Counts at cleanup were 436 users, 27,520 questions, 62 categories and two tournaments; these are dated observations, not permanent live counts.

Production checks covered a completed practice award, reading/answer timing, legacy clients, progression routes, image crop/save/reload and public profile media/showcase. A real phone pilot, 24–72-hour operational observation and a recruited human beta have not been completed. Earlier synthetic concurrency results are not production capacity or human-retention guarantees.

- [Deployment and owner test fixture](VPS-DEPLOYMENT-2026-09-14.md)
- [Next major work](NEXT-STEPS-2026-09-14.md)
- [Profile and match sequence](PROFILE-AND-MATCH-SEQUENCE-2026-09-14.md), [progression UI](PROGRESSION-UI-REDESIGN-2026-09-14.md)
- [Progression delivery](PROGRESSION-DELIVERY-2026-09-14.md), [specification](plans/progression/PLAN.md), [contract](plans/progression/CONTRACT.md), [admin guide](PROGRESSION-ADMIN.md)
- [Chat delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md), [screen/reference catalog](QUIZUP_2026_SCREEN_PLAN.md)
- [Beta runbook](BETA-RUNBOOK-2026-09-13.md), [synthetic rehearsal](BETA-REHEARSAL-2026-09-13.md)

Suggested next-session prompt: **“Read docs/CONTINUE-HERE.md and docs/NEXT-STEPS-2026-09-14.md. Resume from the September 14 checkpoint, preserve the approved profile/match designs, work without agents, and leave the database rebuild and other VPS apps alone.”**
