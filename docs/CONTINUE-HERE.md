# Continue here — October 24, 2026

## Announcements and competition controls — deployed October 24

Home now uses compact announcement rows and optional reading popups. Following lives in Topics; all existing follows remain. The Announcements editor supports English/Uzbek text, safe formatting, up to four cropped images, two internal action buttons, selected audiences, scheduling/expiry, drafts, revision history and engagement totals. Popups respect active gameplay, other dialogs and persisted read/dismiss state. Activity keeps notices available for reopening. The local UI follow-up uses a centered opaque dialog with 24px corners, a short expandable preview, stronger text contrast and a finite 4.6-second paper-wave effect. The effect stops on interaction and respects system/app reduced motion. The popup uses the current dynamic viewport directly when rotating or resizing. Invitations have one primary action area; secondary entry guidance and event rules expand on demand. Public entry remains available in mixed events after a declined/expired/revoked invitation. Local screenshots and the motion preview are in `logs/ui-responsive-20261024/`.

**Withdraw** hides an announcement from players while retaining Admin history; it is not permanent deletion. Expiry removes Home/popup exposure and disables actions but retains Activity history. Close leaves the Home notice; Dismiss hides it for that player. Automatic exposure is at most once per player per announcement and once per player per app session; edits/republication do not reset it. Custom repeat counts are not implemented. Visible views refresh every 30 seconds and on focus/reconnect. Activity pagination reads one page per action, and periodic refresh uses at most two bounded requests regardless of loaded archive size. Offline copies clear after a successful availability check.

Tournament entry now supports selected players or mixed invitation/public places alongside existing rating and ranking rules. Invitations require acceptance and check-in; reserved places, public capacity and waitlist promotions are enforced transactionally. Names/IDs and rating filters help organizers select candidates. Replacements stop at the deadline or bracket creation; they never rewrite played opponents. Account changes, ambiguous responses and duplicate requests preserve authoritative server state.

Competition removal uses a super-admin impact review, exact-name confirmation, reason and an expiring token. Commit repeats dependency checks, preserves an immutable receipt and refuses unresolved runtime/accounting work. Supported settled classic tournaments can be removed while individual match accounting remains. Eligible played seasons use **Remove from app**, retaining history and blocking later access/mutation. Rewarded or linked records remain protected. No existing user event is removed by deploying this feature.

Migrations 177–182 are additive; earlier migration files, including the first local preview’s 177–179, are unchanged. After local review, the owner approved deployment. Release `bk-20261024-review` is live; the public player and Admin browser checks passed. See [the deployment receipt](DEPLOYMENT-2026-10-24-REVIEW.json). Older Admin tabs must refresh before managing newly created selected/mixed events because their previous validation schema knows only the original entry modes. Do not restore an older database snapshot for a code rollback. The local player is at http://localhost:5200 and Admin at http://localhost:3001, with an isolated database and external messaging/AI disabled. Local review credentials and process details are in LOCAL_WSL.md. Final review evidence is in `logs/release-review-20261024/`; the initial feature and responsive reviews remain in their earlier log directories. Physical Telegram devices and production-scale load remain untested. Live deployment status is recorded separately below.

The final review fixes expired mixed invitations entering the public lane, historical invitations blocking public withdrawal, reserve promotions during event deletion, and departed participants retaining access to participant-only announcements. Admin confirmations now stay bound to their account and reviewed request. Changed announcement destinations require a new click; withdrawing the last Home notice cannot resurrect its old popup. Invitation buttons use **Accept / Decline**. Saved games are checked against the server before offering recovery; absent/finished games clear, pending results use result checks, and temporary failures preserve valid recovery. Account changes reset in-memory game/rematch state. New rematch requests require a valid deadline, while an already accepted assignment can arrive late.

## App audit fixes and account recovery — deployed

The 28 confirmed October 23 audit findings are fixed across authentication, gameplay/recovery, AFK accounting, Home and AI administration, social privacy/races and accessibility. The [implementation and rollout record](APP-AUDIT-FIXES-2026-10-23.md) maps every finding to its fix and describes verification and compatibility.

Migrations 173–176 were applied before the new runtime in clean release `bk-20261023-clean`. Admins must sign in again to establish verified identity provenance. Trusted-host bridge login now requires a short-lived signed credential and server-only `BRIDGE_AUTH_SECRET`; unsigned links fall back to normal sign-in. Earlier migration files are unchanged. Historical sealed AFK ledgers and already-finalized missing notifications were not silently rewritten.

The reported account-opening error was reproduced with valid Telegram details containing emoji and non-Latin text. Frontend release `bk-20261024-auth` corrects the installed SDK's base64url/UTF-8 session decoding for native sign-in, saved sessions, and refresh, preserving the original signed tokens. Both frontend builds, 429 player tests, 316 Admin tests, repository checks, isolated native Telegram tests, and public authentication checks passed. See the [deployment summary](DEPLOYMENT-2026-10-24.json). Physical Telegram WebViews remain untested.


## Admin redesign — deployed October 20

The full Admin redesign is implemented across the workspace, content tools, competition, players, moderation and settings. It follows the saved concepts with evergreen navigation, warm reading surfaces, flat rows, shared controls and responsive layouts. Existing permissions, API contracts and confirmation flows are retained.

Verification passed: 307 Admin unit tests, final affected-page reruns, project checks, the Admin production build and desktop/mobile browser suites. Candidate and public checks verified login, the dashboard, 11 main pages, mobile navigation and all 219 public artifacts. The release retained 940 older hashed assets. Only Admin changed; the other 42 containers retained their IDs and start times. Read the [implementation record](ADMIN-REDESIGN-2026-10-20.md) and [deployment/rollback record](ADMIN-REDESIGN-DEPLOYMENT-2026-10-20.md). The redesign is included in the October 24 GitHub source snapshot.

## Current production release

**Live player:** `bk-client:20261024-review`. **Live backend:** `bk-20261024-review`, runtime `1.0.0+a8d1c402d2cfd677`, with migrations through 182 (181 verified files). **Live Admin:** `bk-admin:20261024-review`. The active overlay is `/home/quizup/releases/bk-20261024-review/compose.release.yml`. The base Compose/environment and runtime configuration were preserved. All nine targeted services are running; player, Admin and API health checks return 200. Checks verified all 610 new frontend artifacts and retained older hashed assets for open tabs. Twenty-five protected data tables were unchanged by migration; 46 unrelated containers retained their IDs and start times. A fully validated pre-switch backup is retained. No database was reset or restored.

The season/tournament repairs, lifecycle interface fixes, ranked eligibility, optional recent-opponent preference and private fair-play queue/worker remain deployed. The earlier competition release recovered six pre-existing pending results without changing ratings or outcomes. The current release passed the repository checks, all builds, 866 server unit tests, 447 player tests, 338 Admin tests, 49 SQL/native tests and 146 browser cases. Final gameplay and native checks also passed. Public checks verified existing-account sign-in/session restoration, stale saved-game removal, eight player routes and twelve Admin pages with no browser errors or failed app responses. Physical Telegram devices and production-scale load remain untested.

All six season service controls retain their enabled settings. The existing active “Tournament challenge” season remains active; no season publication or content settings were changed by this release. The public catalogue includes ranked topics and the learning-only IQ test topic. No synthetic rehearsal data entered production. The earlier clean-release checkpoint found 497 accounts and 36,527 active questions. The current release has no incomplete migrations or pending accepted results. The clean release recovered one pre-existing AFK settlement without rewriting ratings or outcomes. Physical Telegram device acceptance and production-scale load remain untested. Dated records below describe earlier checkpoints.

## GitHub source snapshot — October 24

The follow-up snapshot adds the deployed announcements, invitation roster, reviewed competition removal and game-recovery fixes, with migrations 177–182 and regression coverage. Its deployment and source-sync receipts are in `logs/deploy-20261024-review/`. The earlier authentication snapshot is described below.

This snapshot includes the deployed Admin redesign, app audit and smoothness fixes, migrations through 176, the Unicode authentication correction, and associated regression coverage. It preserves the existing `production` branch history, source question assets, and every previously committed migration. Vite build-plugin TypeScript files are explicitly tracked as source. Private environment files, credentials, database copies, local verification logs and generated build output are excluded. The CI workflow checks clean player/Admin builds and tests, server tests, and PostgreSQL/Nakama integration. The sync receipt and source hashes are recorded locally in `logs/github-sync-20261024/`. A source push does not deploy the VPS.

## Picker charcoal color alignment — October 14 (deployed)

The picker, match setup and subtopic view now share Home’s `--ui-night` charcoal background (`#292a2c`). Neutral tile shading replaces the blue-gray surfaces; raised artwork and the larger red Global MMR card remain. This is a single CSS-file update. Layout, opening animation, match rules and server behavior are unchanged.

The production build and project checks passed. Color measurements matched Home at 320, 390 and 1280 px; all 17 browser checks passed, with one opening-timing assertion passing on rerun after the concurrent build/check workload finished. Release verification matched all 352 files and retained 1,143 older hashed assets. Only the player container changed; the other 42 containers stayed running with unchanged IDs/start times. Evidence is in `logs/play-picker-charcoal-20261014/` and `logs/deploy-20261014-play-picker-charcoal/`. Rollback uses `/home/quizup/deploy-backups/bk-20261014-play-picker-charcoal/compose.previous.yml` for **only client**.

## Play picker — October 14 (deployed)

The picker uses raised, beveled topic tiles with centered artwork, labels beneath and soft colored lighting. A wholly Global MMR family remains first in a larger full-width card; other quick choices sit underneath. Without a Global MMR family, quick choices use two columns. Uploaded topic artwork, the searchable catalogue, rating choices and subtopic selection retain their existing behavior.

Opening Play lets the sheet paint before preparing gameplay audio and screen chunks. The sheet entrance is 160 ms and its contents no longer run a second fade. Cached topic activity initializes the order immediately on reopening; available categories stay usable during background refresh. Public Chromium measurements saw the first visible frame in 14–29 ms and the entrance finish in 163–197 ms. These describe browser measurements, not physical-device guarantees; this release retains the entrance animation.

Verification: production build, `npm run check`, 17 browser regressions and 12 artwork/activity unit tests. An authenticated public session checked repeated opening, uploaded artwork, topic selection and the featured layout at 320, 390 and 1280 px, with real WebSockets and no browser/request errors. Release checks matched all 352 artifacts and retained 1,107 older hashed assets for existing sessions. Only the player container changed; all 42 other containers, including Nakama and Admin, retained their IDs/start times. No database, question, matchmaking, timing or settings changes were deployed.

Evidence: `logs/deploy-20261014-play-picker/`, including `public-play-picker.json` and `public-play-picker.png`. Rollback: `/home/quizup/deploy-backups/bk-20261014-play-picker/compose.previous.yml` for **only client**. Do not restart the runtime or restore data for this UI rollback.

## Matchmaking and interaction fixes — October 13 (deployed)

The optional recent-opponent query repeated its UUID complement for each topic. After a match wrote opponent history, a 13-topic selection could exceed Nakama 3.21.1/Vellum's 10,000-state DFA limit: admission succeeded but native search failed. Topic branches now share one opponent filter. The optional preference is omitted beyond 64 selected topics or a 12,000-character preference pattern, preserving ordinary matching. These bounds apply only to the preference, not topic eligibility. Recent opponents remain eligible, and existing MMR windows and cooldown configuration remain unchanged. No Admin controls were added.

Answer hover retains its border feedback without the repeated light sweep. Press/reveal effects are clipped inside an effects layer while corner badges remain visible. Closed recovery dialogs subscribe only to the state they need. Surrender handles HTTP and final socket acknowledgements through one match/account-owned operation, goes directly Home, preserves recovery on failure, and prevents stale callbacks from affecting another match. A provisional result does not acknowledge surrender. Rating refreshes retain the completed topic after navigation.

Verification: `npm run check`, production builds, 826 passing server tests (100 environment-gated tests skipped), 379 client unit tests and 68 browser regressions. Native verification covered 20 DFA combinations and 22 actual matchmaking cases, including 13/64 topics and one/three recent opponents. Two actual browser sessions completed seven rounds; the server wrote their history, and their next 13-topic match paired in **1.119 seconds**. Holding the surrender HTTP response for 1.8 seconds produced no Results mount for the leaving player; the opponent received Results and the server committed settlement. Evidence: `logs/interaction-fixes-20261013/verification.json`, `real-browser-games.json`, and `logs/opponent-preference-runtime-proof.json`. These are local native integration and browser checks; physical-device and production-scale load tests remain unperformed.

Live checks matched all 352 public client artifacts and the runtime bundle, restored an existing account through real WebSockets, exercised the public question preview and found no runtime/browser errors. Only client and Nakama were recreated; 41 other containers, including Admin, retained their IDs/start times. All 22,045 active questions, the schema and settings were verified unchanged. Rollback: `/home/quizup/deploy-backups/bk-20261013-interactions/compose.previous.yml` for **only nakama and client**; no database rollback is needed. Receipts are in `logs/deploy-20261013-interactions/`.

## Flexible typography and original artwork — October 13 (deployed)

The owner clarified that text should remain flexible and questions should look larger, while keeping one layout and no scrolling. This supersedes the earlier fixed 20px/16px typography. Question text keeps **Nunito** and answers keep **Outfit**. Short prompts prefer 24–30px and short options 18–21px according to viewport; actual glyph measurements reduce these only as needed, stopping at 20px/16px. All options share the size required by the longest option. Answer text is capped at least 2px below the question. Reading/answer slots and tap targets remain stable through text changes, selection and reveal. Measurements run for content, available-space and font changes, not timer ticks. Oversized editor drafts still fail publication fit checks at the readable floor.

All **15 built-in raster versus covers** now use lossless WebP exports at their original native resolutions: 1536 × 1024 for the older designs and approximately 2172 × 724 for the panoramic collection. Decoded pixels were compared against every original PNG and match exactly. The existing composition and palette are preserved. A lighter image paints behind each full-detail image while it loads; other profile/catalogue previews keep their existing smaller files. Full-detail assets are 1.7–2.3 MiB each. No artificial upscaling or regeneration was used; uploaded covers and SVG season artwork retain their existing sources. Provenance, dimensions and hashes are in `client/artwork/original-cover-manifest.json`; `scripts/export-original-covers.mjs` reproduces the exports from the PNG root.

Verification: production TypeScript/Vite build, `npm run check`, **50 gameplay/sequence/image browser regressions**, and rendered audits of all **22,045 active questions** at narrow portrait/landscape sizes, including fallback fonts. Regression coverage includes shared option sizes, larger prompts, readable floors, rotation, stable targets, original image resolution and loading previews. Evidence is in `logs/responsive-type-20261013/` and `logs/deploy-20261013-responsive-type/`.

Only the player container changed. Deployment matched all 352 artifacts, retained 1,035 previous hashed assets and kept the other **42 containers**, including Admin and Nakama, running with unchanged IDs/start times. No question, database, timing or backend changes were made. Rollback is `/home/quizup/deploy-backups/bk-20261013-responsive-type/compose.previous.yml` for **only client**; do not restart the runtime or restore data.

## Stable question layout and versus artwork — October 13 (initial release)

The initial release established fixed reading and answer slots with 20px prompts and 16px answers. The follow-up above restores flexible typography while preserving the stable arrangement. Portrait and landscape layouts keep choices visible through selection and reveal; answer badges sit at the corners without covering wording. The existing separate reading-passage mode is retained.

The owner approved shortening oversized wording while retaining meaning and answers. **713 active entries** were revised (697 IQ, 16 ESL); all **22,045 active questions** remain active. Correct-answer indices, option order, explanations and images were verified unchanged. All active questions passed rendered-fit audits at 320 × 568 (including fallback fonts) and 568 × 320. The 2,000-entry IQ source file retains both archives and updates only matching published entries; the original imported ZIPs remain untouched. Exact before/after patches are in `server/content/fixed-question-layout-20261013/patches.json`.

The editor now embeds the actual player at 320 × 568 and requires a fit result for the current content before publishing an active timed question; oversized entries can still be saved as drafts. Word/character counts remain authoring guidance; publication uses rendered fit, and text is never truncated. This editor check does not replace rendered-fit review for bulk/API imports.

Versus covers now request image candidates for their rendered cover height as well as width. A 390 × 844 fixture changed from the 768px banner to the 1536px asset; redundant image opacity was removed and full-panel shading reduced while retaining text shadows and local contrast. Original image resolution still limits detail on very high-density screens.

Verification: `npm run check`, production player/Admin builds, 48 browser regressions, eight editor tests, targeted final CSS regressions, the full bank fit audits and a rollback-only database rehearsal. Deployment verified all 550 frontend artifacts and retained old hashed assets. Only player/Admin were recreated; the runtime and 40 other containers retained their IDs/start times. Content updates used revision checks, automatic revision history and bank-cache invalidation. Rehearsal and deployment receipts are in `logs/deploy-20261013-fixed-layout/`; layout evidence is in `logs/fixed-question-layout-20261013/`.

Backup: `/home/quizup/deploy-backups/bk-20261013-fixed-layout/questions-before.json`. Frontend rollback uses that directory’s `compose.previous.yml` for **only client and admin**; the shorter wording remains compatible with the previous UI. Do not restore the database or overwrite later editorial changes.

## Responsiveness, round audio and season notifications — October 13 (deployed)

The owner requested smoother game pages and competition actions while preserving every existing feature. Focused subscriptions, stable message callbacks, cached formatting and topic lookups now avoid unnecessary page/item renders. Counters retain their animations while updating decorative text without a React render on every frame; unchanged viewport events no longer rewrite root CSS. Live updates, replies, reactions, gestures, pagination, accessibility preferences and navigation remain covered by regressions.

Local Chromium fixture measurements (browser processing, not full page-load time or physical-phone FPS):

| Workload | Before | After |
| --- | ---: | ---: |
| Three searches across 600 topics | 72.5 ms | 7.3 ms |
| 20 draft updates with 60 inbox rows | 262 ms | 4.6 ms |
| 20 typing updates in a 30-message thread | 166 ms | 24.4 ms |
| Three animated counters, React render work at 4× CPU throttling | 56.5 ms / 61 commits | 2.4 ms / 1 commit |

Twenty unrelated social/settings updates now cause zero app-content renders. Sixty unchanged viewport frames cause zero root CSS writes, previously 240. Season standings switches request only the relevant board; rewards, wake-up refresh and live season changes still refresh their data. Tournament register/withdraw/admin-start synchronize the selected event instead of all events. Cron retains global qualification, startup and recovery; schedule boundaries, manual championship starts, eligibility and fairness rules are unchanged.

Round audio uses the decoded answer/streak duration plus a short quiet gap. A crowded transition cue is skipped; gameplay never waits for sound. Round introduction and question reveal share one cue identity, preventing duplicate round sounds. Muting, scene cleanup and background-tab handling remain intact.

Migration **172** connects newly delivered season-start inbox entries to the existing durable Telegram campaign dispatcher. It preserves the activation audience, notification preferences, account eligibility, rate limits and uncertain-send protection. English/Uzbek announcements open the named season; opening a link during a match waits until the player leaves that match. Previously delivered announcements were deliberately not broadcast again. The pre-existing active season had 491 delivered inbox entries and no Telegram campaign; this change covers new season-start deliveries.

Verification: `npm run check`, server/client production builds, **890 server tests** (82 unrelated fixture-dependent skips), **372 client unit tests**, and focused app/audio/page/competition/mobile browser suites passed. Real PostgreSQL checks cover atomic inbox/queue handoff, concurrent batches, retry receipts, migration rollback, preferences and selected-event timing/maintenance boundaries. Performance evidence is in `logs/mobile-performance-20261013/`; regression logs are in `logs/audio-season-notifications-20261013/` and the related browser test files.

Deployment evidence is in `logs/deploy-20261013-smooth-play/` and the matching remote release directory. A full backup attempt exceeded its 100-second limit before any live change; that incomplete archive is not a restore source. Complete schema and affected-notification-data backups are in `/home/quizup/deploy-backups/bk-20261013-smooth-play/`. Migration rehearsal used a disposable copy of that schema/data and executed the real dispatcher-selection query. Only Nakama and the player were recreated after active games reached zero. Restart/readiness/client verification took **24.91 seconds**; **41 other containers** retained their IDs/start times. Admissions and season delivery were restored. The client image verifies all 336 new files and retains 957 previous hashed assets.

Post-deployment checks passed: all **336 public player file hashes**, runtime bundle/schema readiness through the app/Admin/API proxies, unchanged Admin entry, and no runtime/dispatcher errors. Public browsers verified login/registration at 320/390/1280 pixels and decoded all 26 sound effects without failed app responses or CSP violations. An existing account restored its session across Home, topics, tournaments, profile and season pages, exchanged real WebSocket frames, opened the named season from `s_UUID`, and switched standings/rewards/overview successfully. No test announcements were sent and no historical season campaign was created.

Rollback uses `/home/quizup/releases/bk-20261012-iq-timer/compose.release.yml` for **only `nakama` and `client`**. Keep the additive schema, but first disable `season_start_push_after_inbox`, skip unsent `season_start` delivery receipts and complete their campaigns so the old dispatcher cannot misinterpret the new type. The release helper implements this guarded rollback if its switch fails. Do not restore a database backup over production or recreate Admin/workers. Re-enable the trigger when restoring the new runtime.

## IQ test — October 12 (published)

**IQ test** (`iqtest`) contains only the supplied `iqtest_1000_easier_uz.zip`: **1,000 active Uzbek questions and 600 essential diagrams**. Its original labels are 715 easy and 285 medium; none are hard. The other archive was initially imported, then its 1,000 questions were unpublished at the owner’s request. Those records, immutable artwork and original source ZIPs were retained. The topic uses learning mode, the global 15-question match length and a 45-second answer-time override.

All source answers, explanations, diagram dimensions and stored image hashes were verified. Diagram choices retain A–D order where needed. A real mobile-size practice game from the retained archive verified essential-image preflight, decoding, zoom and the full 45-second answer window. The public catalogue contains exactly 1,000 IQ questions; the other 86 topic settings were preserved. Source materials and current publication metadata are in `server/content/iqtest-uz-20261012/`; detailed receipts are in `logs/iqtest-import-20261012/`.

The content check exposed a public-topic timer display that ignored topic overrides. The small server correction also aligns the displayed maximum with the existing 200-second match limit. `npm run check`, the server build and 37 targeted timing/practice tests passed. After active games finished, only Nakama was recreated; restart and readiness verification took 18.42 seconds, all 42 other containers retained their IDs/start times, and admissions were restored. No database migration or frontend deployment was needed. Runtime patch hashes and the deployment receipt are in `/home/quizup/releases/bk-20261012-iq-timer/`. To roll back this display fix, use the previous parent-rating overlay for the `nakama` service only; keep the published IQ content.

## Parent rating policy — October 12 (deployed)

The parent topic editor now offers **Apply this rating policy to all subtopics** below Competitive rating. Select **Global ranked**, check the option and save to make every nested and archived subtopic inherit the parent policy. Global ranked retains its existing meaning: both global and topic ratings. Other policy choices work too. Future parent policy changes propagate through those inheriting descendants; new child topics already default to inheritance. Leaving the option unchecked preserves explicit child overrides.

Migration **171** adds the atomic subtree operation. Parent/subtopic revisions are checked under locks; changed membership or concurrent edits reject the entire save and preserve the editor draft. Existing published-season guards, rating-policy versions and authoritative per-row audit apply to the whole operation. Other topic settings are not copied, and games already started keep their frozen policy.

Verification: `npm run check` and `npm run build` passed; **303 admin tests** and **823 server tests** passed (93 unrelated fixture-dependent skips). The server run includes **nine PostgreSQL checks** for inherited effective policies, archived/nested topics, retries, audit rollback, season dependencies and simultaneous edits. **Ten browser checks** exercised real local Nakama authentication and saves, conflict recovery, future inheritance, retained overrides and layouts at 1440/390/320 pixels. Evidence and screenshots: `logs/parent-rating-policy-20261012/`. Database regressions run with `CATEGORY_RATING_DATABASE_URL` pointing to a dedicated local `parent_rating_test` clone with migrations through 171; the default server suite skips those database cases without that variable.

This addition is **deployed** with migration 171, the server runtime and Admin assets. Deployment rehearsal also fixed a timing issue by disabling conflict review until the latest settings finish loading; nine focused Admin tests pass after that fix. Published-season dependencies still reject incompatible rating edits atomically. See [the deployment record](PARENT-RATING-DEPLOYMENT-2026-10-12.md) for live verification and the expected worker-status change encountered during the switch.

## Competition repair — October 12 (deployed)

Migrations 166–167 and updated server/Admin code remove the arbitrary 500-question custom-pool and 5,000-question bank limits. Match selection uses metadata from the full bank and loads complete content only for the selected game and overtime reserve. Image, passage, selection-history and replay protections remain in place; per-game length limits are unchanged.

Season setup now gives explicit blockers and field repair actions for topics, question banks/counts, dates, venue, recurrence, names, permissions, expired reviews and service readiness. Current server time is shown, expired starts can move forward 30 minutes, and drafts no longer display the ambiguous reward status “pending.” Server validation identifies archived/private topics, schedule conflicts, worker problems and actual final content counts.

The live “Tournament challenge” draft (#2, revision 8) referenced the archived private `tournament` topic for ranked play and the final bank, and its start had passed. An active public ranked topic and a separate active private final bank are required. The other available private bank had one eligible question; the saved 25-question final requires at least 40, including overtime. No production draft, topic, bank, service flag or publication state was changed during diagnosis.

Verification and limitations are recorded in [season verification](plans/seasons/VERIFICATION.md). This repair is included in the October 12 deployment above, with both forward migrations, server runtime and Admin assets. No GitHub push was performed.

## Lifecycle follow-up — October 12 (deployed)

Real local browser/API/WebSocket rehearsals now cover scheduling, timed activation, ranked qualification, duplicate answers, reconnect, pause/resume, a closing match, restart recovery, integrity review and offline permanent reward delivery. The review fixed cross-section qualification/reward validation, retained IDs when switching final banks, and a premature “no rewards earned” message during settlement. The client changes are deployed with the server and Admin in the October 12 release. See [season verification](plans/seasons/VERIFICATION.md) and `logs/season-lifecycle-review-20261012/` for measured results and the championship follow-through. The original rehearsal made no production changes. The subsequent deployment is recorded above; no GitHub push was made.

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
