# Next features — roadmap and delivery status

**Historical plan:** Progression, profile customization, deployment and GitHub synchronization have since completed. Use [the current handoff](CONTINUE-HERE.md) and [September 14 next steps](NEXT-STEPS-2026-09-14.md); older pause/deployment statements below describe the earlier checkpoint.

Planning request: September 8, after opening the local app for user testing. The user subsequently authorized the first feature. Direct chat and the subsequent chat/reporting refinement are now implemented and locally verified. The user paused XP to polish existing features; the remaining phases are proposals. Deployment remains deferred.

**Latest status, September 9:** All seven phases of the [selected chat plan](TEXT-CHAT-IMPLEMENTATION-PLAN-2026-09-08.md) are delivered locally: personal deletion/clear/delete chat, inbox organization, search/reading, drafts/composer/emoji picker, reactions/curated stickers, interaction polish and integrated verification. See the [complete delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md) and subsequent [mobile/gameplay/picker fixes](MOBILE-POLISH-2026-09-09.md). Typing/receipts remain optional and unimplemented; general photo/video/file uploads, GIFs, custom/animated stickers and voice remain outside scope.

## Shared brief

Goal: polish the existing experience, complete agreed social slices, then add meaningful learning progression to the QuizUp-inspired app.
Current foundation: gameplay, tournaments, Activity, account entry, saved review, reporting, directed player following and mutual-friends-only direct chat are implemented locally.
Constraints: work locally, alone and sequentially; preserve existing accounts, friendships, ratings and production data.
Approach: finish one complete player/backend/admin journey before starting another.
Current checkpoint: the selected chat plan and the reported mobile fixes are complete locally. Keep XP and deployment paused; the remaining roadmap sections are proposals for a later user decision. Use the delivery records above as the current baseline.

## 1. Direct chat — delivered locally

The user confirmed mutual friends only. The delivered text version checks mutual friendship and blocking on every new send. See the [delivery and verification record](DIRECT-CHAT-2026-09-08.md). The agreed scope is recorded below.

- Messages inbox with real conversations, latest message, unread count and empty/error states.
- Text conversation opened from a friend's profile or People actions. Preserve the existing five-item main navigation; provide a clear Messages entry in the header/People area.
- Persistent ordered history, older-message pagination and participant-only access.
- Sending, saved and failed states. Retrying a failed message keeps its identity; reconnection catches up without duplicating messages. “Sent” means saved by the server, not read by the recipient.
- Unread counts reconcile after reading, reloading or using another device. Notification behavior respects the player's settings.
- Blocking or removing friendship stops new messages. Implemented history policy: previous messages remain available to their participants and can be reported; a deleted account has an explicit unavailable state.
- Report a message with an immutable, server-verified snapshot and relevant bounded context in the existing moderation queue. Administrative access to reported content must be authorized and audited.
- Enforce permissions on the underlying messaging transport as well as the visible button and RPC. A direct channel request must not bypass friendship or blocking.

Completion means two accounts can exchange real messages, recover after a connection loss, see accurate unread counts and report/block within the conversation. A third account cannot read their history. Concurrent retries create one message, and a block racing with a send has a defined, tested outcome.

Subsequent refinements deliver reply quotes, swipe-to-reply, long-press actions, copy, and author-only edit/delete for both participants within 15 minutes. The complete chat pass adds personal removal, organization/mute/archive, search and reading, persistent local drafts, emoji, reactions and stickers through migrations 057–059. General attachments, voice, groups, typing and public read receipts remain outside the selected delivery.

## 2. Learning progression — paused until the existing-feature polish is reviewed

- Real XP and topic levels with visible progress and criteria.
- Earned titles that players can equip on their profiles.
- Administrator-controlled rules, thresholds and eligible match modes.
- An award ledger tied to completed matches, so retries cannot award progress twice.
- Explain the distinction between learning progress and competitive MMR. Keep existing ratings intact.

Decide the XP formula, practice eligibility, repeat-play limits and whether old matches qualify before implementation. The current startup cleanup of old achievements must be reconciled with the new progression model.

Optional companion feature: targeted practice from incorrect or unanswered review items. This is a new proposal, separate from the already delivered incorrect-only review filter. New practice should use eligible current questions while the historical review preserves its original snapshot.

Completion means a qualifying match awards exactly the expected progress, refresh preserves it, and only earned titles can be equipped. Rule changes have a defined effect on existing progress.

## 3. Topic community — separate product decision

Start with topic-bound text posts, comments and reactions, with links to player profiles. Reuse following where useful for discovery, but define feed visibility and ordering explicitly.

Before building, decide who may publish, whether posts need preapproval, which languages/topics are supported and who moderates. Include reporting, moderation states, ownership checks, blocked-author behavior and useful destinations for removed content.

Completion means another permitted account can see a real post and interact with it; duplicate submits/reactions remain safe and moderation changes appear consistently. Image uploads and a general social feed are later expansions.

## 4. Discovery and personalization

- Recommend topics and players using actual interests and activity, with a useful empty state for new accounts.
- Add People filters only for stored, permitted attributes.
- Consider avatar/cover uploads with a complete upload, validation, storage and moderation flow.

Do not invent location, age, online presence, XP or achievements to fill the design. Recommendations depend on the preceding features producing meaningful data.

## Verification and release checkpoints

For each phase, verify two-account behavior, authorization, failure/retry/reconnect paths, EN/UZ layouts, keyboard access and reduced motion where relevant. Use owned local test accounts and clean up fixtures.

Capture a reviewed source-control checkpoint before the next release. Capacity testing, including concurrent tournament sessions, remains a controlled test milestone; previous bracket tests do not demonstrate 128 simultaneous human sessions. Keep deployment deferred until the user resumes that work.

## Current local verification

Following has migration 054, directed persistence, visibility-aware counts/lists, block integration and EN/UZ UI. The completed checks include 64 client tests, 284 server tests with 21 skipped, six opt-in PostgreSQL follow checks and three dialog browser regressions. A two-account browser journey covered follow/unfollow, lost-response retry, reload, counts, blocking and deleted accounts. Separate 45-player list checks covered paging/retry and EN/UZ layouts at 320, 390, 768 and 1280 pixels. Client/server builds passed. These checks are scoped verification, not a claim that the whole roadmap is complete.

The local app remains available for user testing at http://localhost:5200 and the admin at http://localhost:3001. Chat is implemented locally; its complete verification and limits are in the delivery record. Learning progression has not been started and is paused in favor of existing-feature polish.
