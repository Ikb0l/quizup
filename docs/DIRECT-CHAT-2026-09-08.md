# Direct chat — local delivery, September 8

Historical record of the initial chat delivery. The subsequent [complete chat delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md) adds personal history management, inbox organization, message search/reading, durable drafts, emoji, reactions and stickers, with current verification and limits.

Text chat is implemented and locally verified. The subsequent [chat and reporting polish](PRODUCT-POLISH-2026-09-08.md) adds the responsive messenger redesign, replies, swipe/long-press actions, author-only edit/delete for both participants within 15 minutes, and migration 056. XP is paused while existing features are refined.

The initial delivery completed the first feature in the September 8 roadmap and the S50/S51 screen families. The user confirmed mutual friends only, then authorized implementation. Migration 055 was applied locally after a backup. No VPS changes were made.

## Player experience

Messages opens from the Home or People header. A friend's profile has a Message action, including when they are offline. The inbox shows actual conversations, previews, dates and unread counts, with cursor pagination, empty states and retry. New message now opens a searchable friend picker. Participant-name/username search runs against the full server inbox. Desktop shows the sidebar beside the active conversation; mobile switches between these views. Routes are `#/messages` and `#/messages/:peerId`.

Conversations have ordered text messages, older-history paging, sending/saved/failed states, profile access, message reporting and blocking. Enter sends; Shift+Enter adds a line. Long text wraps and HTML remains plain text. English and Uzbek use the existing white/coral/ink design. The fixed header and composer leave the message history scrollable, including at a reduced viewport height.

“Sent” means the server saved the message. It is not a recipient read receipt. A failed or uncertain send retains its original body and request ID for an explicit Retry. The browser keeps at most 20 pending messages in account-specific session storage for reload recovery, accepting entries up to 24 hours old. Logout clears them. If storage is unavailable, the UI explains that reload recovery is unavailable. Ordinary drafts stay in memory; the full conversation history is not cached in browser storage.

New messages follow the bottom only while the player is already there. Reading earlier messages preserves the position and shows a Latest messages action. Read acknowledgements occur for a focused, visible conversation at the bottom, with report/block dialogs closed. Reload, reconnect and another session reconcile unread counts. A failed read acknowledgement can retry after a successful catch-up.

## Permissions and persistence

- Every new send requires two active, existing accounts, both native friendship edges in the accepted state, and no application block in either direction. A one-way follow, friend request or visible button does not grant access.
- Removing friendship or blocking stops new sends in both directions. Existing participants retain their saved history and reporting access. A removed or disabled peer appears unavailable. A removed/disabled owner cannot retrieve history with an old authentication token.
- The server derives the owner from authentication and checks participant membership for history and read acknowledgements. Inbox cursors are bound to that owner. Third parties cannot obtain a conversation by supplying another user's ID.
- Native Nakama channel joins, message sends/updates/removals and history listing are denied by registered runtime/API hooks. Direct channel calls cannot bypass the chat RPC permissions.
- Migration [055](../server/migrations/055_direct_chat.sql) adds unique conversation pairs, original message snapshots, monotonic read counters and per-user send allowances. Migration 056 subsequently adds controlled edits/deletions, versions, replies and revision-based catch-up; the refinement record is the current behavior contract. It depends on migration 054's relationship locks. A local backup is in `logs/backups/local-before-chat-20260908.dump`.
- One database transaction checks permission, reserves the allowance, assigns the next sequence and saves the message. Failed persistence rolls back the sequence and allowance. A unique sender/request ID makes retries recover the saved message (its current version after migration 056); a changed body or target cannot reuse it. A retry after blocking can recover its already saved receipt but cannot create a new message.
- Blocks and native friendship mutations share the relationship lock with sends. The operation that obtains the lock first defines the outcome: a prior removal prevents the send; a prior committed send remains in history.

Text is limited to 2,000 JavaScript characters at the RPC and composer, with database length validation as well. New messages have a fixed server limit of 30 per user per UTC minute across conversations. Saved retries do not consume another allowance. These v1 limits are server rules, with no new administrative configuration screen.

Messages use PostgreSQL persistence, not socket-only history. Transient notification 120 carries only a refresh signal, peer/message IDs and an alert flag, never message text. The recipient's existing general notification preference and quiet hours govern the generic in-app alert. Refresh signals still reconcile history and badges. Visible sessions also refresh every 15 seconds and on focus/reconnect, repairing missed notifications. This version adds no operating-system or mobile push delivery service.

## Reporting and administration

Each received message has a Report action using the existing reason picker and My reports status flow. The server verifies that the reporter is the recipient and that the target authored the selected message. It saves the original message and at most five nearby messages from that same conversation; submitted client text is not evidence.

Authorized report detail/review responses show that saved context in the existing admin queue. Each disclosure inserts a `report_message_view` audit entry in the same SQL statement that reads the context; an audit failure prevents disclosure. Existing review capabilities, private moderator notes, version protection and public outcomes remain in effect. Administrators get reported excerpts, not a new unrestricted conversation browser.

Identity/message snapshots intentionally survive account deletion so the remaining participant and an authorized report reviewer can access the retained record. Migration 056 permits an author to edit/delete a live message within 15 minutes; existing report evidence remains immutable. There is no automatic retention expiry. Attachments, voice, groups, typing indicators, per-conversation mute/archive and public read receipts remain outside the delivered scope.

## Initial delivery verification

The counts below record the first delivery. The [refinement record](PRODUCT-POLISH-2026-09-08.md) has the newer builds, tests, gesture regressions and UI verification.

All checks used the local stack and owned fixtures, which were removed afterwards. Client, admin and server builds passed. The full client suite passed 70 tests; admin passed 45; server passed 284 with 22 opt-in checks skipped. The chat PostgreSQL suite ran separately and passed all seven checks, including its parent test. Six focused chat store tests also passed.

The PostgreSQL checks cover mutual friendship, concurrent retries, failed-save rollback, rate limits, participant-only history, read races, timestamp-tie inbox cursors, catch-up and block/friendship deletion racing a send in both orders. They also cover original bounded message reports, foreign-context rejection, authorized audited access, audit failure and deleted accounts.

Real browser journeys verified:

- Two accounts exchanging messages, profile/header entry, reload persistence, unread/read state and native transport bypass rejection.
- A committed send whose response was lost, an identical retry producing exactly one saved message, and a failed-before-send outbox recovered after reload.
- Reporting an original message, viewing its audited admin context, saving a moderation outcome, and retrieving that outcome as the reporter.
- Blocking through the conversation, both send directions denied, and retained readable history.
- Initial/page failures and retries through 45 conversations and 70 messages, with unique results and preserved scroll position.
- A real offline/socket interruption followed by 65 missed messages recovered through multiple catch-up pages without gaps or duplicates.
- Incoming messages staying unread while viewing earlier history, Latest messages acknowledgement, and two sessions sharing read state and header counts.
- EN/UZ inbox/thread layouts at 320, 390, 768 and 1280 pixels, long messages/names, a 480-pixel viewport height, Home/People entries, report/block dialog focus and Escape, OS/app reduced motion and removed-account history. Checked states passed axe and page-overflow assertions; representative screenshots were visually inspected. The browser journeys recorded no uncaught page exceptions.

Ignored evidence is in `logs/direct-chat-live.log`, `logs/direct-chat-layout.log`, `logs/direct-chat-reconnect.log`, `logs/direct-chat-sql-final.log`, `logs/direct-chat-client-final-tests.log`, the build logs and matching screenshots. Early live-harness failures came from fixture friendship counters and selectors; the corrected journeys above completed and restored the original relationships. These scoped checks do not establish production capacity or native mobile/Telegram keyboard behavior.

The app remains at http://localhost:5200 and admin at http://localhost:3001. Learning progression has not been started and is now paused. The user requested polishing existing features first; see the refinement record for the current inventory and next consistency review.
