# Continue here — session handoff, 2026-09-14

**GitHub source checkpoint, September 14:** Current application source, progression migrations, UI assets, tests and delivery documentation are synchronized on the default `production` branch of the private `Ikb0l/beneficial-knowledge` repository. The application files match the verified September 14 release. Environment secrets, databases, local uploads and verification/session logs remain excluded; production account test unlocks are database state, not repository content. GitHub CI runs the server/client/admin build and test checks on pushes.

**Current production state, September 14:** The complete local player/admin/runtime is deployed to standalone QuizUp in `/home/quizup/releases/bk-20260914-01`. XP, achievements, Journey, rewards, profile uploads and the match reading sequence are live; progression is enabled for 100% of players. Source/artifact parity, restored-backup migration rehearsal, live browser/SDK/database checks and preservation of 34 unaffected containers passed. See [deployment, evidence and recovery](VPS-DEPLOYMENT-2026-09-14.md). This supersedes older local-only / XP-paused production statements below. Real Telegram-device and human capacity pilots remain outstanding. Continue without agents.

**Owner test account:** At the owner's explicit request, production **Ikboljon @ikbolj0n** is maxed for visual testing: level 100, all 62 topics level 50, all 30 achievements and 21 reward definitions (265 instances). A title/frame and three showcase medals are equipped; the achievement collection is public. The account uses audited synthetic test progression and is intended for a later reset. The original account snapshot is backed up privately; other users, profile photos, rating and actual match records were preserved. See the deployment record before altering or resetting this fixture.

**Latest profile editing, match sequence and profile correction, September 14:** Real image upload/cropping, custom cover, game name, bio and country save atomically through Nakama and render on owner/public profiles and match identities. Match found uses the bolt/seam and player panels; each round has a slate, then question-only reading for two seconds, then the full configured answer window. Admin can configure reading/slate time. The owner profile has the requested centered ivory cover/portrait layout. Public/searched profiles retain their original full-background appearance with actual permitted earned medals around the portrait, equipped title, selectable gold achievement-name/date ribbon and a light achievement gallery below. Do not apply the owner's ivory hero to public profiles. Server 399/client 119/admin 58 tests passed, with 30 optional server skips; the final combined browser run passed 48 cases and five additional public-award cases passed separately. Real upload/save/reload/peer-profile/bot-match and final responsive profile flows passed. See [delivery record](PROFILE-AND-MATCH-SEQUENCE-2026-09-14.md). Local player 5201 remains running; production and real-device Telegram checks remain unperformed. Preserve the working profile editor, match flow, visibility settings and question bank.

**Latest progression UI correction, September 14:** The user rejected the earlier card-heavy design and repeated Back stack. Progression now keeps the real main navigation visible, uses one history entry across its tabs, and returns to its originating profile/topic with one Back. Owner profiles show earned showcase/recent medals or an honest first-achievement state; friends see permitted medals directly. Journey, topic progress, achievement collection and the title/frame/cover editor use open layouts. Player: http://localhost:5201/#/profile. See [current delivery and verification](PROGRESSION-UI-REDESIGN-2026-09-14.md). Build/lint, 110 unit tests, 23 browser scenarios and 32 responsive checks passed; real local Nakama login verified navigation, settings and cover preview. Backend accounting and the question bank were unchanged. Preserve the extensive earlier implementation and unrelated edits.

**Local testing is running:** The user requested starting the project. Player: http://localhost:5201, admin: http://localhost:3002, backend: http://localhost:7360. Progression is enabled for the full local test cohort via audited admin publication. Both browser logins and progression screens were verified. Test credentials are in ignored `logs/progression-test-login.json`; Vite PID/log files use `logs/progression-{client,admin}-dev.*`. The existing5200/3001/7350 stack serves a different checkout and was preserved.

**Latest progression implementation, September 14:** The user authorized the complete XP/levels/titles/achievements feature using up to three agents and explicitly deferred existing question-bank repair/rebuilding. Implementation and local verification are complete; read [the delivery record](PROGRESSION-DELIVERY-2026-09-14.md), [specification](plans/progression/PLAN.md), [API contract](plans/progression/CONTRACT.md), and [administrator guide](PROGRESSION-ADMIN.md). Server373/client110/admin56 default tests passed; 30 optional server tests were skipped in the default run, while 26 progression PostgreSQL checks and 13 player browser scenarios separately passed. Real SDK progression/restart/privacy/title/ranked checks and a 16-client, 23-game tournament load with 46 exact player awards passed. Migrations 001–064 passed a disposable fresh-install rehearsal; 060–064 are rerunnable. The dedicated beta7360/5443 stack and independent progression runner are healthy; original progression flags were restored off after testing. Production deployment/activation, real Telegram/device pilot and cohort observation remain unperformed. No production/GitHub update or existing question-bank cleanup/reset was performed for progression. This implementation supersedes older XP-paused/planning-only notes below; preserve earlier unrelated quality/beta edits.

**Latest quality/beta delivery, September 13:** The user deferred credential rotation and explicitly authorized question quality plus beta readiness using up to three agents. Three agents were used. Read [the delivery record](QUALITY-AND-BETA-2026-09-13.md), [content findings](question-quality-audit.md), [synthetic rehearsal](BETA-REHEARSAL-2026-09-13.md), and [human pilot runbook](BETA-RUNBOOK-2026-09-13.md). Admin passage preservation and structural validation are implemented locally. The dedicated beta copy retained 27,520 rows and soft-deactivated 1,841 exact duplicates plus 32 quarantines, leaving 24,297 active questions with zero detected structural errors; 72 differing-difficulty cases remain for review. This is not factual certification: 13,587 baseline explanations are placeholders. Synthetic stages through 128 SDK clients/two concurrent 64-player tournaments passed; the final stage completed 190 games, recovered both intentional disconnects and cleaned all fixtures. No human beta ran. Server344/client90/admin49 tests passed, with28 opt-in server skips and the new metrics SQL integration separately passed. No production/GitHub update was performed. XP, AI activation and Nakama upgrade remain deferred. The existing local7350/5433 stack now serves a different checkout; use only the new dedicated beta7360/5443 stack for these rehearsals. Its temporary services were stopped; data/evidence are retained. This latest request supersedes older no-subagent/local-scope notes below for this pass.

**Latest production deployment, September 9:** The user explicitly authorized updating **only standalone QuizUp**. The current app/admin/runtime changes are live in `/home/quizup/releases/bk-20260909-01`, with frontend images `bk-client:20260909-02` and `bk-admin:20260909-02`. Migrations 050–059 passed a full backup-restore rehearsal before production application. Existing data counts were preserved; every other app and standalone PostgreSQL/Redis retained their container IDs/start times. Authenticated public browser, WebSocket, schema and health checks passed. Backup/rollback: `/home/quizup/deploy-backups/bk-20260909-01`. Read [the current deployment record](VPS-DEPLOYMENT-2026-09-09.md). This supersedes earlier statements that these completed changes were local-only or waiting for VPS authorization. XP remains paused; continue working without sub-agents.

**Latest player-name fix:** Match joins/reconnects now use saved public profile names and avatars instead of generated Telegram login usernames. Public names clean disruptive formatting while preserving Unicode; unreadable/missing names receive a stable short neutral alias. Live names use one-line ellipses; full names remain on profiles. Edit profile adds a match preview and EN/UZ guidance recommending 3–20 characters while retaining the existing 2–50 limit. Initials preserve joined emoji/accents, with the existing bundled emoji font as a fallback. Server suite: 298 passed/27 skipped; client build/lint, 15 browser regressions, six editor viewport/language accessibility checks and actual local profile-save/two-account match/reconnect checks passed. Included in the September 9 deployment; XP remains paused. See [player-name delivery](PLAYER-NAMES-2026-09-09.md).

**Latest live arena polish:** The latest reference requires a black/charcoal arena, matching white portrait borders, black vertical tracks and a cyan timer. The user's final sizing correction makes portraits compact and responsive at **48–64px** (46px in short landscape), with the fire scaling alongside them. **Score colors and bar fills follow the lead: green for the leader, red for the trailing player, neutral white on a tie; swap them when the lead changes.** Realistic generated fire with animated heat distortion and a small crown follows the leader, replacing the rejected CSS flame blobs. Correct choices have bright green cards and either player's wrong choice has a vivid red card. The horizontal question counter is removed. Answer feedback, keyboard access to long answers and desktop score trails were refined. Latest checks passed: 14 browser tests, 12 EN/UZ viewport/accessibility combinations, answer/reveal and long-content checks, targeted lint and the client build. See [live arena delivery and proposed educational additions](LIVE-ARENA-2026-09-09.md). The proposals are not authorized implementation; XP and VPS work remain paused.

**Latest versus polish:** Player introduction names, ratings and portrait rings are vivid red and blue. The 3–2–1 countdown has glowing numbers, bounce, dual expanding rings and rotating arcs, respecting reduced-motion preferences and existing game timing. Mobile/desktop layout, accessibility, targeted lint and the client build passed; see [reference UI delivery](REFERENCE-UI-2026-09-09.md).

**Latest matchmaking fix, September 9:** The same profile could receive a match-found event against itself when queued on two devices. A server hook now stamps the authenticated account identity and excludes that identity before pairing; the previous duplicate-user check ran too late to prevent Nakama's fallback match token. The fix is local and applies to existing clients. See [same-profile matchmaking fix and evidence](MATCHMAKING-ACCOUNT-FIX-2026-09-09.md). VPS deployment remains deferred.

**Latest UI direction, September 9:** The user subsequently required close alignment with the images in `Desktop/images`, preserving the original coral/charcoal/white palette, the purple People stage, distinct action colors, larger portraits and lively counters. The new reference presentation is implemented locally; see [reference UI delivery](REFERENCE-UI-2026-09-09.md). This supersedes the intermediate white/blue direction and the earlier white People correction. Montserrat now covers discovery/profile/competition/play-entry/result typography. Keep existing backend capabilities; do not add progression, demographic filters, community posts or fabricated data. No backend or VPS changes were made for this visual pass. The same delivery now includes the user's follow-up corrections: bold inbox/tournament tabs, dark challenge dialogs, fixed Play-picker hover/focus contrast, distinct block controls, colored bracket states, visible victory confetti, near-black versus background, inbox long-press/swipe actions, and updated Settings/Play/Season icons. Season uses the same full action row as Play/Rankings. The followers dialog also has aligned compact green follow controls and clearer tabs. The user ultimately requested the original Topics tab size and spacing, with only bold text. The final override is font-weight: 700; the original .76rem size and layout apply. Chat inbox and tournament list/detail/round tabs were then reduced to 13px, retaining bold weight. Topic tile names/subtitles now wrap within their own width to prevent long labels overlapping adjacent tiles; keep overflow-wrap: anywhere in the final product styles. Latest verification: 90 client tests, 30 browser tests and 110 EN/UZ navigation checks; bracket axe/layout checks and final Season checks also passed. See the delivery record for exact coverage.

**Latest local delivery, September 9:** The full selected chat plan (P1–P7) and the subsequent mobile/gameplay/picker fixes are implemented and locally verified. Read the [complete chat delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md) and [mobile polish record](MOBILE-POLISH-2026-09-09.md) before continuing. The latest user corrections require the original gameplay sounds, compact question/answer spacing, stickers appearing immediately at their final size, remembered sticker selection and reactions that do not move messages. Client tests: 90 passed; browser regressions: 24 passed; client lint and build passed. A real two-account friend challenge and 110 EN/UZ navigation checks passed. Keep work local, alone and sequentially; XP and VPS deployment remain paused.

**Later production hotfix:** [Tournament start incident and verified fix](plans/tournaments/PRODUCTION-START-FIX-2026-09-06.md). Backend release `/home/quizup/releases/bk-tournament-fix-20260906-01` supersedes the original backend; frontend images are unchanged. Migration 049 is now required. Championship was repaired and started through the real admin UI. The original rollback predates this fix.


**September 8 resumed checkpoint:** Local reliability and gameplay verification completed. Reconnect review loss was fixed and verified through all 30 ranked rounds, both reviews, scores, rematch and ~1-second reveals. A human BO3 tournament completed 2–1 with game-2 reload. Latest suites: 279 server passed/16 skipped, 23 client passed. See [local reliability record](LOCAL-RELIABILITY-2026-09-08.md). Activity implementation and local browser verification are complete; see [Activity record](ACTIVITY-2026-09-08.md). Account entry/startup is also implemented and locally verified; see [account-entry record](ACCOUNT-ENTRY-2026-09-08.md). Durable historical review and full history filtering are also locally verified; see the [history record](HISTORY-2026-09-08.md). Question/player reports, incorrect-only review and the administrative queue are also locally verified; see the [reporting record](REPORTS-2026-09-08.md). Player following and mutual-friends-only direct chat are also locally verified; see the [direct-chat record](DIRECT-CHAT-2026-09-08.md). No VPS changes; work locally, alone.

## Complete chat with emoji, reactions and stickers — delivered locally

The user selected all 14 core text-chat features plus the inbox/conversation/composer, reading, feedback and accessibility experience, then explicitly added stickers and emoji. The [selected chat implementation plan](TEXT-CHAT-IMPLEMENTATION-PLAN-2026-09-08.md) is the governing scope and sequence: P1 personal message/history/chat removal, P2 inbox organization and mute/unread controls, P3 search/quote navigation/reading, P4 persistent local drafts/composer/emoji picker, P5 reactions and curated static sticker messages, P6 interaction polish, P7 integrated verification. Include emoji categories/search/recents/skin tones, reaction add/change/remove, and sticker packs/search/preview/recents/favorites with reply/delete/report support. Typing indicators and delivered/read receipts remain optional. Photo/video/file uploads, GIF search, custom/animated stickers, voice and calls remain outside this scope. The author-only 15-minute rule for text edits/deletion for everyone remains unchanged and applies to deleting sticker messages too.

All seven phases are complete; see the [delivery record](COMPLETE-CHAT-DELIVERY-2026-09-08.md) for migrations 057–059, local activation, integrated checks and coverage limits. The [September 9 refinements](MOBILE-POLISH-2026-09-09.md) supersede the original sticker preview-before-send interaction. The earlier [research proposal](CHAT-RESEARCH-AND-PLAN-2026-09-08.md) and [65-item catalogue](CHAT-FEATURE-CATALOGUE-2026-09-08.md) remain background, not the current build list. XP and VPS work remain paused; work locally, alone and sequentially.

## September 8 chat and reporting refinement — earlier baseline

**Current user direction: pause XP and polish existing features.** The user asked for a Telegram/WhatsApp-like chat with swipe gestures and authorized authors to edit/delete their own messages for both participants only within 15 minutes of sending. The chat and reporting refinement is implemented and locally verified; see [the complete inventory, changes and evidence](PRODUCT-POLISH-2026-09-08.md).

Chat now has a desktop sidebar/thread layout, mobile inbox/thread screens, actual inbox search and a friend picker, grouped bubbles, swipe-to-reply, long-press/right-click actions, copy, inline edits and confirmed deletions. Migration 056 adds versioned changes, reply references, idempotent actions and paged catch-up for older edits. Existing reports retain their saved evidence. My reports/form/detail and the admin queue were also visually refined. The current local builds passed; tests passed 73 client, 45 admin and 286 server (23 opt-in skipped), with actual SQL and browser checks run separately.

This earlier text-chat pass preceded the complete chat delivery above. Stickers, reactions, mute/archive and personal conversation clearing have since been delivered. General attachments, voice, typing and public read receipts remain outside the selected delivery. Keep work local and sequential, without agents; deployment remains deferred.

## Current position

The updated **standalone** Beneficial Knowledge app is deployed and healthy. This is a working release of the core experience, not completion of every item in the 51-state screen plan. Development resumed September 8. **Continue one slice at a time, without sub-agents. The user authorized the September 9 deployment of the completed local work, strictly limited to standalone QuizUp.** See [local reliability work](LOCAL-RELIABILITY-2026-09-08.md).

Read this file first, then [the deployment record](VPS-DEPLOYMENT-2026-09-14.md), then the implementation note for the area being changed. Older documents contain chronological descriptions of previous designs; the latest dated corrections and this handoff take precedence for current status.

## User direction to preserve

- Build a professional, lively, modern interpretation of QuizUp using the user's screenshots. Change the actual screens and flows; another wrapper around old pages does not satisfy the brief.
- Primary references: `C:\Users\IKBOLJ0N\Desktop\images`, available in WSL at `/mnt/c/Users/IKBOLJ0N/Desktop/images`. The [screen plan](QUIZUP_2026_SCREEN_PLAN.md) maps the supplied filenames to R01–R16. The screenshots are sufficient; do not restart bulk stock-image or APK-asset collection.
- Preserve the reference's hierarchy and placement while modernizing its typography, artwork, spacing and motion. Use concise copy, consistent surfaces and prominent tournament access. The user rejected oversized marketing paragraphs, repeated headings, many status pills and weak tournament visibility.
- Current navigation: **Home / People / Play / Topics / Activity**. Settings is on the left of Home/My Profile headers; search is on the right. My Profile opens from the Home identity or Settings.
- Current discovery/profile/competition font: self-hosted **Montserrat**, with Plus Jakarta Sans fallback. Game questions/review and chat use **Nunito**; live answers use **Outfit**. Older Space Grotesk/Inter-primary and all-white People descriptions are superseded by the September 9 reference correction. Home uses a charcoal identity block; People browsing uses purple with a large framed portrait; topic/mode selection uses a charcoal overlay; Rankings and tournament lists use white/coral/ink. The game arena is intentionally dark; startup and ordinary navigation use the light app background.
- Gameplay values belong in validated admin configuration. Current requested pacing is **3-second preparation, 1-second reveal delay, round introductions enabled**. Do not replace configured values with historical QuizUp constants.
- Searching uses a moving **Uzbekistan-only simulated map**, followed by the real player introduction and countdown. Decorative city pulses are not real player locations. Keep Cancel; the user explicitly removed the map Pause/Resume control. OS/app reduced motion and hidden tabs still stop motion.
- Effects must follow real gameplay: animated timer, readable portraits, correct-answer score trails and arrival halos. New server questions take priority over decoration. Do not lengthen round delays for animations. Preserve the original sound files. Live questions have no large round overlay, answer-letter labels or extra waiting indicators below the answers.
- Complete chat and one-way player following are delivered locally. Topic following is a separate delivered feature.

## Workspace and local operation

Canonical project root:

```text
/mnt/c/Users/IKBOLJ0N/Desktop/beneficial-knowledge/workspace
```

The surrounding `beneficial-knowledge` folder is not the npm project root. The local working tree contains extensive modified **and untracked** implementation files. Do not reset/clean it or deploy only Git HEAD. A reviewed source-control checkpoint is a useful follow-up; exclude credentials, local data and QA artifacts.

Stack: React/Vite client, React/Vite admin, TypeScript compiled/bundled into a Nakama 3.21.1 JavaScript runtime, PostgreSQL 15, Redis 7 and a tournament maintenance container.

From the project root:

```bash
npm run local:status
npm run local:up                 # Only if the local stack needs starting.
npm run build:client
npm run build:admin
npm run build:server
npm --prefix client run test:tournaments
```

Local client: `http://localhost:5200`; admin: `http://localhost:3001`; API: `http://localhost:7350`. WSL containers use the `beneficial-knowledge-wsl-` prefix. Runtime builds are mounted from `server/build`; a backend rebuild alone does not reload Nakama's running JavaScript. Check active local matches before restarting that container.

The September 9 production artifacts were built from an isolated source snapshot with production settings. The ordinary local `dist` directories can contain development settings. Rebuild deployment artifacts with the target's settings; do not upload local `.env` files or databases.

Ignored `logs/` contains local QA scripts, reports, screenshots and local login fixtures. It is not deployable application content. Do not print credential files or include them in commits/releases.

## What is already implemented

| Area | Current implementation |
|---|---|
| Home and discovery | Compact identity, prominent tournament CTA/trophy, followed topics, Play/Rankings access, searchable topics, collections, topic details, artwork fallbacks, real persistent topic follows and configured content. |
| Play entry | Compact topic/subtopic and ranked/practice sheet, effective rule chips, focus handling, transitions and duplicate-start guard. Real queue → Uzbekistan map → actual opponent → countdown. |
| Gameplay | Question/passage variants, larger portraits, animated clock/ring and urgent state, round introduction, submitted-answer states, reveal and actual score effects, results, in-session review, rematch, leave and recovery. |
| People and profiles | Real search, friends, requests, block/unblock, friend challenges, public and own profiles, editing, followed topics and participant-only archived reviews with mode/result/topic filters; older games retain summaries. White/coral People correction is delivered. |
| Rankings/Season/Settings | Actual filters, pagination, current identity projection, self position, player links, current season data, real local/server preferences and account confirmations. Ranking density/colors were corrected. |
| Account entry/startup | EN/UZ login/register, preserved forms and destinations, exact-code referral validation, session Retry, expired-session handling, conditional Telegram controls and signed-out recovery. Locally verified; see the September 8 account-entry record. |
| Direct chat | Mutual-friend text history, desktop/mobile messenger UI, inbox search/friend picker, replies and gestures, 15-minute author edits/deletions, stable retries, revision catch-up, unread badges, blocking and audited reports. See the polish record. |
| Reports | Question/player/message submissions with saved context, configurable EN/UZ reasons, refined case cards/details and submission UI, compact admin queue, version-protected review and atomic audits; incorrect-only review. |
| Activity | Compact date-grouped inbox with server cursor pagination, full Unread filter, authoritative badges/read acknowledgements, retry, account/realtime/reconnect protection, real internal destinations, Settings and EN/UZ. Locally verified; see the September 8 Activity record. |
| Tournaments | Discovery/My tournaments/Results with one Status select; detail, searchable players, bracket/round navigation, My match/Find me, registration, withdrawal, readiness, rejoin, spectating when available and tournament result return. |
| Tournament backend/admin | Manual Start now from registration/upcoming, refreshed admin status, duplicate-start protection, 128-entry bracket handling, double-elimination reset recovery, pause/rejoin/series corrections, completion/reward idempotency and admin diagnostics/recovery within documented scope. |
| Timing administration | Optional `flowPacingProfiles.revealDelayMs`; 0–10 seconds in admin, blank/null restores preset, partial updates preserve other settings. All three modes use Classic plus 1000ms on local and deployed standalone. |

Useful source starting points: `client/src/components/NotificationsScreen.tsx`, `client/src/pages/LoginPage.tsx`, `client/src/components/game/`, `client/src/stores/`, `client/src/styles/`, `server/src/main/`, and `admin/src/pages/`. Consult the area notes before tracing individual files.

## Scope status and deferred work

The agreed chat and September 9 mobile fixes are complete locally. The following records distinguish delivered features from deferred proposals; they do not authorize restarting XP, adding community features or deploying. Continue one bounded slice at a time when the user selects further work.

Local gameplay reliability, Activity and account entry/startup are now complete for the documented scope. See their September 8 records above. Full production gameplay verification remains deferred until the user resumes deployment work; do not connect to the VPS during this local pass.

### 1. Reporting and review are complete locally

**Durable historical review and history filters are implemented and locally verified.** See [history record](HISTORY-2026-09-08.md) for migration 052, participant-only original snapshots, legacy summary import, retry limits, the Profile History UI, 30-question real practice, ranked surrender, fresh-login recovery and pagination/layout checks. Incorrect-only filtering now operates over the full authorized archive before pagination. Never expose unrevealed correct answers through history or reporting.

**Question/player reporting and administrative review are also complete locally (S21/S22/S40).** See [reporting record](REPORTS-2026-09-08.md) for migration 053, original context, stable submission retries, configurable reasons, My reports, private moderator notes, concurrent review protection and atomic audits. Existing blocking and deleted-target behavior passed real browser checks. Latest suites: 59 client, 45 admin and 284 server passed/20 skipped; seven report SQL checks, six archive SQL checks and two dialog browser regressions passed separately. Client/admin/server builds passed. Player following has since passed local implementation and verification; see the next-feature roadmap.

### 2. Add the agreed social features in complete vertical slices

**One-way player following is delivered locally.** It persists directed relationships separately from friendship and topic follows, filters counts/lists through profile visibility, and removes both follow directions on block. See the [next-feature roadmap](NEXT-FEATURES-2026-09-08.md) for verification and the proposed sequence.

**Complete chat is delivered locally.** Home/People Messages entries and friend-profile actions open persistent conversations. New sends enforce mutual friendship and blocking; native channel bypasses are denied. History, retries, reconnect and cross-session unread state passed real browser checks, as did reported-message context and auditing. The [complete delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md) covers personal removal, organization, reading/search, drafts, emoji, reactions and stickers, including migrations 055–059 and the retained 15-minute author policy. XP remains paused.

Community posts, comments, reactions and topic feeds are a separate later scope. R02 provides the reference, but the user has not supplied all publishing/moderation rules. Clarify those when that slice is reached instead of silently building a large social network.

### 3. Progression and remaining catalog extensions — paused for polish

Real XP, topic levels, earned/equipped titles, interest-based recommendations, People filters and cover upload/configuration still need their own data/product decisions. Preserve actual MMR/rank and topic statistics; do not turn them into invented XP, ages, distances or achievements. Historical season browsing and a new season reward service are also not implied by the current-season UI.

### 4. Validate capacity and establish repeatable releases

128-slot admin starts, bracket rendering and sequential simulations were tested. **128 simultaneous human sessions and real network load were not.** Treat a staged load test with latency/error/resource measurements as separate work; avoid launching it on the shared live VPS as ordinary UI verification. Test contested series, reconnects, final/reset behavior and award retries within a controlled environment when changes affect those paths.

Before the next deployment, capture a reviewed source-control checkpoint and make the release process reliably consume the current source, target-specific frontend settings and only required migrations. Reuse the deployment isolation and rollback approach below. Never run the old blanket migration loop merely because a deploy helper includes it.

## Verification already completed — avoid unnecessary repetition

Latest account-entry checks: client/server builds passed, 47 client tests passed, 279 server tests passed/18 skipped, three browser regressions passed and five referral SQL checks passed. Separate real account and layout/Telegram checks are documented in the account-entry record. Earlier local client/admin/server builds passed. Focused server settings/pacing tests passed **41/41**, admin timing tests **21/21**, and client tournament/socket tests **19/19**. Earlier tournament/admin/lifecycle suites and actual two-account local tournament journeys are recorded in the tournament notes. Counts from separate runs are not one combined suite total.

Visual/motion checks cover EN/UZ and 320/390/768/1280px across the relevant screens, short reveal budgets, duplicate-event handling, next-question interruption, timer expiry and both reduced-motion settings. Many fixtures passed axe checks and page-level Lighthouse accessibility 100; this is not an app-wide accessibility or product-quality certification.

Earlier real local ranked/practice/rematch/surrender runs passed with Classic pacing before the final reveal override. The subsequent full 1-second rerun stopped at a temporary question-count mismatch and restored the category. The 1-second behavior has server match-loop tests, actual resolved configuration and an admin UI read-check; do not report that failed full rerun as successful.

Useful ignored evidence: `logs/game-experience-layout.log`, `logs/game-experience-motion.log`, `logs/experience-entry-accessibility.log`, `logs/search-control-final.log`, `logs/reveal-delay-server-tests.log`, `logs/admin-reveal-delay-tests.log`, `logs/experience-final-settings-check.log`, `logs/tournament-*`, and `logs/people-rankings-*`. Some older log files contain superseded fixture failures; read the matching implementation note before drawing conclusions.

## Production facts and safe continuation

- Standalone: https://app.quizupuz.chat and https://admin.quizupuz.chat; API: https://api.quizupuz.chat.
- SSH: `ssh quizup-vps`, or key `/home/ikbol/.ssh/id_ed25519_ielts_cd`, user `quizup`, host `46.8.176.30`. Password login is disabled. Credentials remain outside this document.
- Current release source: `/home/quizup/releases/bk-20260909-01`. Frontend images: `bk-client:20260909-02` and `bk-admin:20260909-02`. The final image suffix includes the corrected static-file permissions and verified real-page probes.
- **Important:** `/opt/quizup/beneficial-knowledge` retains production configuration and the active backend bind mount, but its other source files are the previous version. Do not rebuild from that stale source. The updated local working tree and release directory contain the new implementation. See the deployment record for exact compose/image paths.
- Standalone containers: `beneficial-knowledge-client-prod`, `beneficial-knowledge-admin-prod`, `beneficial-knowledge-nakama-prod`, separate PostgreSQL/Redis, and `beneficial-knowledge-tournament-cron`. Compose project is `docker`.
- The school's `school-manag-*` services, database and integrated quiz app are separate. Preserve them. Caddy also routes some `app.quizupuz.chat` paths such as `/learn` and `/admin` to school services; do not replace its configuration with a generic standalone template.
- Current backup: `/home/quizup/deploy-backups/bk-20260909-01`, with a database dump verified by full local restore, prior runtime/configuration, retained image tags and rollback script. Normal rollback preserves the database and subsequent user activity.
- September 9 totals remained **436 users, 27,520 questions, 62 categories and two completed tournaments**. No local DB or credentials were deployed. Previous migrations 001–049 matched; only required migrations 050–059 were applied after a successful rehearsal.
- Public HTTPS, authenticated existing-admin login, admin timing input, authenticated home and WebSocket traffic passed. Final frontend checks had no JavaScript errors or failed app requests. All three updated services were healthy; all other service container IDs/start times were unchanged.
- Closing test browser connections produced transient request-cancellation logs. A later check found no recent runtime errors or blocked database queries. Do not reinterpret those test-close cancellations as a reproduced persistent failure without fresh evidence.

Rollback on the VPS:

```bash
bash /home/quizup/deploy-backups/bk-20260909-01/rollback.sh
```

## Supporting documents

- [Local reliability](LOCAL-RELIABILITY-2026-09-08.md), [Activity](ACTIVITY-2026-09-08.md), [account entry/startup](ACCOUNT-ENTRY-2026-09-08.md), [history](HISTORY-2026-09-08.md), [reporting](REPORTS-2026-09-08.md), [direct chat](DIRECT-CHAT-2026-09-08.md)

- [Full screen catalog and screenshot inventory](QUIZUP_2026_SCREEN_PLAN.md)
- [Discovery implementation](plans/discovery/IMPLEMENTATION.md)
- [Match implementation and limitations](plans/match/IMPLEMENTATION.md), [motion](plans/match/MOTION.md), [assets/licenses](plans/match/ASSETS.md)
- [People/profile implementation](plans/people/IMPLEMENTATION.md)
- [Rankings/Season/Settings implementation](plans/competition/IMPLEMENTATION.md)
- [Tournament implementation and test limits](plans/tournaments/IMPLEMENTATION.md), [admin diagnostics](plans/tournaments/ADMIN_DIAGNOSTICS.md)
- [Production deployment and rollback](VPS-DEPLOYMENT-2026-09-09.md)

Suggested next-session instruction: **“Read docs/CONTINUE-HERE.md, check the current working tree and resume from its next-work list. Preserve the deployed standalone data and leave the school-management app unchanged.”**
