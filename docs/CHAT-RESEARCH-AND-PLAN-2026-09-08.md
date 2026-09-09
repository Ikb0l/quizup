# Chat research and implementation proposal

Status: historical research and broad proposal, researched September 8, 2026. The user selected all 14 core text-chat features plus the surrounding conversation experience, then added emoji and stickers. The [selected chat implementation plan](TEXT-CHAT-IMPLEMENTATION-PLAN-2026-09-08.md) supersedes the scope and phase order below; it now includes an emoji picker, reactions and curated static stickers. General uploads/voice are excluded and typing/receipts remain optional. This document preserves the source research; its broad phases are not the current build list.

The user requested online research and a plan after discovering that whole-conversation deletion was missing. The previous delivery completed a bounded text-chat refinement, but calling that “complete” did not adequately communicate the remaining everyday messenger features. This proposal defines the broader target explicitly.

## Brief and existing decisions

- Goal: a coherent, convenient one-to-one messenger inside Beneficial Knowledge, with the controls people expect when managing real conversations.
- Deliverable now: researched behavior, a gap assessment, proposed product rules, implementation order and observable acceptance criteria.
- Preserve: mutual-friends-only new messaging, author-only edit/delete for both participants within 15 minutes of sending, EN/UZ, the existing app navigation, saved report evidence, and real server state.
- Constraints: work locally, alone and sequentially. No production changes, application-code changes or migrations are part of this research task. XP stays paused.
- Approach: complete conversation management first, then reading/composition, live feedback and expression, then media. Each slice includes its backend, user interface, failure behavior and verification.

The recommendations below are proposals. They are not claims that the features already exist or that the user has approved every new policy.

## What the research establishes

### Deletion is several different operations

WhatsApp documents **clear chat**, which removes its messages while retaining the chat row, separately from **delete chat**, which removes the conversation from the list. Its message-deletion help is a third flow. Signal likewise distinguishes deleting an individual message, deleting a chat, and requesting deletion for everyone. These distinctions directly explain the gap the user encountered. [WhatsApp clear chat](https://faq.whatsapp.com/3267207290200464), [WhatsApp delete chat](https://faq.whatsapp.com/656690492499906/?cms_platform=web), [WhatsApp delete messages](https://faq.whatsapp.com/1370476507114859/?cms_platform=iphone&locale=en_US), [Signal deletion](https://support.signal.org/hc/en-us/articles/360007320491-Delete-messages-alerts-or-chats).

Competitors do not share one universal deletion policy. Telegram permits deleting sent or received messages, and complete one-to-one histories, for both sides. Signal describes deletion of one's own messages within 24 hours as best effort. WhatsApp's editing announcement specifies 15 minutes and an edited label. Our existing **15-minute author-only rule remains authoritative**; copying Telegram's unrestricted deletion would change the user's decision. [Telegram FAQ](https://telegram.org/faq#q-can-i-delete-my-messages), [Signal deletion](https://support.signal.org/hc/en-us/articles/360007320491-Delete-messages-alerts-or-chats), [WhatsApp editing](https://blog.whatsapp.com/now-you-can-edit-your-whatsapp-messages).

### Organization is a core interaction

Archive preserves messages while moving a conversation out of the main list. WhatsApp and Telegram document different interactions between archive, new messages and notifications. Telegram also documents multi-select actions for pinning, muting, archiving and deleting, with folders synchronized across devices. Signal provides an undo action for archiving on Android. These are behavioral choices we must define, not just icons to add. [WhatsApp archive](https://faq.whatsapp.com/1426887324388733/?cms_platform=iphone&locale=en_US), [Telegram folders and archive](https://telegram.org/blog/folders), [Signal archive](https://support.signal.org/hc/en-us/articles/360007321231-Archiving-or-unarchiving-chats).

WhatsApp's All/Unread/Groups filters and Favorites demonstrate quick ways to reduce a busy list. For our mutual-friend, one-to-one scope, All, Unread and an Archived destination are useful immediately; a Groups filter would have no working destination. Pinning can precede a separate Favorites system. [WhatsApp chat filters](https://about.fb.com/news/2024/04/whatsapp-chat-filters/), [WhatsApp Favorites](https://blog.whatsapp.com/choose-your-favorites-on-whatsapp).

### Reading and composing deserve as much attention as sending

Telegram supports tapping a quote to reach its original location, as well as searching with content-type, date and source filters. Our app has reply previews and participant-name search, but neither is equivalent to finding an older message and returning to it. [Telegram replies](https://telegram.org/blog/reply-revolution), [Telegram search](https://telegram.org/blog/filters-anonymous-admins-comments).

Signal distinguishes sending, sent to the service, delivered to a recipient device and read. Its read receipts and typing indicators are optional and require both participants to enable sharing. Our current server-save check and private unread counter are insufficient to claim delivered/read status. [Signal message status](https://support.signal.org/hc/en-us/articles/360007320751-How-do-I-know-if-my-message-was-delivered-or-read), [Signal read receipts](https://support.signal.org/hc/en-us/articles/360007059812-Read-Receipts), [Signal typing](https://support.signal.org/hc/en-us/articles/360020798451-Typing-Indicators).

### Expression and media require complete workflows

WhatsApp's 2025 updates added faster reactions and sticker-pack sharing. Its voice experience includes recording pause/resume, preview before sending, waveform feedback and playback speeds. These are useful reference behaviors for a complete reaction/sticker/audio experience. [WhatsApp reactions and stickers](https://about.fb.com/news/2025/01/introducing-fun-new-ways-to-chat-on-whatsapp/), [WhatsApp voice messages](https://blog.whatsapp.com/making-voice-messages-better).

Current design work also emphasizes navigation and control: Telegram's February 2026 Android redesign addresses access, responsiveness and configurable effects; WhatsApp's March 2026 release adds per-chat large-file management and media-only cleanup. My recommendation is to prioritize those practical qualities in our app, with restrained motion and clear content management. [Telegram February 2026](https://telegram.org/blog/crafting-android-design-and-more), [WhatsApp March 2026](https://about.fb.com/news/2026/03/whatsapp-new-features-simplify-storage-switch-accounts/).

### Privacy and accessibility are part of feature behavior

A familiar appearance does not establish the same encryption model. Telegram distinguishes cloud and secret chats. Our inspected implementation stores message bodies on the server and has an audited reporting flow; it is not end-to-end encrypted. Changing that would require a separate design for keys, devices, recovery, search, attachments and user-submitted report evidence. [Telegram encryption explanation](https://telegram.org/faq#q-so-how-do-you-encrypt-data).

Swipes need a tap/click alternative, and dragging needs an alternative that does not depend solely on a keyboard. WCAG 2.2's minimum target criterion is 24 CSS pixels with exceptions; I recommend keeping primary touch controls at least 44 CSS pixels as our design target. [W3C pointer gestures](https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures.html), [W3C dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html), [W3C target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

## Gap assessment against the inspected code

“Present” means implemented in the local code and covered by the preceding delivery records. This research pass inspected the relevant paths; it did not repeat all earlier tests.

| Capability | Current state | Proposed destination |
|---|---|---|
| Mutual-friend authorization, block/report | Present | Preserve across every new interaction and media fetch |
| Text history, stable retries, reconnect, private unread counts | Present | Extend to all new state; never revive hidden history |
| Desktop sidebar/thread and mobile inbox/thread | Present | Refine interactions, density and physical-device behavior |
| Author edit/delete for everyone within 15 minutes | Present | Preserve; distinguish clearly from personal deletion |
| Reply, swipe-to-reply, long press, copy | Present | Add jump to original, selection mode and clearer action grouping |
| Delete a message for me at any time | Missing | Phase 1A |
| Clear my history / delete chat from my account | Missing | Phase 1A, highest priority |
| Archive, pin, per-chat mute | Missing | Phase 1B |
| All/Unread list filter and manual unread reminder | Missing | Phase 1B; separate reminder from actual unread count |
| Selecting several chats or messages | Missing | Chats in 1B; messages in 2 |
| Search inside messages, result navigation and date jump | Missing | Phase 2 |
| Quote opens its original message | Missing | Phase 2 |
| Personal saved/starred messages | Missing | Phase 2; distinct from pinning a chat |
| Ordinary draft recovery after reload | Drafts currently live only in memory | Phase 2, account-specific local storage; explicit cloud-draft decision later |
| Link interaction and composer preferences | Plain text; Enter sends | Phase 2: safe links and configurable Enter behavior; previews later |
| Delivered and optional read receipts | Missing; sent means server-saved | Phase 3 |
| Typing indicator and presence privacy | No typing; existing friends presence supplies online indicator | Phase 3, based on actual activity with sharing controls |
| Reactions and emoji picker | Emoji can be typed as text; no reaction model/picker | Phase 3 |
| Sticker picker, packs and recent/favorites | Missing | Phase 4A, initially curated packs |
| Images and documents | Missing chat attachment lifecycle | Phase 4B |
| Voice notes | Missing | Phase 4C |
| Media/links/files browser and storage controls | Missing | Phase 4B/4C |
| Notifications with the app closed | No chat push service; existing in-app refresh/alerts only | Separate Phase 4D, with permission and device support |
| Calls, groups, scheduled sends, forwarding, disappearing messages | Missing | Separate later decisions; not prerequisites for the first releases |
| End-to-end encryption | Missing | Separate architecture/product decision, not a cosmetic label |

## Proposed product rules

### Conversation and message deletion

| Action label | Effect on my account | Effect on the other participant | Time rule |
|---|---|---|---|
| Delete message for me | Remove the selected sent or received message from my views and future history responses | None | Any time |
| Delete message for everyone | Replace my selected authored message with the existing deleted marker for both people | Same deleted marker | Existing 15-minute deadline |
| Clear history for me | Remove the confirmed history from my account while retaining the conversation row | None | Any time |
| Delete chat for me | Clear the confirmed history and remove the row from my normal and archived inbox | None; does not unfriend or block | Any time |
| Archive | Move the row into Archived, retaining history | None | Any time; reversible |
| Block | Stop new communication under the existing block policy | New communication stops; retained-history policy remains | Any time |

All personal clear/delete/archive settings should synchronize across the user's sessions and devices. “For me” means **my account**, not only the current browser. Personal removal is an access/visibility operation; it does not promise destruction of the other participant's copy or previously submitted report evidence.

After **Delete chat for me**, a genuinely new incoming message should make the chat appear again, showing only messages newer than the confirmed removal boundary. Opening the friend's profile can start a fresh view of the same pair; erased history does not return. Editing/reacting to an older hidden message must not resurrect the chat. Blocking remains a separate explicit action.

Example: I delete my conversation with Malika after message 80. Malika retains her existing history. If she sends message 81, I see the conversation again with message 81; messages 1–80 remain unavailable in my account. A reply to hidden message 40 must show an unavailable quote for me rather than leak its old body.

Destructive controls require a confirmation naming the scope. Suggested text: “Remove this conversation and its current history from your account? The other person's copy will remain.” Keep the known boundary while confirmation is open so a newly arriving message is not silently included. Offer Undo for archive/unarchive and other reversible organization actions. Do not promise Undo for confirmed clear/delete in the first slice.

Previously submitted reports retain their evidence and review status. The confirmation/help text should explain this exception without implying all chat content is routinely available to moderators. Physical retention and eventual purge of content hidden by both participants need a separate documented policy; this plan does not invent a legal retention period.

### Organization and unread behavior

Proposed defaults: archived chats stay archived until restored; a separate mute choice controls alerts. An Archived entry shows its actual unread count. This intentionally treats organization and notification preference as separate settings. Pinning affects only my ordering; start with a small documented limit, proposed five. Archive removes a main-inbox pin. Delete removes its pin/archive state; a block remains in force.

Mute choices: 1 hour, 8 hours, 1 week or until turned off. Mute suppresses alerts, not delivery or private unread counts. It does not bypass quiet hours or disabled global notifications.

Mark unread is a personal reminder. It must not rewind the actual read cursor, manufacture a new message count or revoke a receipt the other person already saw. All/Unread includes those reminders with a distinct dot. Mark read from the list clears attention indicators; a later public “Seen” status should be driven by actual visibility, not by bulk cleanup.

### Receipts, typing and drafts

Proposed receipt meanings: Sent = server committed; Delivered = a recipient session acknowledged fetching the message; Read = a recipient session actually displayed it under the sharing policy. Online presence is not delivery. Clearing history is not reading. A focused chat at the bottom alone should not claim that every skipped message was seen.

Recommend public read receipts and typing sharing default **off**, with reciprocal opt-in. Disabling sharing should stop new disclosures; it cannot erase information already shown. Ephemeral typing expires quickly after inactivity, send, navigation, disconnect or block, and never stores the draft text. Exact heartbeat/expiry constants should be tested rather than copied blindly.

Recover ordinary drafts after reload in account-specific local storage, visibly mark drafts in the inbox, clear them on explicit logout, and preserve existing outbox retry identities. Clearing/deleting a conversation must handle unsent text separately: show whether the draft will be discarded, stop uncommitted local retries and reconcile any uncertain send. A message already committed cannot be silently “unsent” by deleting its local outbox row.

## Interaction blueprint

| Surface | Primary interactions | Secondary controls |
|---|---|---|
| Inbox | Tap/open, search, All/Unread, New message, Archived entry | Row swipe reveals Archive and More; long press or row menu offers Pin, Mute, Mark read/unread, Select, Delete chat |
| Active thread | Read, compose, send, swipe right to reply | Search, profile, mute, saved items, clear history, delete chat and block/report in clearly grouped menus |
| Message | Tap quote to open original; select text where supported | Reply, Copy, React, Save, Select, Delete for me; eligible own edit/delete-for-everyone; Report for received content |
| Composer | Text, explicit send button, growing input, reply/edit context | Emoji, then sticker/attachment/voice controls as each becomes functional; Enter-to-send preference |
| Selection mode | Visible selected count and Cancel | Applicable actions only; every affected item must satisfy its permission/deadline |
| Chat information | Identity and conversation-specific controls | Media, files, links, saved messages and storage once implemented |

Inbox swiping and bubble swiping operate on different surfaces. Horizontal gesture detection must leave vertical scrolling and operating-system back navigation intact. A swipe reveals destructive controls; it must not silently delete the conversation. Keep tap-accessible actions and keyboard focus rather than making long press the only route.

Retain the existing paper/coral/ink design. Reduce repeated per-message visual chrome where possible while retaining a discoverable accessible action route. Use subtle grouping, readable timestamps, a clear first-unread marker, stable scroll anchoring, a jump-to-latest control, useful empty states and a composer that remains visible above the keyboard. Do not add nonfunctional call buttons, fabricated last-seen times or a new competing app navigation bar.

## Implementation order and completion criteria

### Phase 1A — personal deletion and history visibility

Build the participant-specific state model and complete Delete for me, Clear history for me and Delete chat for me across the RPC, inbox/thread UI and reconnect handling. Retain current 15-minute global message actions. Add server-enforced visibility to messages, quoted originals, previews and unread counts before exposing the controls.

Completion: two participants and a second session demonstrate the message-80/message-81 example; the other participant retains history; reload and old cursors cannot recover personally removed text; a late reply/edit cannot revive it; a concurrent new message survives the confirmed boundary; saved reports retain evidence; a lost response can retry safely.

### Phase 1B — everyday inbox control

Add archive/unarchive, pin/unpin, mute, All/Unread, manual unread reminders and selecting multiple conversations. Use the same account-state persistence and version protection. Make failure rollback visible and preserve a selection while retrying a failed operation.

Completion: controls survive reload and synchronize to another session; ordering and filtered paging do not duplicate or lose rows; archived/muted/blocked combinations behave as documented; reminders do not alter public receipt data; per-chat mute respects global notification settings.

### Phase 2 — finding, reading and composing

Add server-side message search with bounded pages and jump-to-result, quote navigation with return position, first-unread positioning, personal saved/starred messages, message selection, persistent local drafts, safe clickable links and Enter preference. Date and sender filtering follow the initial working search. Saved items must respect personal removal and deletion for everyone.

Completion: find a message older than the loaded history; open it from search, quote or saved items and return without losing position. Hidden/deleted messages never appear in search or quoted results. EN/UZ text, apostrophe variants, long text and empty searches behave predictably. Drafts survive reload but never cross accounts.

### Phase 3 — live feedback and quick expression

Introduce distinct delivered/visible acknowledgements, reciprocal receipt/typing controls, privacy-aware presence presentation and durable reactions. Start with a small accessible reaction picker and one active reaction per participant per message; allow changing/removing one's reaction. Reaction state is separate from the message-body edit deadline. Add emoji search/recent choices without requiring a media upload service.

Completion: offline recipients do not show delivered; list cleanup does not show read; hidden tabs and offscreen messages do not falsely claim visibility; disabling privacy controls stops new disclosures; typing expires on disconnect/block; reaction retries create one state and deleted messages lose visible reactions.

### Phase 4A — stickers

Add a typed sticker message referencing a curated, versioned asset catalogue, a picker, recent/favorite stickers and meaningful accessible labels. Provide basic admin enable/disable controls for packs. Decide asset ownership/licensing before distributing packs. User-created/uploaded packs can come later.

Completion: stickers persist, load on another device, have a fallback when an asset is unavailable, support reply/report/delete and respect reduced motion. Disabled packs cannot create new sends; already-sent items follow an explicit retention/fallback rule.

### Phase 4B — images/documents and media management

Create the authenticated upload/download lifecycle first: permitted file types, byte/dimension limits, private object access, safe processing, previews/captions, progress, cancellation, retry, orphan cleanup and report evidence. Begin with images and PDF documents; video can be a later upload type. Add the conversation's media/files/links view and user-visible storage controls. Link previews require their own safe server fetch design and should not block basic links.

Completion: an interrupted upload can recover without duplicate messages; another account cannot fetch the file by guessing its identifier; captions and previews remain accessible; deleting/hiding/blocking obeys the same visibility policy; reported attachments remain reviewable only under the existing audit rules. Define size quotas and retention before enabling uploads.

### Phase 4C — voice notes

Build on the media lifecycle. Include explicit microphone permission, record/pause/resume, cancel, playback before send, upload retry, duration/waveform and playback speed. Recording must stop when the user cancels or leaves. A button alternative is required for any hold/slide recording gesture. Transcription is a separate consent, accuracy and cost decision.

Completion: permission denial, interruptions, unsupported formats, leaving the screen and interrupted upload have usable outcomes; an actual iPhone/Android browser test covers recording and playback. Browser microphone access requires a secure context and user permission. [MDN media capture](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).

### Phase 4D — optional background notifications

Add an explicit notification opt-in only after choosing supported delivery surfaces: browser/PWA push and any Telegram-specific delivery are different integrations. Use durable subscriptions, generic/private previews, per-chat mute, quiet hours, expired-device cleanup and deduplication across sessions. Existing in-app socket refresh must continue independently.

Completion: notifications follow consent and settings, open the correct conversation and do not duplicate an already handled alert. Verify supported devices directly. Permission must follow a user action; mobile web generally requires the service-worker notification path. [MDN notifications](https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API/Using_the_Notifications_API).

## Engineering implications from this repository

The source inspection establishes these concrete dependencies; this section proposes the design rather than a finalized SQL/API contract.

| Current implementation | Required change |
|---|---|
| `direct_conversations` is shared between two participants | Add a separate participant-state record for history visibility, inbox visibility, archive, pin, mute and attention reminder. Do not delete the shared conversation row to implement “for me.” |
| `direct_chat_reads` holds a monotonic read sequence | Keep cleanup/reminder state separate from actual delivered/visible receipts; otherwise clearing a chat could falsely report reading it. |
| `direct_message_json(message)` returns the same reply body to both viewers | Add viewer-aware output for live chat reads. A quote must not reveal an original hidden from that viewer. Keep immutable report evidence on its separate authorized path. |
| Inbox/history/unread SQL has no personal visibility floor | Apply the same participant filter to initial pages, old cursors, change catch-up, search, quoted originals and previews. The clear boundary should be a sequence, not a wall-clock guess. |
| Client inbox refresh merges returned rows into the current map | Support authoritative removal/state changes, not only merging. Otherwise a deleted or archived row can linger until a fresh mount. |
| Message revision catch-up covers edits/deletions but no inbox-state mutations | Add durable participant-state revisions/invalidation and an idempotent action receipt so reload, late replies and missed signals cannot restore stale state. |
| Send retries can return a previously saved message | Personal deletion must also constrain retry receipts and client merging, including an uncertain send resolving after clear/delete. |
| Text-only message schema and body validation | Introduce a validated message kind for stickers/media without treating arbitrary URLs or client-supplied metadata as trusted attachments. Preserve text-client compatibility or explicitly require an upgrade. |
| Socket signals and periodic refresh synchronize the open app | Keep this repair path; add ephemeral typing and optional push as separate services rather than overloading a message count. |

Likely source touchpoints: `server/src/main/direct-chat.ts`, additive migrations after 056, `client/src/stores/chatStore.ts`, `client/src/hooks/useChatSync.ts`, `client/src/components/chat/`, chat styles and EN/UZ locale files. Report code changes are needed when new message kinds become reportable. Keep each migration backward-compatible where feasible and define feature rollout/rollback boundaries before release.

All new mutations need owner/participant checks, stable request identity, explicit desired state, bounded rate limits and concurrency protection. Paginated lists must bind cursors to the owner, filter and relevant state version. The database operation should serialize with sends when capturing a clear boundary. Browser caches, selected messages, previews and outbox recovery must consume the resulting visibility changes.

## Release evidence required

1. Two participants, a second session for one participant, and an unrelated third account demonstrate authorization and synchronized behavior.
2. Offline/reconnect, lost responses, duplicate actions and concurrent sends/deletes/archive changes produce the documented result.
3. Personal deletion is tested through every return path: history, old cursors, changes, quotes, search, saved items, previews, outbox retries and later media downloads.
4. Message edit/delete-for-everyone still expires after 15 minutes from the original send; server time and versions remain authoritative.
5. 320/390/768/1280 layouts, EN/UZ, keyboard and screen-reader operation, reduced motion, long content and real touch scrolling remain usable.
6. Physical iOS/Android checks cover the keyboard, safe areas, long press, back gesture and—when added—microphone and notifications. Simulated Chromium tests alone cannot settle those behaviors.
7. Upload phases add resource limits, interrupted uploads, unauthorized downloads, cleanup and audited report evidence tests. Measure behavior under a stated representative load; do not claim production capacity from functional fixtures.

## Decisions to review with this plan

The proposed defaults are: account-wide personal deletion at any age; new messages reopen a personally deleted chat without old history; archive stays archived; mute remains separate; public read receipts and typing start off with reciprocal opt-in; stickers begin with curated packs. Existing mutual-friend and 15-minute rules are already settled.

Before media release, choose storage quotas, attachment/report retention and whether the target privacy model remains server-readable or becomes end-to-end encrypted. If end-to-end encryption is a requirement, resolve it before implementing server message search and media so those phases are designed accordingly. Calls, groups, forwarding, disappearing messages, AI translation and public communities are separate proposals. In particular, disappearing messages have distinct timer and disclosure semantics and should not be used as a substitute for personal deletion. [Signal disappearing messages](https://support.signal.org/hc/en-us/articles/360007320771-Set-and-manage-disappearing-messages).

Recommendation: approve the behavior contract and implement **Phase 1A first**, followed by 1B. The immediate observable result should be that the user can remove an old conversation from their account, understand exactly what was removed, and see it remain removed after reload and on another session.

## Research scope and limits

Sources were official WhatsApp/Meta, Telegram and Signal documentation and announcements, W3C accessibility guidance and browser API documentation. Historical announcements establish feature patterns; current help pages and the cited 2026 releases provide current context. Some WhatsApp help pages exposed readable indexed text while direct HTML extraction was empty. Exact native menu placement varies by operating system and version. This was documentation and repository research, not a new native-app usability study.

Local evidence inspected: migrations 055/056; chat RPC permission, summary, unread and catch-up paths; message serialization; client state/merge/outbox handling; chat sync; inbox, message, menu, composer and friend-picker components; and the [previous delivery inventory](PRODUCT-POLISH-2026-09-08.md). No application feature or database behavior was changed during this planning task.
