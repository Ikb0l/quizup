# Complete chat — local delivery, September 8, 2026

**September 9 follow-up:** The [mobile polish record](MOBILE-POLISH-2026-09-09.md) supersedes the picker presentation below: taps now send stickers directly, hold/context-menu opens preview, the last tab/pack is remembered, stickers appear at their final size and reaction changes preserve message positions. The delivery and server guarantees in this record remain applicable.

The selected chat scope is implemented locally: all 14 core text-chat features, the surrounding inbox/conversation/composer experience, an emoji picker, reactions and static stickers. This record accompanies the [seven-phase implementation contract](TEXT-CHAT-IMPLEMENTATION-PLAN-2026-09-08.md) and supersedes the chat scope limits in the earlier [initial delivery](DIRECT-CHAT-2026-09-08.md) and [polish record](PRODUCT-POLISH-2026-09-08.md).

The client is available at [localhost:5200/#/messages](http://localhost:5200/#/messages); administrative report review is at [localhost:3001/reports](http://localhost:3001/reports). Changes are in the existing working tree. Implementation and database activation were local; VPS deployment and XP work remain paused.

## Delivered behavior

| Phase | User-visible result | Acceptance evidence |
|---|---|---|
| P1 — Personal history | Delete any message for me; clear history while retaining the row; delete chat and its draft; explicit author-only delete for everyone | Two accounts and a second session verified different personal histories, safe quotes/retries, fixed confirmation boundaries, later-message survival and reopening after deletion |
| P2 — Inbox organization | All/Unread/Archived, up to five pins, archive/unarchive, one-hour/eight-hour/indefinite mute, manual unread reminder and mark read | Filtered multipage inbox, pin ordering/limit, account-wide settings, archive persistence after arrivals, accurate counts and actual muted/unmuted alerts |
| P3 — Search and reading | Search visible messages, paged results, reply jumps, highlighted context, return to results/reading position, first-unread entry and earlier/later paging | Search beyond loaded history, distant jumps without acknowledging an unseen gap, stable anchors, incoming-message indicator, disappearing target and a measured 20,085-message search fixture |
| P4 — Drafts and emoji | Local drafts/reply IDs, separate edit buffer, caret-aware emoji insertion, categories, EN/UZ search, supported skin tones and recents | Refresh/new browser context, account isolation, unavailable reply, denied/corrupt storage, 2,000-character boundary and complete emoji sequences |
| P5 — Reactions and stickers | Quick/full reaction picker, replace/remove, counts/participants; two sticker packs with search, preview, explicit send, favorites and recents | Cross-session reactions, identical lost-response retries, sticker replies/search/report evidence, missing/retired assets, personal removal and blocked-chat permissions |
| P6 — Interaction finish | Mobile/desktop layouts, usable menus/gestures/composer, readable message alerts, loading/errors and accessible focus/announcements | 37 EN/UZ layout and accessibility states, keyboard/IME/touch input, short viewport, enlarged text, long names/messages and inspected screenshots |
| P7 — Integration | Builds, regression checks, cross-feature journeys and delivery record | Results and limitations below |

Send, reply, copy, edit and delete for everyone retain their existing behavior. Only the author can edit or delete for everyone, within 15 minutes of the original send; edits and reactions do not extend that deadline. Sticker messages offer reply, reactions, reporting and deletion; text editing and Copy text are absent for stickers.

Clear/delete use the history boundary captured for confirmation. A retry cannot widen it. Newer messages survive; a genuinely new text or sticker message can reopen a deleted chat. Clear history preserves the ordinary draft. Delete chat clears the account's relevant draft, reply/edit selection, open picker and discarded failed sends when its acknowledgement arrives, including from another session.

Private removal is enforced in history, inbox previews, unread counts, search/context, quotes, change catch-up and duplicate-send/action receipts. The other participant retains their copy. New reports cannot obtain personally hidden evidence; previously submitted reports retain their saved server-verified context.

Manual unread is a reminder, separate from the real unread count. Muting suppresses the existing generic in-app alert while data and counts continue to update. Archived chats stay archived after incoming messages. Automatic read acknowledgements require visible traversal of the fetched range; a search jump or a retry after skipping unread content cannot acknowledge an unseen gap.

## Expression assets and local storage

The emoji picker contains 1,914 base emoji and 3,944 complete sequences including tone variants, with EN/UZ labels. The app bundles a local Noto Color Emoji fallback; picker queries and message text are not sent to an external asset service.

The sticker catalogue contains 16 licensed Microsoft Fluent Emoji 3D PNGs in Faces and Study & celebrate. Catalogue IDs and versions are validated by the server; arbitrary image URLs and uploads are unavailable. Existing asset versions and descriptions are immutable and retained for history and administrative report evidence. Retired versions disappear from new selection/send paths, while retries of already committed sends still recover safely. A missing image offers a dimension-preserving fallback and image-only retry. See [asset provenance and reproduction](CHAT-EXPRESSION-ASSETS.md).

Drafts are local to the browser and account, bounded to 50 conversations and 2,000 characters each. They store a reply ID rather than copied reply text. Sticker recents and favorites are account-specific local preferences, capped at 30 and 50. Explicit sign-out clears the account's private local chat state. Failed-send recovery remains a separate bounded outbox with stable request identity; sending a sticker preserves the ordinary text draft.

## Server and migration boundary

Additive migrations [057](../server/migrations/057_direct_chat_management.sql), [058](../server/migrations/058_direct_chat_organization.sql) and [059](../server/migrations/059_direct_chat_expressions.sql) were applied to the local database in order. Each activation checked that no matches were active, verified a database backup and checked runtime health after restart. Backups and activation logs remain under the ignored `logs/` directory.

Mutual friendship and both-direction block checks still authorize new communication. Personal preferences never notify the other participant. Removing an existing reaction remains permitted after blocking when its message is still visible; adding/changing a reaction is denied. A reaction changes the conversation's catch-up revision without changing message sequence, text version, edit deadline, ordering or unread totals.

Owner-aware serializers and durable action receipts prevent a late response from restoring hidden content. Client reconciliation separately tracks shared conversation/message revisions and private member versions. An older history response cannot replace newer reaction data or regress the active conversation's metadata.

Production activation must deploy the visibility-aware server and compatible clients together. After personal removals exist, retain this server behavior or forward-fix it; an old server that ignores visibility would expose hidden history. No destructive down migration or VPS deployment was performed.

## Final verification

| Check | Result |
|---|---|
| Client, server and admin production builds | Passed |
| Full client and admin lint | Passed |
| Full server suite, with `RELIABILITY_SQL_TESTS=1 TOURNAMENT_SQL_TESTS=1` | 368 passed, zero failures/skips |
| Full client state/unit suite | 85 passed, zero failures/skips |
| Focused report/review checks after lint fixes | 8 passed |
| Full admin suite | 46 passed across 9 files |
| Client browser regressions | 10 passed: auth, conversation paging/read retries, actual touch gestures and shared-dialog focus |
| EN/UZ responsive/accessibility journey | 37 states passed axe WCAG A/AA checks and horizontal-overflow checks; visible composer assertions passed |
| Final two-account expression/report journey | Passed, including second session, lost responses, failed catalogue/image loading, block/remove/report, retirement and personal visibility |
| Final inbox, search/reading and draft journeys | Passed; the diagnostic draft journey also passed on repetition |
| Whitespace check for changes outside the paused MMR file | Passed |

The general server run includes real PostgreSQL checks for authorization, outsider access, rollback, concurrent retries, rate limits, personal visibility, organization, search/context, sticker validation, reactions and report evidence. Test tables/functions are in owned schemas that are removed afterwards. Browser fixtures are removed and the original QA-account relationships, counters and allowances are restored; unrelated data and reports are preserved.

The 20,085-message search fixture recorded approximately 1,489 ms for the test RPC invocation, including the synchronous test adapter overhead, and 5.07 ms for the measured text-search SQL plan. This is a local functional performance check, not a production capacity claim.

Final review found and fixed stale conversation metadata after a late history response, a read-retry path that could acknowledge skipped content, delayed dismissal of a picker after remote deletion, a shrinking sticker preview, and unreadable/missing-icon chat alerts. Existing report/review lint errors were resolved while preserving the report payload and resetting the review filter when its dialog reopens.

The responsive journey covers English and Uzbek at 320, 390, 768 and 1280 pixels, with thread, conversation menu, emoji picker and sticker preview at each width. Additional states cover a 420-pixel-high viewport, 200% root text, long names and a narrow message toast. Browser checks exercise desktop Enter, Shift+Enter, IME protection, coarse-pointer multiline Enter, touch swipe/long press/vertical cancellation, Escape/focus restoration and plain-text HTML rendering. Earlier live verification also exercised vertical touch scrolling and reconnect recovery.

Evidence logs include `chat-final-client-build.log`, `chat-final-client-lint.log`, `chat-final-client-tests.log`, `chat-final-client-fix-tests.log`, `chat-final-server-tests.log`, `chat-final-admin-build.log`, `chat-final-admin-lint.log`, `chat-final-admin-tests.log`, `chat-final-browser-tests.log`, `chat-final-integration.log`, `chat-final-organization-live.log`, `chat-final-reading-live.log`, `chat-final-drafts-live.log`, `chat-final-drafts-repeat.log` and `chat-interactions-live.log`. Phase journeys and their scripts remain under `logs/chat-management-*`, `chat-organization-*`, `chat-reading-*`, `chat-drafts-*` and `chat-expressions-*`. Representative images are `chat-complete-*` and `chat-expressions-*`.

Final browser-harness corrections account for development Strict Mode issuing more than one catalogue request, immediate dismissal of a picker after remote deletion, and a new-message alert arriving before its inbox preview refreshes. Mark read captures the displayed boundary, so the all-read assertion now waits for the latest preview. One draft journey exceeded its five-second sent-message polling limit; two diagnostic reruns passed without further application changes. This timeout was not attributed to an established application defect.

The full repository whitespace check still reports an existing CRLF/trailing-space line in `server/src/main/mmr.ts:358`. That paused MMR file was preserved. Other changed tracked paths pass `git diff --check`.

## Coverage limits

Verification used desktop Chromium and browser touch/viewport emulation. Physical iOS/Android keyboards, native Telegram insets and device back gestures still need hardware checks. The work has not been deployed to the VPS.

Typing indicators and public delivery/read receipts were optional and remain outside this delivery. Photos/videos/documents, GIF search, custom or animated stickers, voice/calls, groups, forwarding, scheduling, AI and background push were outside the selected scope. The sent check means saved by the server.
