# Chat feature catalogue for scope selection

September 8, 2026. The user requested the discovered features first, because not all are needed. This catalogue is research background, not the implementation list. The user selected all 14 core text-chat features and the surrounding conversation experience, then added emoji and stickers; follow the [selected chat implementation plan](TEXT-CHAT-IMPLEMENTATION-PLAN-2026-09-08.md), including its emoji picker, reactions and curated static stickers. General uploads/voice are excluded, and typing/receipts remain optional.

✓ = present in our local chat. ◐ = partly present, with the limitation stated. Unmarked = not implemented in our chat. Features were found across different messengers; this does not claim that every messenger offers all of them.

## Conversation management

1. Delete an entire conversation for me.
2. Clear my message history while keeping the conversation in the list.
3. Delete an entire conversation for both participants — a different policy from our current 15-minute authored-message rule.
4. Archive/unarchive conversations.
5. Pin/unpin conversations at the top.
6. Mute an individual conversation temporarily or indefinitely.
7. Manually mark a conversation read/unread as a reminder.
8. Filter the inbox by All, Unread or Favorites.
9. Organize chats into custom folders/lists.
10. Favorite contacts/conversations.
11. Select multiple conversations for batch actions.
12. Search conversations by participant name/username. ✓

References: [WhatsApp clearing](https://faq.whatsapp.com/3267207290200464), [WhatsApp deletion](https://faq.whatsapp.com/656690492499906/?cms_platform=web), [Telegram deletion](https://telegram.org/faq#q-can-i-delete-my-messages), [Telegram folders](https://telegram.org/blog/folders), [Signal feature directory](https://support.signal.org/hc/en-us/sections/360001602792-Signal-Messenger-Features?page=2), [WhatsApp Favorites](https://blog.whatsapp.com/choose-your-favorites-on-whatsapp).

## Message actions

13. Send text messages. ✓
14. Reply with a quoted message. ✓
15. Swipe a message to reply. ✓
16. Long-press/right-click message actions. ✓
17. Copy message text. ✓
18. Edit a sent message. ✓ — our authors have 15 minutes.
19. Delete a sent message for everyone. ✓ — our authors have 15 minutes.
20. Delete an individual sent/received message only for me.
21. Select several messages for batch actions.
22. Forward messages to another conversation.
23. Star/save messages for personal reference.
24. Pin a message inside a conversation.
25. Format text: bold, italic, lists, quotations or code.
26. Quote only a selected part of a message.
27. Add, change or remove an emoji reaction.
28. Emoji picker with search and recent choices.
29. Clickable links and rich link previews.

References: [WhatsApp editing](https://blog.whatsapp.com/now-you-can-edit-your-whatsapp-messages), [Signal deletion and selection](https://support.signal.org/hc/en-us/articles/360007320491-Delete-messages-alerts-or-chats), [Signal feature directory](https://support.signal.org/hc/en-us/sections/360001602792-Signal-Messenger-Features?page=2), [Telegram replies and quotes](https://telegram.org/blog/reply-revolution), [WhatsApp reactions](https://about.fb.com/news/2025/01/introducing-fun-new-ways-to-chat-on-whatsapp/), [Telegram rich-text and search updates](https://telegram.org/blog). Local status is from the inspected code, not competitor documentation.

## Finding messages and keeping work

30. Search the actual message text.
31. Filter message search by date, sender or content type.
32. Tap a reply quote to jump to the original message.
33. Browse shared media, documents and links in one place.
34. Jump back to the latest messages. ✓
35. Recover drafts after reload and synchronize drafts across devices. ◐ — ordinary drafts currently survive only within the running app session.
36. Retry failed messages and recover after disconnection. ✓
37. Synchronize saved history and private unread state across sessions. ✓

References: [Telegram search](https://telegram.org/blog/filters-anonymous-admins-comments), [Telegram quote navigation](https://telegram.org/blog/reply-revolution), [Telegram drafts](https://telegram.org/blog/drafts), [WhatsApp shared-media tab](https://blog.whatsapp.com/new-feature-roundup-missed-call-messages-new-status-stickers-and-more).

## Status and privacy

38. Sent indicator. ✓ — currently means saved by our server.
39. Delivered indicator.
40. Read/seen receipts, with privacy controls.
41. Typing indicator, with privacy controls.
42. Online/last-seen status with visibility controls. ◐ — an actual online indicator exists, without the full chat privacy controls.
43. Block a participant and report a message. ✓
44. Disappearing messages with an expiry timer.
45. View-once media.
46. Lock a conversation behind a passcode/biometric.
47. End-to-end encryption.
48. User-facing chat backup, restore, transfer or export.

References: [Signal message states](https://support.signal.org/hc/en-us/articles/360007320751-How-do-I-know-if-my-message-was-delivered-or-read), [Signal receipts](https://support.signal.org/hc/en-us/articles/360007059812-Read-Receipts), [Signal typing](https://support.signal.org/hc/en-us/articles/360020798451-Typing-Indicators), [Signal disappearing messages](https://support.signal.org/hc/en-us/articles/360007320771-Set-and-manage-disappearing-messages), [WhatsApp privacy features](https://about.fb.com/news/2023/06/new-whatsapp-privacy-features-silence-unknown-callers-and-privacy-checkup/), [WhatsApp Chat Lock](https://about.fb.com/news/2023/05/whatsapp-chat-lock/), [Telegram FAQ](https://telegram.org/faq), [WhatsApp history transfer](https://about.fb.com/news/2026/03/whatsapp-new-features-simplify-storage-switch-accounts/).

## Media and expression

49. Send photos/videos with preview and captions.
50. Send documents such as PDFs.
51. Voice notes: record, pause/resume, cancel, preview, waveform, playback speed and continued playback outside the conversation.
52. Sticker picker, pack search, recent and favorite stickers.
53. Create/share custom sticker packs.
54. Search/send GIFs and animated stickers.
55. Manage chat storage and remove large files/media separately from text.

References: [WhatsApp voice notes](https://blog.whatsapp.com/making-voice-messages-better), [WhatsApp stickers](https://about.fb.com/news/2025/01/introducing-fun-new-ways-to-chat-on-whatsapp/), [WhatsApp storage controls](https://about.fb.com/news/2026/03/whatsapp-new-features-simplify-storage-switch-accounts/), [Telegram emoji/sticker search](https://telegram.org/blog/ai-bot-revolution-11-new-features), [Telegram updates](https://telegram.org/blog), [WhatsApp PDF support](https://about.fb.com/news/2026/07/new-whatsapp-features-keep-up-with-the-way-you-actually-live/amp/).

## Notifications and additional capabilities

56. Background/push notifications when the app is closed.
57. Control whether notifications reveal message content.
58. Schedule a message for later or set a reminder.
59. Send a message silently, without notification sound.
60. Translate messages — separate from translating our app interface into EN/UZ.
61. Custom chat themes, colors and wallpapers.
62. Voice/video calls.
63. Group chats with mentions, permissions, polls and events.
64. Optional AI assistance/bots for drafting, rewriting or replies.
65. Share live location.

References: [Signal notification options](https://support.signal.org/hc/en-us/sections/360001602792-Signal-Messenger-Features?page=2), [WhatsApp private previews](https://about.fb.com/news/2023/05/whatsapp-chat-lock/), [Telegram scheduling](https://telegram.org/blog/scheduled-reminders-themes), [Telegram silent sends](https://telegram.org/blog/silent-messages-slow-mode), [WhatsApp translation](https://about.fb.com/news/2025/09/introducing-message-translations-whatsapp/), [Telegram custom themes](https://telegram.org/blog/scheduled-reminders-themes), [WhatsApp calls](https://blog.whatsapp.com/new-feature-roundup-missed-call-messages-new-status-stickers-and-more), [WhatsApp groups/events/location](https://blog.whatsapp.com/helping-billions-ring-in-the-new-year-on-whatsapp), [Telegram AI chat features](https://telegram.org/blog/ai-bot-revolution-11-new-features).

Current background alerts are in-app only; there is no implemented chat push service. Current messages are server-readable, not end-to-end encrypted. Items 3 and 44–48 involve policy/architecture choices rather than only adding controls. The existing 15-minute authored-message policy remains unchanged unless the user changes it.

Next action: let the user choose feature numbers or categories. Then rewrite the implementation plan around that selected scope. Do not begin building this entire catalogue.
