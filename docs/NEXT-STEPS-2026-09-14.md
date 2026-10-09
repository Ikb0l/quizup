# Next work — September 14, 2026

Current application implementation is deployed and synchronized to GitHub; see [the handoff](CONTINUE-HERE.md). This is the recommended next sequence, not a claim that the proposed features are built or already selected by the owner. This session only updates the continuation plan.

## 1. Review the complete identity experience

The owner requested every unlock to judge the profile design. Begin with that review before inventing another redesign:

- Check the maxed owner account's profile, achievement collection, title/frame/cover selection and live preview. Save a selection, reopen and inspect it from another account. Preserve the owner's own uploaded images unless explicitly changing them.
- Use the existing public profile design with real background, medal pins, title and achievement ribbons. Keep the ivory owner design separate. Test EN/UZ and the narrow phone viewport, including long topic/title names.
- Check progression tabs, editor cancellation, refresh and Back returning to the expected profile/main navigation. Check normal motion and reduced motion.
- Verify the same flows with a normal low-level account using isolated fixtures; the maxed test account cannot prove ordinary earning or locked-item behavior.
- Real Telegram iOS/Android checks are still pending. Record what was actually tested and fix reproducible issues. Existing browser/SDK results should not be relabeled as phone testing.

Completion: specific reported visual/functional problems are resolved; equipped items and public visibility persist; there is no clipped content or navigation trap in the tested flows. This is a focused review, not permission to redesign unrelated pages.

## 2. Recommended next major feature: practice from mistakes

Give the existing match review a useful next action: “Practise these mistakes”, followed by a personal queue of questions to revisit.

Player experience:

- Start a short, clearly labeled practice session from incorrect/unanswered review items, with preview of topic and session length.
- Reuse the match/practice presentation, with a clear return to the original review. Results show what was corrected and what remains to revisit.
- Add a personal queue with due/later/completed states, pause/resume and useful empty/unavailable states. Keep any delayed-review schedule explicit and configurable.

Backend and administration:

- Derive eligibility from the authenticated participant's saved archive. Resolve playable current question/item identities on the server; do not allow arbitrary client-selected private review evidence.
- Keep historical review snapshots immutable when questions change. Skip or explain removed/inactive questions; do not repair the existing question bank as part of this feature.
- Store accepted review attempts, scheduling and completion durably. Make session creation, retries, recovery and result application idempotent across devices.
- Reuse the existing practice XP policy, repeat-item protection and daily limits. Do not award ranked MMR or bypass the XP ledger through a new review endpoint.
- Expose only the configuration/support diagnostics needed to understand scheduling, availability and failed sessions. Include private ownership and account-deletion behavior.

Completion: a player can move from an actual missed answer into a saved practice/review journey, recover after reconnect and return to history; another player cannot use their review. Repeated saves/finishes cannot double-credit XP. Use controlled fixtures until the owner replaces content. Richer explanations, authored question variations and concept-level mastery depend on the later content work.

## 3. Daily and weekly missions

Build a reason to return using the existing progression foundation. This is a new proposal; the daily XP bonus and achievement milestones already exist and must not be implemented again as duplicate reward paths.

- Show a small set of meaningful goals, their progress, reward and reset time, integrated with Home/Journey. Include completed, expired, unavailable and returning-after-absence states.
- Derive progress from accepted server facts with versioned definitions, explicit UTC windows and deterministic enrollment. Define bot/practice eligibility and repeat-credit rules before coding.
- Decide automatic versus explicit claim behavior in the feature plan; use one durable award identity so retries, multiple devices and restarts produce one reward.
- Extend the existing accounting/catalogue contracts deliberately if missions need new reward sources. Keep reward reasons visible in history and distinguish mission grants from ordinary match XP.
- Admin controls cover schedule, eligibility, budgets, preview, publication, disable/correction and audit. Add a small staged rollout and independent reconciliation.

Completion: boundary-time play, reconnect, simultaneous claims and reward retries are correct; disabled or expired missions cannot grant unexpectedly; the player sees the same state after refresh. Existing XP policies remain deliberate and visible.

## 4. Complete the season lifecycle and seasonal rewards

October 8 implementation follow-up: the [season implementation](plans/seasons/PLAN.md) now includes the v2 backend, player/admin UI, permanent rewards, migrations and worker. See [local verification and remaining release checks](plans/seasons/VERIFICATION.md). Production availability and public publication remain off.

The implemented lifecycle extends the existing season/standings views:

- Immutable final standings/history, player season outcomes and an explicit next-season transition.
- Published eligibility/tie/rating-reset rules and season-specific rewards, including how moderation corrections affect final results.
- A durable, resumable close/award process with unique award receipts, safe retries and audited admin controls. Simultaneous end-of-season matches must have a defined cutoff.
- Reward identity/profile integration using the existing collection; clean between-seasons and unranked/new-player states.

Completion: a controlled season can start, end, retain history, award exactly once and transition without corrupting current MMR or another season's standings. Test accounts must be excluded from genuine competition evidence.

## Release follow-through and deferred work

Use the [beta runbook](BETA-RUNBOOK-2026-09-13.md) for a small real-device/user pilot and observe progression processing/retries/errors after relevant releases. Use a normal test account as well as the owner's maxed visual fixture. Do not contact people or run a shared-VPS load exercise as an inferred part of a local feature task. This need not block independent implementation work.

Keep the question-bank rebuild, final content validation and owner's test-data reset for the explicitly requested later phase. No current instruction authorizes deleting production data. AI activation, a Nakama upgrade, credential rotation, community feeds and general chat attachments/voice remain separate scopes. Community and broader personalization can follow the core learning/returning-play features once chosen.

For any feature selected next, first write a bounded UI/backend/admin/data plan with acceptance cases, then implement and verify that entire feature. Report progress against that scope, preserve other applications and keep changes committed after the work is complete.
