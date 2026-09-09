# Chat and reporting polish — September 8

Historical record of the first polish pass. The later [complete chat delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md) implements the selected seven-phase extension and supersedes this document's chat scope limits.

The user paused new feature work to improve what is already built. They requested a Telegram/WhatsApp-like chat experience with convenient gestures, and confirmed that each participant may edit or delete their own messages for both people only within 15 minutes of sending. This record supersedes the initial text-chat exclusions in the earlier delivery record. Work remains local and sequential; XP, community publishing and deployment have not started.

## What is implemented, and how complete is it?

| Area | Delivered locally | Current quality assessment |
|---|---|---|
| Quiz and tournaments | Ranked/practice play, question/reveal/results, rematch/recovery, tournament registration, brackets, readiness, series and results; admin configuration and recovery | The core journeys have substantial implementation and local verification. The documented production incident was fixed separately. This is not evidence of production capacity at 128 simultaneous human sessions. |
| Home, topics and rankings | Real identity, tournament entry, followed topics, topic search/collections, rank filters and current season | The reference composition and paper/coral/ink design were implemented. These screens should participate in the next consistency review. |
| People, profiles and history | Search, friends/requests, challenges, blocks, directed following, own/public profiles, editable profile, saved participant-only reviews and history filters | Working data and responsive layouts are delivered. Profile/history/follow-list hierarchy and interaction consistency remain candidates for the next polish pass. |
| Activity and account entry | Paginated notifications, real unread state and destinations; EN/UZ login/register, referral and session recovery | Functional and responsive checks are recorded. Cross-screen visual consistency still deserves a dedicated pass. |
| Direct chat | Mutual-friend messaging, durable history, shared unread state, retries/reconnect, replies, edits, deletion and reporting | The chat refinement described below is locally verified. It is a complete bounded text-chat slice, not feature parity with a general-purpose messenger. |
| Reporting | Question/player/message reports, saved evidence, configurable reasons, user status and audited administrator review | The submission, case list/detail and administrator queue have been refined and locally verified. |

“2026 suitable” is a design judgment, not a certification. The original chat was a basic working surface; the first report UI was serviceable but visually plain. This pass improves hierarchy, density, direct manipulation, recovery and access to secondary actions. Context menus and progressive disclosure are established interaction principles, not evidence that more controls automatically make an interface more advanced. References: [Apple context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus) and [Nielsen Norman Group on progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/).

## Chat changes

- Desktop has a conversation sidebar and an active thread in one workspace. Mobile switches between the inbox and the conversation. The header, scrolling history and growing composer have separate, stable positions.
- The inbox has actual server-side participant-name/username search, previews, timestamps, unread badges and a friend picker for starting a conversation. It preserves cursor paging and explicit failure/retry states.
- Messages use grouped incoming/outgoing bubbles, date separators, an edited label and a single sent check. The check means saved by the server; it does not claim the recipient has read the message.
- Swipe a message right to reply. Hold it to open its actions on touch devices; desktop supports right-click and the actions button. Vertical scrolling remains available, and keyboard users can reach the same actions and close them with Escape.
- Reply quotes show the current original message. Editing the original updates loaded quotes; deleting it replaces both the original body and its quote with “Message deleted.”
- Reply, copy, edit, delete and report appear in the message action menu when applicable. Profile and block are in the conversation menu. Copy has explicit success/failure feedback.
- Editing uses the composer with a separate edit draft, preserving an ordinary unsent draft. A server version conflict requires loading the current message. Both Enter and the send button respect the composer’s disabled state. Account changes remount the chat and report views, clearing their local search, menu and selected-case state.
- Deleting requires confirmation and affects both participants. Only the author may edit/delete, and only within 15 minutes of the original send. Editing does not extend that deadline. The server enforces the deadline; hiding a button is not the permission check.
- New sends and edits require the mutual friendship and no block. Authors may delete their own message within the remaining window after a block. Removing a friendship or blocking does not erase existing participant history.

## Persistence and reporting behavior

Migration [056](../server/migrations/056_direct_chat_message_actions.sql) was applied locally after the backup `logs/backups/local-before-chat-refinement-20260908.dump`. It adds message versions, conversation change revisions, edit/deletion timestamps, reply references, original-send body hashes and an idempotent action ledger. Existing migration 055 data is upgraded; the legacy send function signature remains available.

An append sequence alone cannot discover an edit to an older message. Revision-based catch-up now pages through new or changed messages. Client merging compares versions, updates quotes and advances its synchronized revision only after the batch is complete. Inbox cursors are bound to the user and search query.

An edit/delete transaction locks the pair, checks the author/window/version, updates the message and records the action atomically. An identical retry recovers the committed result without applying the action again, even if the original response was lost. Reusing an action ID with changed inputs is rejected. A retry of the original send recovers the current message without restoring an edited/deleted body. Deleted live messages retain their identity and sequence but have an empty body. The action ledger keeps hashes rather than an additional copy of original text.

Text remains limited to 2,000 JavaScript characters. Send allowances remain 30 per user per UTC minute; edit/delete actions have a separate allowance of 60 per minute. Stable retries do not consume a second allowance. These are fixed server rules, with no new administrative configuration page.

Reports retain the server-verified evidence captured when they were submitted. Later edits/deletions cannot rewrite an existing report or its bounded context. A newly deleted message cannot be newly reported. Report review still requires the existing capabilities and records disclosure in the audit log; there is no unrestricted admin conversation browser.

## Reporting UI changes

My reports now uses compact case cards with type, reason, timestamp and status. The status controls filter the server results. Opening a case shows its saved details and an honest timeline: received, and the latest known review update when available. It does not invent intermediate moderation events.

The report form has a distinct subject excerpt, selectable reason cards, a bounded note area and a clear confirmation. The admin queue uses compact rows at wider sizes and stacked items on smaller screens, while preserving filtering, pagination, permissions, saved context and review behavior.

## Verification

Checks used the local stack and owned fixtures, with fixture cleanup and restoration of the original test-account relationships and allowances. Existing unrelated reports were preserved.

- Client: 73 tests passed. Admin: 45 tests passed. Server: 286 passed, 23 opt-in tests skipped in the general run. Client, admin and server builds passed. Focused lint checks passed for the changed chat/reporting components, chat store and administrator queue/contracts.
- Actual PostgreSQL checks ran separately: seven base-chat checks and five message-action checks, including parent tests. Coverage includes author/foreign access, the deadline, concurrent/idempotent actions, stale versions, changed-input retries, replies, block behavior, retained report evidence and paged recovery of an older edit after many new messages.
- The two-account browser journey covered real touch swipe and long press, clipboard success/unavailable feedback, reply/edit/delete propagation, ordinary-draft preservation, a committed edit with a lost response, offline recovery of an older changed message, expired actions, inbox search and a report through admin review back to the reporter.
- Inbox/history checks exercised 45 conversations and 70 messages, initial/page failures, retries and preservation of reading position. EN/UZ inbox/thread and reporting states passed overflow and axe checks at 320, 390, 768 and 1280 pixels. Additional checks covered long unbroken names/text, a reduced viewport height, real vertical touch scrolling, focus restoration, reduced motion and removed-account history.
- The administrator queue, detail and reason dialog passed the same four width checks. Representative chat and reporting screenshots were visually inspected.
- The gesture regression test verifies that a long-press menu survives finger release, a horizontal swipe replies once, vertical movement does not reply, and keyboard/Escape focus works. Three shared-dialog browser checks also passed. A separate browser check confirmed that owner reset immediately clears the chat search/friend picker and an open report case without database fixtures.

QA found and fixed three visible/accessibility defects: a finger release immediately dismissing the long-press menu, outgoing bubbles incorrectly aligned on desktop, and a missing semantic role on the sent indicator. The final layout assertions include outgoing alignment. Fixture/selector corrections and waiting for form animations before contrast checks are harness corrections, not hidden application failures.

Ignored evidence: `logs/chat-refinement-live.log`, `logs/refined-chat-layout.log`, `logs/refined-reports-layout.log`, `logs/chat-refinement-actions-sql-final.log`, `logs/chat-refinement-server-tests-final.log`, client/admin test and build logs, `logs/chat-gestures-final.log`, `logs/refinement-account-ui.log`, and `logs/refined-*.png`.

These checks cover desktop Chromium and simulated touch/viewport behavior. They do not establish behavior on physical iOS/Android devices, native Telegram keyboard insets, or production capacity.

## Scope still outside this pass

Stickers, attachments, voice messages, reactions, typing indicators, public read receipts, per-chat mute/archive, groups, search within message text, jumping to an older quoted message and full conversation clearing are not implemented. Private unread tracking already works; it is distinct from public read receipts. Deletion applies to individual authored messages within the agreed window.

Next: review the delivered chat with the user, then polish consistency across People/Profile/History and Activity before returning to XP decisions. The broader application should not be described as fully perfected. The local client is [localhost:5200](http://localhost:5200/#/messages), and the admin is [localhost:3001](http://localhost:3001/reports). Deployment remains deferred.
