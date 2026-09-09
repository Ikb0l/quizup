# Complete chat — text, emoji, reactions and stickers

September 8, 2026. The user selected all 14 core text-chat features and the surrounding inbox, conversation, composer, reading, feedback and accessibility experience, then added stickers and emoji. The extension below includes an emoji picker, message reactions and curated sticker messages. All seven phases are now implemented and locally verified; this document retains the agreed behavior and acceptance contract. See the [complete delivery record](COMPLETE-CHAT-DELIVERY-2026-09-08.md) for results, local activation and device/deployment limits.

This document supersedes the scope and phase order in the earlier [research proposal](CHAT-RESEARCH-AND-PLAN-2026-09-08.md). The [feature catalogue](CHAT-FEATURE-CATALOGUE-2026-09-08.md) remains research background. The earlier [polish record](PRODUCT-POLISH-2026-09-08.md) documents the baseline before these seven phases.

## Scope and constraints

- Goal: complete everyday one-to-one text conversations, including managing old history, finding messages, returning to unfinished conversations and recovering from failures.
- Include every core feature in the user's table, plus both mobile and desktop inbox/thread layouts, header/profile access, message appearance/actions, reply navigation, composer, reading position, new-message feedback and accessibility.
- Preserve mutual-friend authorization for new sends, existing block/report behavior, original report evidence, EN/UZ, current app navigation and visual system. Editing and deleting for everyone remain author-only and limited to 15 minutes from the original send, enforced by the server.
- Add an emoji picker, emoji reactions and a curated sticker picker with packs, search, preview, recents and favorites. Ordinary emoji entered from a device keyboard continues to work. Sticker assets are a bounded addition to the text-chat scope.
- Typing indicators and delivered/read receipts remain optional and outside the required completion gate. Current “Sent” means saved by the server. Photo/video/document uploads, GIF search, custom sticker uploads, voice, calls, groups, forwarding, scheduling, AI and background push remain outside this plan. Start with static sticker packs; animated stickers are a later extension.
- Implement locally, alone and sequentially. XP and VPS work remain paused. Preserve the existing working tree and local data. Each phase includes its server behavior, actual UI, failure handling and relevant verification.

The concrete defaults below resolve routine implementation choices. They are the implemented product defaults; the user did not individually specify every limit or interaction.

## Coverage of the selected features

| Selected feature | Inspected baseline | Work and phase |
|---|---|---|
| Send, reply and copy | Present, including touch gestures and clipboard error feedback | Preserve and verify with new visibility rules in P1, quote navigation in P3, composer in P4 |
| Edit messages | Author-only, server-controlled 15-minute window; versioned edits and label | Preserve deadline, draft separation, conflict/retry behavior and all projections, P1/P6 |
| Delete for everyone | Same 15-minute author policy; tombstones, stable action identity | Preserve; make the personal/everyone choice explicit, P1 |
| Delete for me | Missing | Account-wide individual-message visibility, P1 |
| Clear history | Missing | Personal history removal while retaining the row, P1 |
| Delete chat | Missing | Personal history removal plus removing the inbox row, P1 |
| Pin and archive | Missing | Persistent pin/unpin and archive/unarchive, P2 |
| Mute | Global notification preference exists; no conversation mute | Account-wide per-conversation mute for actual chat alerts, P2 |
| Search | Server search by participant name/username exists | Search visible message text within a conversation, result paging and context navigation, P3 |
| Jump to replied message | Quotes exist; original is not navigable | Viewer-authorized context lookup and highlighted target, P3 |
| Unread controls | Private unread counts and read acknowledgements exist | All/Unread views, manual reminder/read actions, visibility-aware totals and reading behavior, P2/P3 |
| Saved drafts | Ordinary drafts live in memory; failed sends have separate session recovery | Account-specific durable drafts on this browser/device, P4 |
| Reliable sending/history | Ordering, retries, revision catch-up, older-page anchor and Jump to latest exist | Extend reconciliation to personal changes, query/context navigation, drafts and sticker sends, P1–P6 |
| Block and report | Present, with server-verified saved evidence | Preserve communication restrictions and saved cases; new reports respect reporter visibility and sticker evidence, P1/P5/P6 |

Existing features are maintained and extended rather than scheduled as if absent. No new completion claim is based solely on an existing test count.

### Added expression features

| Feature | Inspected baseline | Work and phase |
|---|---|---|
| Emoji picker | Emoji can already be typed/pasted as text; no app picker | Categories, EN/UZ search labels, recent emoji, supported skin-tone variants and insertion at the caret, P4 |
| Message reactions | No reaction storage or UI | Quick emoji choices, full picker, counts/participants, add/change/remove my reaction and cross-session synchronization, P5 |
| Sticker messages | No sticker message kind or catalogue | Curated packs, search, preview, recents/favorites and reliable sticker sends integrated with replies, deletion and reporting, P5 |

## Product behavior contract

### 1. Personal removal and deletion for everyone

| Action | My account | Other participant | Confirmation |
|---|---|---|---|
| Delete for me | Hide this sent or received message at any age, including a deleted-message placeholder | No change | Identify this message and say “Only from your chat” |
| Delete for everyone | Existing deleted marker replaces my own eligible message | Same marker | Clearly say both participants; only offer within 15 minutes |
| Clear history | Hide the confirmed history; keep the existing inbox/archive placement and empty conversation row | No change | “Clear history for you?” and explain the retained row |
| Delete chat | Hide the confirmed history and remove the row from All, Unread and Archived; clear its pin and reminder | No change; does not block or unfriend | “Delete chat for you?” and explain that future messages can reopen it |

Personal removal synchronizes across the account's sessions/devices. A disconnected session applies it when it reconnects; it must not restore an old local copy into current server-backed results. There is no restore command for personal history removal in this scope. Archive/unarchive remain reversible.

Clear/delete use a fixed server-issued history boundary shown by the confirmation flow. A retry repeats that same action and boundary. Text or sticker messages committed after the boundary survive, including those arriving while confirmation is open. A delete with newer visible messages leaves/reopens the row with those messages and explains that new messages arrived. Editing or reacting to an old hidden message cannot reopen the row.

Example: delete through message 80. The other person keeps messages 1–80. Their new message 81 makes the chat appear with 81; the old history remains unavailable to you. Opening their profile and deliberately starting the chat also opens a fresh view without restoring old messages. A quote referring to hidden message 40 says “Original message unavailable.”

Clear history preserves the ordinary unsent draft. Delete chat also discards that conversation's draft, reply/edit selection, sticker preview and locally stored failed-send content after successful acknowledgement; disclose any affected unsent messages in the confirmation. Both actions stop automatic local retry of discarded pending items. A send already in flight is resolved against the fixed boundary: a committed earlier message stays hidden; an actual later message survives. Closing a dialog or failing the request must not silently destroy the draft.

All render/read paths share the same visibility rule: messages, previews, search snippets, unread totals, quoted originals, context jumps, change catch-up and duplicate-send/edit receipts. New reports cannot retrieve a personally hidden target or hidden surrounding context. Previously submitted reports retain their separate saved evidence and case receipts.

### 2. Inbox organization and alerts

- Main inbox: All and Unread filters, participant search, and an Archived destination with its own unread indicator. Filters and search apply on the server before pagination. Empty and failed states refer to the selected view.
- Pin: up to five conversations in the main inbox, most recently pinned first; the remainder sort by latest visible sent message and a stable ID tie-breaker. Provide pin/unpin in the row menu. Drag reordering is not required.
- Archive: moves the conversation out of the main inbox and removes its pin. It stays archived when messages arrive until explicitly unarchived. Archive and mute are independent.
- Mute: one hour, eight hours or until unmuted, based on server time. Suppress the existing in-app new-message alert while still fetching messages and updating unread counts. Global notification settings still apply. Show mute state and expiry in the menu. This phase does not introduce a new push service or sound system.
- Manual unread: a private reminder dot, separate from actual unread-message counts. It participates in the appropriate Unread filter without inventing an extra unread message. Opening that conversation clears its reminder; marking an already open conversation unread returns to the inbox so it remains useful.
- Mark read: clear the reminder and acknowledge the confirmed message boundary; a later message stays unread. Actual counts exclude personally hidden history and deleted-message tombstones. Muted and archived visible unread messages remain included in the global Messages count.
- Clearing history preserves archive/pin/mute; deleting chat removes archive/pin/reminder and preserves mute as a preference for future contact. A new text or sticker message can reopen a deleted conversation in the main inbox. Personal state changes never alter the other person's settings or send them an alert.

### 3. Search, replies and reading

- Keep participant search in the inbox. Add an explicitly labelled “Search messages” control within a conversation; search all permitted text, not only loaded history. Case-insensitive literal text search must handle English, Uzbek, punctuation, emoji and short queries predictably. Bound query length and result pages.
- Results show author, date/time and a highlighted plain-text snippet, newest first. Selecting a result loads a bounded window around the original, highlights it and offers return to the previous results/reading position. Query and cursor must match; late results from another query/account/conversation are discarded.
- Quoted messages are keyboard-accessible controls using the same context lookup. Hidden, deleted or otherwise unavailable originals receive useful feedback without revealing their body or leaving a permanent spinner.
- Initial entry opens at the first visible unread incoming message with a “New messages” divider, even when it is older than the latest page. With no unread messages, restore the session's valid reading anchor, otherwise show the latest messages.
- Load earlier and later context pages without moving the visible anchor. Reuse the existing older-page anchor and Jump to latest behavior. When reading old history, incoming text or sticker messages update a new-message count on that control without forcing a scroll.
- Private automatic read acknowledgements advance through the fetched, visibly traversed sequence range. Jumping to a far-away search hit does not mark an unfetched gap read. Explicit Mark read can clear through its confirmed boundary. Dialogs, a hidden tab or lost focus do not silently mark messages read.
- Edits, deletion, hiding a message and layout changes preserve the reading anchor where possible; if the anchor disappears, use the nearest surviving message. Reset anchors when personal history is cleared and keep them isolated by account and conversation.

### 4. Composer and drafts

- Preserve the growing text box, 2,000-character maximum, near-limit counter, empty-send prevention and sending/failed/retry states. Keep Enter to send, Shift+Enter for a newline and composition-event protection on desktop; touch keyboards retain a usable multiline entry path with the explicit Send button.
- Save ordinary draft text and an optional reply target ID locally per account/conversation, using a versioned, bounded format. Default bound: 50 recent drafts, with no more than 2,000 characters each. Restore after navigation, refresh and closing/reopening the same browser. Do not promise cloud draft synchronization.
- Flush pending draft saves on navigation/page lifecycle changes. Remove a draft when sent or explicitly discarded. Explicit sign-out clears that account's local drafts; account changes never display another account's content.
- Store no copied reply body; revalidate the target before showing its quote or sending. If it became unavailable, keep the typed text and explain how to send without that reply. Edits use a separate temporary buffer and never overwrite the ordinary draft.
- Draft persistence and failed-send recovery remain distinct. Lost-response retry preserves the original request ID, body and reply identity. Storage denial/quota/corruption gives a useful warning and leaves typing/sending usable in the current session.
- Deletion received from another session clears affected draft/reply/edit state according to the removal contract before allowing stale saves to recreate it. For cloud chat state, server versions remain authoritative; local drafts do not override that state.
- Emoji picker: preserve the caret/selection when opening it, insert the chosen Unicode emoji into the ordinary or edit draft without sending, then return focus predictably. Include categories, search using EN/UZ labels/aliases, recent choices and skin-tone variants where supported. Keep complete multi-code-point emoji sequences intact when inserting, editing or enforcing the message limit; an insertion that would exceed the limit leaves the existing draft intact and explains why.

### 5. Conversation presentation and interaction

| Surface | Required finish |
|---|---|
| Inbox | Readable preview/date/badge hierarchy, selected desktop row, compact organization controls and clear empty/loading/retry states |
| Header | Back, actual avatar/name, profile access, accurate available presence, search and a concise conversation menu |
| Bubbles | Distinct incoming/outgoing alignment, sensible grouping/date separators, timestamps, edited labels, visible reply state and deleted placeholders |
| Menus | Long press on touch, right-click/menu on desktop, keyboard opening and Escape/focus return; destructive choices clearly separated |
| Gestures | Swipe-to-reply with a button alternative; vertical scrolling, touch cancellation, text selection/copy and long press do not interfere |
| Composer | Reply/edit context, cancel, autogrow, visible Send, keyboard/safe-area clearance and no loss of normal draft |
| Reading | Stable paging/anchors, first-unread entry, target highlight, back-to-results and new-message/Jump to latest controls |
| Feedback | Sending, sent, retry, copied/copy-failed, reconnect, permissions, deleted target and blocked/removed-friend states describe the actual outcome |
| Accessibility | Semantic labels, logical keyboard order, visible focus, comfortable touch targets, readable contrast, announcements that do not reread history, reduced motion |
| Responsive/localization | EN/UZ at 320, 390, 768 and 1280 pixels; long names/text, enlarged text and short viewports; desktop split view and mobile navigation |

### 6. Reactions and sticker messages

**Reactions**

- Show a compact quick-reaction row in message actions and a More option opening the full emoji picker. Render reaction chips with emoji, count, my selected state and an accessible participant list. They must work with touch and keyboard without interfering with swipe-to-reply or long press.
- Default to one reaction per participant per message. Choosing another replaces mine; selecting mine again removes it. These are changes to my reaction, independent of the 15-minute text-edit/message-deletion window. New or changed reactions require an available, visible, non-deleted message and current communication permission. Removing my existing reaction remains available when communication is blocked, provided the message is still visible to me.
- Reactions are supported on text and sticker messages. Personally hiding a message hides its reactions for that viewer and does not modify the other participant's view. Deleting the message for everyone removes its visible reactions. New reactions cannot restore a hidden/deleted message, move the conversation's latest-message order or increment unread-message counts.
- Use explicit desired-state requests with stable request IDs and versions. Catch up reactions on older messages after missed signals/reconnect, including updates made from another session. Reactions update quietly in this first version rather than producing a separate alert stream. Existing message reporting includes bounded current reaction context when present.

**Stickers**

- Provide an Emoji/Stickers panel with pack tabs, EN/UZ search labels and emoji keywords, a larger preview, recently sent stickers and favorites. Selecting a sticker opens its preview; a clear Send action confirms it. Sending a sticker preserves any ordinary text draft, and can consume a selected reply target. Close/Escape returns focus to the composer.
- Start with a small curated set of licensed static sticker assets, versioned catalogue IDs and accessible EN/UZ descriptions. Track asset provenance and licensing during implementation. Use bundled or first-party-hosted assets; the client cannot send an arbitrary image URL or upload a custom pack through this scope.
- Store a distinct `sticker` message kind referencing a validated catalogue asset/version; do not encode stickers as fake text URLs. Preserve the selected sticker identity and reply target in the outbox so a lost response retries exactly the same send. New sends use the same authorization and send-rate allowance as text. Retired packs stop new selections/sends; a retry of an already committed send still resolves safely.
- Sticker messages support reply, quote navigation, reactions, delete for me, the author's 15-minute delete-for-everyone window, clear/delete chat and reporting. Text editing and Copy text are not shown for sticker messages; replacing a sent sticker is not an edit operation in this scope.
- Inbox previews and quotes show a localized sticker description and a small preview where appropriate; reserve image dimensions to prevent scroll jumps. Message search includes permitted sticker descriptions/keywords, while the picker search queries the catalogue. Missing assets show a stable accessible fallback and asset retry without retrying the message send itself.
- Retain the immutable asset version and description needed to render existing messages and submitted reports when a pack is retired. Extend the administrative report detail to show the saved sticker evidence. Personal removal still applies to message/quote/search/replay responses; the shared public sticker catalogue itself does not contain private conversation data.
- Recents and favorites are bounded, account-specific local preferences for this release (default: 30 recents, 50 favorites). They survive browser reopening, reset on explicit sign-out, and never bleed into another account. Removing a favorite never deletes a message. A retired sticker remains interpretable in history while its picker entry is unavailable for new sends.

## Implementation phases and acceptance gates

| Order | Deliverable | Observable completion |
|---|---|---|
| **P1 — Personal history management** | Participant visibility/state storage, owner-aware read projections, idempotent personal actions, message/clear/delete UI and reconciliation | One participant can delete a message, clear history and delete a chat; the second retains their copy; a second session respects removal; old cursors/quotes/retries cannot restore it; newer messages survive/reopen as specified |
| **P2 — Inbox organization** | Pin/archive/mute, All/Unread/Archived, reminder/read actions, correct previews/order/counts and filtered pagination | More than one page behaves consistently under filters, organization changes, new sends, mute expiry and another session's actions; mute suppresses alerts while counts/data still refresh |
| **P3 — Search and reading** | Message search, result/context navigation, quote jump, first-unread positioning, gaps/anchors and new-message indicator | Find text older than loaded history, jump and return without losing place, read across pages, receive new text while reading older content, and handle a target disappearing during navigation |
| **P4 — Drafts, composer and emoji** | Durable per-account local drafts, reply validation, independent edit buffer, emoji picker, keyboard behavior and storage-failure feedback | Restore unfinished text after browser reopen, insert emoji at the caret without breaking a sequence or sending accidentally, send/retry without duplicates, and clear private state on sign-out/account switch/deletion |
| **P5 — Reactions and stickers** | Reaction persistence/UI/catch-up; curated sticker catalogue, picker, typed sends/retries, previews/search and report evidence | Both participants can react/change/remove reactions and send/reply/report/delete stickers; another session catches up; retry creates one send; retired/missing assets and personal removal follow the stated rules |
| **P6 — Complete interaction pass** | Finish all ten presentation surfaces above and integrate block/report, errors, loading and permissions with every new action and picker | The full chat journey is usable on the specified sizes/languages with touch and keyboard; text, emoji, reactions, stickers and existing controls work together |
| **P7 — Integrated verification and handoff** | Cross-feature concurrency, privacy, recovery, accessibility and build checks; update delivery evidence and remaining limits | Every selected feature has observable acceptance evidence, required checks pass, owned test fixtures are removed, and delivery status accurately distinguishes implementation from device/deployment coverage |

Verify the relevant behavior during each phase; P7 covers integration rather than postponing all testing to the end. Implement these phases sequentially. Optional receipts/typing do not delay this scope or appear as placeholder controls.

## Engineering contract from the code inspection

1. **Participant state:** add an additive migration after 056 (057 if still available) for per-conversation/per-user visibility floor, inbox visibility, archive/pin/mute/reminder and monotonic state version. Add personal hidden-message records and durable action receipts keyed by owner/request ID. Do not delete the shared `direct_conversations` or `direct_messages` rows to implement “for me.” Define cleanup/retention so purging action receipts cannot turn an old retry into a fresh destructive request.
2. **Serialization and concurrency:** use a consistent lock order with the existing relationship/send locks; validate membership, explicit desired state and captured boundary. Clear/delete serialize with sends and record the exact effective boundary. State mutations use expected versions, so delayed writes cannot undo a newer action. Retries return current safe state while identifying the already-applied action.
3. **Viewer-aware projections:** centralize the visibility condition and owner-aware message/quote serialization in the database/query layer. `CHAT_SUMMARY`, unread totals, all history/catch-up modes, search/context, send/mutation receipts and new report snapshots consume it. Capture a coherent state version and visibility snapshot per response; late responses never bypass a newly applied personal removal.
4. **RPCs:** extend list/get responses with participant state/version and visible cursors. Add bounded RPCs for participant actions, hiding a message, search and message context; register them in `server/src/main.ts`. Use explicit actions such as `set_archive(true)` rather than retry-unsafe toggles. A hidden replay acknowledgement may include identity/status without returning removed text. Validate new reply targets against the sender's visibility.
5. **Inbox reconciliation:** current `refreshInbox` only merges rows, which cannot reliably remove a deleted/archived result. Add authoritative invalidation/removal and version-aware query reset. Bind cursors to account, search/filter and ordering state; restart invalidated pagination with a useful stable UI. Missing realtime events are repaired by foreground/reconnect refresh and the existing polling path.
6. **Client state:** preserve account/view/query epochs; introduce per-conversation state versions and search/context state. Reject stale pages and mutation responses, clear invalid selections and prune removed messages/quotes/previews/outbox acknowledgements. Extract focused store helpers/components as the actual responsibilities grow; no unrelated framework upgrade or app-wide refactor.
7. **Alerts:** enforce mute with the global preference in the server's `chatChanged` alert decision and reconcile the receiver's current mute state before showing a toast. Keep content-free sync signals even when muted. Handle late/duplicate signals and expiry without generating a backlog of old alerts.
8. **Search cost:** scope queries by participant/conversation and visibility before returning results; use parameterized literal matching and deterministic sequence pagination. Measure representative long-history queries. Add an appropriate index only with evidence and supported local database capabilities; avoid language stemming that changes Uzbek or punctuation semantics unexpectedly.
9. **Release boundary:** activate personal deletion only with owner-aware server read paths deployed together and clients that understand invalidation/replay acknowledgements. Once personal removals exist, rolling back to the old visibility-unaware server would expose hidden history. Retain the visibility-compatible server path or forward-fix; do not use a destructive down migration. Production execution remains separate from this local plan.
10. **Expression data:** introduce additive, validated `text`/`sticker` message contracts and preserve compatibility for existing text history. Reaction state is keyed by message and actor with its own concurrency version; reaction changes join the existing conversation revision/catch-up stream without altering text edit deadlines. Validate an allowed full emoji sequence rather than accepting arbitrary reaction text. Keep catalogue/asset versions immutable for history and report evidence. Extend outbox validation, message serializers, reply summaries, search, admin schemas and all hidden/deleted-message projections together. Choose maintained emoji data/picker dependencies and verify their licenses and EN/UZ labels during implementation; the plan does not assume a package is installed or selected.

Primary files: `server/src/main/direct-chat.ts`, `server/src/main/reports.ts`, `server/src/main.ts`, additive migrations; `client/src/stores/chatStore.ts`, `client/src/hooks/useChatSync.ts`, `client/src/components/chat/`, `client/src/styles/chat.css`, EN/UZ locales and the existing shared dialogs/navigation. Add focused catalogue/picker/reaction modules and licensed assets for P5. Update `admin/src/domains/reports/` and report detail rendering for sticker/reaction evidence while retaining compatibility with existing text cases. Modify notification transport/settings only where the chosen mute behavior needs it.

## Verification checklist

- Use two chatting accounts, a second session for one account and an unrelated third account. The third cannot read history, search/context, mutate state or report a guessed message. Existing blocked/deleted-account history policy remains intact.
- For each personal removal, try initial/older/forward/change pages, an old cursor, inbox preview, reply quote, search/context, new report context, duplicate send/edit receipts, reconnect and an already-open second session. Assert absence of hidden bodies, not just absence of a DOM row.
- Race sends with clear/delete, repeat a lost-response mutation, reorder state updates and expire stale versions. Preserve later messages, other-party history and immutable submitted reports. Keep the original author-only 15-minute deadline after an edit.
- Cover more than one inbox/history/search page; filtered pagination, pin limit/order, archive behavior, global/unread/reminder counts, mute expiry and old events. Include a long-history search fixture with timing/query-plan evidence.
- Cover draft refresh/browser reopen, sign-out, account switch, invalid reply target, local-storage denial/corruption and remote delete while local draft save/send is pending.
- Cover emoji insertion inside existing text/selections, supported skin tones, combined emoji sequences near the length limit, picker search and focus restoration. Verify duplicate/concurrent reaction requests and older-message catch-up, block/removal permissions and unchanged unread totals. Send stickers with replies and lost responses, preserve an ordinary draft, inspect reported evidence, and test missing/retired assets, catalogue validation, favorites/recents isolation and message visibility across every projection.
- Test actual touch swipe, long press and vertical scroll; keyboard activation/Escape/focus return, IME/newlines, large text, short keyboard viewport, EN/UZ and 320/390/768/1280 layouts. Run accessibility checks after transitions settle and inspect representative screenshots.
- Run focused regression suites as phases change. At final integration, run the current client/server/admin builds, the relevant client/store/browser suites, admin report tests and the server suite with the real PostgreSQL chat tests enabled on the local test setup. Document failures and skips accurately.
- Physical iOS/Android keyboard/back-gesture behavior requires actual device evidence. Browser emulation is useful but does not establish physical-device coverage; report that boundary if hardware is unavailable. Do not call the product flawless or claim production load testing from functional fixtures.

P1–P7 are complete locally, including application code, additive migrations 057–059, licensed assets and the verification described in the [delivery record](COMPLETE-CHAT-DELIVERY-2026-09-08.md). Physical-device verification and VPS deployment remain separate.
